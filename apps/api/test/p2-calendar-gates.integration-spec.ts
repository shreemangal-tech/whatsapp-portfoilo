import { randomUUID } from 'node:crypto';
import { createDatabaseClient } from '@clinic/database';
import { afterAll, describe, expect, it } from 'vitest';
import { PortfolioMeetingsService } from '../src/portfolio/portfolio-meetings.service.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString || !new URL(connectionString).pathname.endsWith('_test'))
  throw new Error('P2 calendar tests require an isolated _test database.');
const db = createDatabaseClient({ connectionString, maxConnections: 5 });
const meetings = new PortfolioMeetingsService({ client: db } as never);
const clinics: string[] = [];

async function fixture(mode: 'INSTANT' | 'OWNER_APPROVAL') {
  const clinic = await db.clinic.create({
    data: {
      name: 'Calendar fixture',
      slug: randomUUID(),
      currency: 'INR',
      timezone: 'UTC',
      businessWorkspace: true,
      portfolioActivatedAt: new Date(),
    },
  });
  clinics.push(clinic.id);
  const typeId = randomUUID();
  const policy = {
    businessId: clinic.id,
    mode,
    timezone: 'UTC',
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    minimumNoticeMinutes: 0,
    maximumAdvanceDays: 30,
    meetingTypes: [
      {
        id: typeId,
        name: 'Fixture meeting',
        durationMinutes: 30,
        active: true,
      },
    ],
    weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      windows: [{ startMinute: 540, endMinute: 1020 }],
      breaks: [],
    })),
    closedDates: [],
    updatedAt: new Date().toISOString(),
  };
  await db.portfolioCalendar.create({
    data: {
      clinicId: clinic.id,
      mode,
      timezone: 'UTC',
      policyJson: policy,
    },
  });
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 1);
  start.setUTCHours(11, 0, 0, 0);
  const at = (minutes: number) =>
    new Date(start.getTime() + minutes * 60_000).toISOString();
  const payload = (minutes = 0) => ({
    meetingTypeId: typeId,
    customerName: 'Synthetic customer',
    customerPhone: '+14155550100',
    startsAt: at(minutes),
    idempotencyKey: randomUUID(),
  });
  return { clinicId: clinic.id, at, payload };
}

describe('P2 calendar release gates', () => {
  afterAll(async () => {
    await db.clinic.deleteMany({ where: { id: { in: clinics } } });
    await db.$disconnect();
  });

  it('verifies the installed exclusion constraint, not just the schema source', async () => {
    const rows = await db.$queryRaw<
      { definition: string; validated: boolean }[]
    >`
      SELECT pg_get_constraintdef(oid) AS definition, convalidated AS validated
      FROM pg_constraint WHERE conrelid = 'portfolio_meetings'::regclass
        AND conname = 'portfolio_meetings_no_confirmed_overlap' AND contype = 'x'
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.validated).toBe(true);
    expect(rows[0]?.definition).toMatch(/calendar_id WITH =/i);
    expect(rows[0]?.definition).toMatch(
      /tstzrange\(reserved_starts_at, reserved_ends_at/i,
    );
    expect(rows[0]?.definition).toMatch(/CONFIRMED/);
  });

  it('allows exactly one of fifty simultaneous instant requests for the same slot', async () => {
    const f = await fixture('INSTANT');
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () =>
        meetings.request(f.clinicId, f.payload()),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(49);
    expect(
      await db.portfolioMeeting.count({
        where: { clinicId: f.clinicId, status: 'CONFIRMED' },
      }),
    ).toBe(1);
    expect(
      await db.portfolioMeetingNotice.count({
        where: { clinicId: f.clinicId, kind: 'CONFIRMED' },
      }),
    ).toBe(1);
  }, 60_000);

  it('allows pending requests to coexist and atomically rejects the loser after one owner approval', async () => {
    const f = await fixture('OWNER_APPROVAL');
    const first = await meetings.request(f.clinicId, f.payload());
    const second = await meetings.request(f.clinicId, f.payload());
    expect(first.status).toBe('PENDING');
    expect(second.status).toBe('PENDING');
    const results = await Promise.allSettled(
      [first, second].map((m) =>
        meetings.decide(f.clinicId, 'OWNER', m.id, { status: 'CONFIRMED' }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await db.portfolioMeeting.count({
        where: { clinicId: f.clinicId, status: 'CONFIRMED' },
      }),
    ).toBe(1);
    expect(
      await db.portfolioMeeting.count({
        where: { clinicId: f.clinicId, status: 'PENDING' },
      }),
    ).toBe(0);
    const loser = await db.portfolioMeeting.findFirstOrThrow({
      where: { clinicId: f.clinicId, status: 'REJECTED' },
    });
    expect([first.id, second.id]).toContain(loser.id);
    expect(
      await db.portfolioMeetingNotice.count({
        where: { clinicId: f.clinicId, meetingId: loser.id, kind: 'REJECTED' },
      }),
    ).toBe(1);
  });

  it('keeps original booking and notices intact after a conflicting reschedule', async () => {
    const f = await fixture('INSTANT');
    const original = await meetings.request(f.clinicId, f.payload());
    const blocker = await meetings.request(f.clinicId, f.payload(60));
    const before = await db.portfolioMeetingNotice.findMany({
      where: { clinicId: f.clinicId, meetingId: original.id },
      orderBy: { id: 'asc' },
    });
    await expect(
      meetings.reschedule(f.clinicId, 'OWNER', original.id, {
        startsAt: blocker.startsAt.toISOString(),
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow();
    expect(
      await db.portfolioMeeting.findUniqueOrThrow({
        where: { id: original.id },
      }),
    ).toMatchObject({
      status: 'CONFIRMED',
      startsAt: original.startsAt,
      endsAt: original.endsAt,
    });
    expect(
      await db.portfolioMeetingNotice.findMany({
        where: { clinicId: f.clinicId, meetingId: original.id },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(before);
    expect(
      await db.portfolioMeeting.count({ where: { clinicId: f.clinicId } }),
    ).toBe(2);
    const replacement = { startsAt: f.at(120), idempotencyKey: randomUUID() };
    const first = await meetings.reschedule(
      f.clinicId,
      'OWNER',
      original.id,
      replacement,
    );
    const replay = await meetings.reschedule(
      f.clinicId,
      'OWNER',
      original.id,
      replacement,
    );
    expect(replay.id).toBe(first.id);
    expect(
      await db.portfolioMeeting.count({
        where: { clinicId: f.clinicId, status: 'CONFIRMED' },
      }),
    ).toBe(2);
  });
});
