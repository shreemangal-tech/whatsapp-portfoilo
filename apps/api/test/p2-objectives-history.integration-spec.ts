import { randomUUID } from 'node:crypto';
import { createDatabaseClient } from '@clinic/database';
import { afterAll, describe, expect, it } from 'vitest';

import { ObjectiveStore } from '../src/portfolio/objectives/objective-store.js';
import { readObjectiveMemoryPreview } from '../src/portfolio/objectives/objective-memory-preview.js';
import { ObjectiveHistorySearch } from '../src/portfolio/objectives/objective-history-search.js';
import { DurableTurnStore } from '../src/portfolio/turns/durable-turn-store.js';
import { buildTurnSpans } from '../src/portfolio/turns/turn-foundation.js';
import { retractStagedContactMemory } from '../src/portfolio/turns/memory-store.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString || !new URL(connectionString).pathname.endsWith('_test'))
  throw new Error('P2 tests require a disposable _test database.');

const db = createDatabaseClient({ connectionString, maxConnections: 3 });
const turns = new DurableTurnStore(db);
const objectives = new ObjectiveStore(db);
const history = new ObjectiveHistorySearch(db);
const clinics: string[] = [];

async function fixture() {
  const clinic = await db.clinic.create({
    data: {
      name: 'P2 fixture',
      slug: randomUUID(),
      currency: 'USD',
      timezone: 'UTC',
      portfolioActivatedAt: new Date(),
    },
  });
  clinics.push(clinic.id);
  const patient = await db.patient.create({
    data: { clinicId: clinic.id, whatsappE164: '+15550001001' },
  });
  const conversation = await db.conversation.create({
    data: {
      clinicId: clinic.id,
      patientId: patient.id,
      whatsappPhoneNumberId: 'fixture',
    },
  });
  const scope = {
    clinicId: clinic.id,
    contactId: patient.id,
    conversationId: conversation.id,
  };
  async function message(
    textBody: string,
    kind: 'INBOUND' | 'DELIVERED' | 'FAILED' = 'INBOUND',
    createdAt = new Date(),
  ) {
    return db.message.create({
      data: {
        clinicId: clinic.id,
        conversationId: conversation.id,
        textBody,
        createdAt,
        messageType: 'TEXT',
        direction: kind === 'INBOUND' ? 'INBOUND' : 'OUTBOUND',
        senderType: kind === 'INBOUND' ? 'PATIENT' : 'USER',
        status: kind === 'INBOUND' ? 'RECEIVED' : kind,
      },
    });
  }
  async function cases() {
    return (
      await db.portfolioInquiry.findMany({
        where: { clinicId: clinic.id, contactId: patient.id },
        select: { id: true, revision: true, updatedAt: true },
      })
    ).map((item) => ({ ...item, updatedAt: item.updatedAt.toISOString() }));
  }
  return { scope, message, cases };
}

