import { randomUUID } from 'node:crypto';

import { afterAll, describe, expect, it } from 'vitest';

import { createDatabaseClient } from '../src/index.js';

const connectionString = process.env.DATABASE_URL;
if (
  !connectionString ||
  !new URL(connectionString).pathname.endsWith('_test')
) {
  throw new Error('P1 storage tests require a disposable _test database.');
}
const db = createDatabaseClient({ connectionString, maxConnections: 3 });
const clinicIds: string[] = [];
let phoneSequence = 0;

async function createLane(existingClinicId?: string) {
  const clinicId =
    existingClinicId ??
    (
      await db.clinic.create({
        data: {
          name: 'Turn test',
          slug: randomUUID(),
          currency: 'USD',
          timezone: 'UTC',
        },
      })
    ).id;
  if (!existingClinicId) clinicIds.push(clinicId);
  const patient = await db.patient.create({
    data: {
      clinicId,
      whatsappE164: '+155500' + String(++phoneSequence).padStart(5, '0'),
    },
  });
  const conversation = await db.conversation.create({
    data: {
      clinicId,
      patientId: patient.id,
      whatsappPhoneNumberId: 'test-channel',
    },
  });
  return { clinicId, conversationId: conversation.id, contactId: patient.id };
}

describe('P1 durable turn relational constraints', () => {
  afterAll(async () => {
    await db.conversation.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await db.patient.deleteMany({ where: { clinicId: { in: clinicIds } } });
    await db.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    await db.$disconnect();
  });

  it('enforces tenant and contact ownership on turns', async () => {
    const lane = await createLane();
    const other = await createLane(lane.clinicId);
    const foreign = await createLane();
    await db.conversationTurn.create({ data: lane });
    await expect(
      db.conversationTurn.create({
        data: { ...lane, contactId: other.contactId },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      db.conversationTurn.create({
        data: { ...lane, clinicId: foreign.clinicId },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('permits only one active claim under competing writes', async () => {
    const lane = await createLane();
    const claim = {
      ...lane,
      status: 'CLAIMED',
      leaseOwner: 'test-worker',
      leaseFence: 1n,
      leaseClaimedAt: new Date(),
      leaseExpiresAt: new Date(Date.now() + 60_000),
    };
    const results = await Promise.allSettled([
      db.conversationTurn.create({ data: claim }),
      db.conversationTurn.create({ data: claim }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
  });

  it('rejects duplicate, cross-contact and outbound membership', async () => {
    const lane = await createLane();
    const other = await createLane(lane.clinicId);
    const turn = await db.conversationTurn.create({ data: lane });
    const second = await db.conversationTurn.create({ data: lane });
    async function message(scope: typeof lane, outbound = false) {
      return db.message.create({
        data: {
          clinicId: scope.clinicId,
          conversationId: scope.conversationId,
          direction: outbound ? 'OUTBOUND' : 'INBOUND',
          senderType: outbound ? 'BOT' : 'PATIENT',
          messageType: 'TEXT',
          status: outbound ? 'QUEUED' : 'RECEIVED',
          textBody: 'test',
        },
      });
    }
    const inbound = await message(lane);
    const foreign = await message(other);
    const outbound = await message(lane, true);
    const input = {
      clinicId: lane.clinicId,
      conversationId: lane.conversationId,
      turnId: turn.id,
      messageId: inbound.id,
      position: 0,
    };
    await db.conversationTurnInput.create({ data: input });
    await expect(
      db.conversationTurnInput.create({
        data: { ...input, turnId: second.id },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      db.conversationTurnInput.create({
        data: { ...input, messageId: foreign.id, position: 1 },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      db.conversationTurnInput.create({
        data: { ...input, messageId: outbound.id, position: 1 },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });
});