describe('P2 staged objectives and SQL history', () => {
  afterAll(async () => {
    const where = { clinicId: { in: clinics } };
    await db.portfolioObjectiveEvidence.deleteMany({ where });
    await db.responseObligation.deleteMany({ where });
    await db.customerMemoryFact.deleteMany({ where });
    await db.customerMemoryTombstone.deleteMany({ where });
    await db.portfolioInquiry.deleteMany({ where });
    await db.conversation.deleteMany({ where });
    await db.patient.deleteMany({ where });
    await db.clinic.deleteMany({ where: { id: { in: clinics } } });
    await db.$disconnect();
  });

  it('creates distinct projects from two exact spans and never duplicates on replay', async () => {
    const f = await fixture();
    const text = 'Need a website? Need a separate branding project?';
    const message = await f.message(text);
    await turns.stage(f.scope, [message.id]);
    const lease = await turns.claim(f.scope, 'objective-worker', 60_000);
    if (!lease) throw new Error('No lease');
    const [first, second] = buildTurnSpans([{ id: message.id, text }]);
    if (!first || !second) throw new Error('Fixture spans missing');
    const base = {
      automationRevision: 0,
      memoryEpoch: 0,
      memoryRevision: 0,
      choice: { kind: 'EXPLICIT_NEW' },
    };
    const initial = { ...base, sourceSpanId: first.id, cases: await f.cases() };
    const result = await objectives.apply(f.scope, lease, initial);
    expect(result.kind).toBe('CREATE');
    expect((await objectives.apply(f.scope, lease, initial)).kind).toBe(
      'REPLAY',
    );
    const next = await objectives.apply(f.scope, lease, {
      ...base,
      sourceSpanId: second.id,
      cases: await f.cases(),
    });
    expect(next.kind).toBe('CREATE');
    expect(
      await db.portfolioInquiry.count({
        where: { clinicId: f.scope.clinicId, contactId: f.scope.contactId },
      }),
    ).toBe(2);
    expect(await db.portfolioObjectiveEvidence.count({ where: f.scope })).toBe(
      2,
    );
    expect(
      await db.portfolioInquiry.findMany({
        where: { clinicId: f.scope.clinicId },
        select: { customerName: true },
      }),
    ).toEqual([{ customerName: null }, { customerName: null }]);
  });

  it('rejects stale observations after owner closure and never silently reopens the case', async () => {
    const f = await fixture();
    const text = 'New requirement?';
    const message = await f.message(
      text,
      'INBOUND',
      new Date(Date.now() - 60_000),
    );
    const inquiry = await db.portfolioInquiry.create({
      data: {
        clinicId: f.scope.clinicId,
        contactId: f.scope.contactId,
        conversationId: f.scope.conversationId,
        customerPhone: '+15550001001',
        subject: 'Existing case',
      },
    });
    await turns.stage(f.scope, [message.id]);
    const lease = await turns.claim(f.scope, 'objective-worker', 60_000);
    const span = buildTurnSpans([{ id: message.id, text }])[0];
    if (!lease || !span) throw new Error('Fixture missing claim');
    const observation = {
      automationRevision: 0,
      memoryEpoch: 0,
      memoryRevision: 0,
      sourceSpanId: span.id,
      choice: { kind: 'EXPLICIT_NEW' },
      cases: await f.cases(),
    };
    await db.portfolioInquiry.update({
      where: { id: inquiry.id },
      data: { status: 'WON', revision: { increment: 1 } },
    });
    await expect(objectives.apply(f.scope, lease, observation)).rejects.toThrow(
      'OBJECTIVE_CASE_SET_STALE',
    );
    expect(
      await objectives.apply(f.scope, lease, {
        ...observation,
        cases: await f.cases(),
      }),
    ).toEqual({ kind: 'STALE_OR_CLOSED' });
    expect(
      await db.portfolioInquiry.count({
        where: { clinicId: f.scope.clinicId },
      }),
    ).toBe(1);
    expect(await db.portfolioObjectiveEvidence.count({ where: f.scope })).toBe(
      0,
    );
  });

  it('shows only linked objective preview data and blocks on tombstone', async () => {
    const f = await fixture();
    const foreign = await fixture();
    const first = await db.portfolioInquiry.create({
      data: {
        clinicId: f.scope.clinicId,
        contactId: f.scope.contactId,
        customerPhone: '+15550001001',
        subject: 'Fixture objective one',
      },
    });
    const second = await db.portfolioInquiry.create({
      data: {
        clinicId: f.scope.clinicId,
        contactId: f.scope.contactId,
        customerPhone: '+15550001001',
        subject: 'Fixture objective two',
      },
    });
    const foreignInquiry = await db.portfolioInquiry.create({
      data: {
        clinicId: foreign.scope.clinicId,
        contactId: foreign.scope.contactId,
        customerPhone: '+15550001001',
        subject: 'Private foreign objective',
      },
    });
    const preview = await readObjectiveMemoryPreview(
      db,
      f.scope.clinicId,
      first.id,
    );
    if (preview.status !== 'READY') throw new Error('Missing preview');
    expect(preview.related.map(({ id }) => id)).toEqual([second.id]);
    expect(preview.pending).toBe(0);
    expect(
      await readObjectiveMemoryPreview(db, f.scope.clinicId, foreignInquiry.id),
    ).toEqual({ status: 'UNLINKED' });
    await retractStagedContactMemory(
      db,
      f.scope.clinicId,
      f.scope.contactId,
      'OWNER',
    );
    expect(
      await readObjectiveMemoryPreview(db, f.scope.clinicId, first.id),
    ).toEqual({ status: 'REDACTION_REQUIRED' });
  });

  it('searches older delivered owner and inbound messages only, and blocks after retraction', async () => {
    const f = await fixture();
    const other = await fixture();
    const old = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    const inbound = await f.message('वेबसाइट project request', 'INBOUND', old);
    const owner = await f.message(
      'Owner website project response',
      'DELIVERED',
      old,
    );
    await f.message('Failed project draft', 'FAILED', old);
    await other.message('Private project', 'INBOUND', old);
    const current = await f.message('What happened to my project?');
    await turns.stage(f.scope, [current.id]);
    const lease = await turns.claim(f.scope, 'history-worker', 60_000);
    if (!lease) throw new Error('No lease');
    const result = await history.search(f.scope, lease, 'project');
    if (result.status !== 'READY') throw new Error('History blocked');
    expect(result.matches.map(({ id }) => id).sort()).toEqual(
      [inbound.id, owner.id].sort(),
    );
    await retractStagedContactMemory(
      db,
      f.scope.clinicId,
      f.scope.contactId,
      'OWNER',
    );
    const next = await f.message('Another question');
    await turns.stage(f.scope, [next.id]);
    const nextLease = await turns.claim(f.scope, 'history-next', 60_000);
    if (!nextLease) throw new Error('No lease');
    expect(await history.search(f.scope, nextLease, 'project')).toEqual({
      status: 'BLOCKED',
      reason: 'MEMORY_REDACTION_REQUIRED',
    });
  });
});
