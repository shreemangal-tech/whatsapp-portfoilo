import { randomUUID } from 'node:crypto';
import { createDatabaseClient } from '@clinic/database';
import { afterAll, describe, expect, it } from 'vitest';

import { withTenantTransaction } from '../src/database/tenant-transaction-context.js';
import { ContextBuilder } from '../src/portfolio/turns/context-builder.js';
import { DurableTurnStore } from '../src/portfolio/turns/durable-turn-store.js';
import {
  persistVerifiedMemory,
  retractStagedContactMemory,
} from '../src/portfolio/turns/memory-store.js';
import { deferTurnWithObligations } from '../src/portfolio/turns/response-obligation-store.js';
import { rehearseClaimedTurn } from './helpers/p1-rehearsal.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString || !new URL(connectionString).pathname.endsWith('_test'))
  throw new Error('P1 tests require a disposable _test database.');

const db = createDatabaseClient({ connectionString, maxConnections: 3 });
const store = new DurableTurnStore(db);
const context = new ContextBuilder(db);
const clinics: string[] = [];
let phone = 0;

async function fixture() {
  const clinic = await db.clinic.create({
    data: {
      name: 'P1 fixture',
      slug: randomUUID(),
      timezone: 'UTC',
      currency: 'USD',
      portfolioActivatedAt: new Date(),
    },
  });
  clinics.push(clinic.id);
  await db.portfolioAssistant.create({
    data: {
      clinicId: clinic.id,
      aiEnabled: true,
      welcomeText: 'Fixture greeting',
      fallbackText: 'Fixture recovery',
      itemsJson: [
        {
          id: randomUUID(),
          question: 'Published question',
          answer: 'Published answer',
          enabled: true,
          showInMenu: false,
          keywords: [],
        },
      ],
    },
  });
  const patient = await db.patient.create({
    data: {
      clinicId: clinic.id,
      whatsappE164: '+155500' + String(++phone).padStart(5, '0'),
    },
  });
  const conversation = await db.conversation.create({
    data: {
      clinicId: clinic.id,
      patientId: patient.id,
      whatsappPhoneNumberId: 'fixture-channel',
    },
  });
  const scope = {
    clinicId: clinic.id,
    contactId: patient.id,
    conversationId: conversation.id,
  };
  async function addMessage(textBody: string) {
    return db.message.create({
      data: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        direction: 'INBOUND',
        senderType: 'PATIENT',
        messageType: 'TEXT',
        status: 'RECEIVED',
        textBody,
      },
    });
  }
  return { scope, addMessage };
}

describe('P1 durable turn and context staging integration', () => {
  afterAll(async () => {
    await db.responseObligation.deleteMany({
      where: { clinicId: { in: clinics } },
    });
    await db.customerMemoryFact.deleteMany({
      where: { clinicId: { in: clinics } },
    });
    await db.customerMemoryTombstone.deleteMany({
      where: { clinicId: { in: clinics } },
    });
    await db.portfolioInquiry.deleteMany({
      where: { clinicId: { in: clinics } },
    });
    await db.conversation.deleteMany({ where: { clinicId: { in: clinics } } });
    await db.patient.deleteMany({ where: { clinicId: { in: clinics } } });
    await db.clinic.deleteMany({ where: { id: { in: clinics } } });
    await db.$disconnect();
  });

  it('replays only the identical group and reclaims an expired fence', async () => {
    const { scope, addMessage } = await fixture();
    const first = await addMessage('पहला सवाल?');
    const second = await addMessage('Second question?');
    const ids = [first.id, second.id];
    const staged = await store.stage(scope, ids);
    expect(await store.stage(scope, ids)).toEqual({
      turnId: staged.turnId,
      replayed: true,
    });
    await expect(store.stage(scope, [...ids].reverse())).rejects.toThrow(
      'TURN_GROUP_REPLAY_MISMATCH',
    );
    const claims = await Promise.all([
      store.claim(scope, 'worker-a', 60_000),
      store.claim(scope, 'worker-b', 60_000),
    ]);
    const old = claims.find((claim) => claim !== null);
    if (!old) throw new Error('No claim');
    expect(claims.filter(Boolean)).toHaveLength(1);
    const renewal = await store.renew(scope, old, 120_000);
    expect(renewal?.fence).toBe(old.fence);
    expect(renewal?.expiresAt.getTime()).toBeGreaterThanOrEqual(
      old.expiresAt.getTime(),
    );
    await db.conversationTurn.update({
      where: { id: staged.turnId },
      data: {
        leaseClaimedAt: new Date(Date.now() - 60_000),
        leaseExpiresAt: new Date(Date.now() - 1000),
      },
    });
    const reclaimed = await store.claim(scope, 'worker-c', 60_000);
    if (!reclaimed) throw new Error('No reclaimed lease');
    expect(reclaimed.fence).toBe(old.fence + 1n);
    expect(await store.renew(scope, old, 60_000)).toBeNull();
    await expect(
      withTenantTransaction(db, scope.clinicId, (tx) =>
        deferTurnWithObligations(tx, scope, old, 'MODEL_UNAVAILABLE'),
      ),
    ).rejects.toThrow('TURN_LEASE_LOST');
    expect(await db.responseObligation.count({ where: { ...scope } })).toBe(0);
    await withTenantTransaction(db, scope.clinicId, (tx) =>
      deferTurnWithObligations(tx, scope, reclaimed, 'MODEL_UNAVAILABLE'),
    );
    expect(await db.responseObligation.count({ where: { ...scope } })).toBe(2);
    expect(
      await db.conversationTurn.findUniqueOrThrow({
        where: { id: staged.turnId },
      }),
    ).toMatchObject({
      status: 'DEFERRED',
      leaseOwner: null,
      leaseExpiresAt: null,
    });
    const next = await addMessage('Follow-up');
    await store.stage(scope, [next.id]);
    const lease = await store.claim(scope, 'worker-d', 60_000);
    if (!lease) throw new Error('No next claim');
    const envelope = await context.build(scope, lease);
    expect(envelope.status).toBe('READY');
    if (envelope.status === 'READY')
      expect(envelope.obligations).toHaveLength(2);
  });

  it('keeps exact sourced memory and blocks stale writes and reads after retraction', async () => {
    const { scope, addMessage } = await fixture();
    const message = await addMessage('मेरा नाम आशा है');
    await store.stage(scope, [message.id]);
    const lease = await store.claim(scope, 'memory-worker', 60_000);
    if (!lease) throw new Error('No lease');
    const text = message.textBody ?? '';
    const quote = 'आशा';
    const start = text.indexOf(quote);
    const proposal = {
      field: 'customerName',
      inquiryId: null,
      messageId: message.id,
      startUtf16: start,
      endUtf16: start + quote.length,
      quote,
    };
    const fact = await withTenantTransaction(db, scope.clinicId, (tx) =>
      persistVerifiedMemory(
        tx,
        scope,
        lease,
        { memoryEpoch: 0, memoryRevision: 0 },
        proposal,
      ),
    );
    expect(fact.value).toEqual({ kind: 'CUSTOMER_STATED_TEXT', text: quote });
    const current = await context.build(scope, lease);
    if (current.status !== 'READY') throw new Error(current.reason);
    expect(current.customerFacts).toHaveLength(1);
    expect(current.revisions.memoryRevision).toBe(1);
    await retractStagedContactMemory(
      db,
      scope.clinicId,
      scope.contactId,
      'OWNER',
    );
    const stored = await db.customerMemoryFact.findUniqueOrThrow({
      where: { id: fact.id },
    });
    expect(stored.status).toBe('RETRACTED');
    expect(stored.value).toBeNull();
    await expect(
      withTenantTransaction(db, scope.clinicId, (tx) =>
        persistVerifiedMemory(
          tx,
          scope,
          lease,
          { memoryEpoch: 0, memoryRevision: 0 },
          proposal,
        ),
      ),
    ).rejects.toThrow('TURN_LEASE_LOST');
    const next = await addMessage('Follow-up');
    await store.stage(scope, [next.id]);
    const nextLease = await store.claim(scope, 'next-worker', 60_000);
    if (!nextLease) throw new Error('No next lease');
    expect(await context.build(scope, nextLease)).toEqual({
      status: 'BLOCKED',
      reason: 'MEMORY_REDACTION_REQUIRED',
    });
  });

  it('atomically seals a verified subset but keeps all undelivered spans open', async () => {
    const { scope, addMessage } = await fixture();
    const message = await addMessage('Published question? Other question?');
    await store.stage(scope, [message.id]);
    const lease = await store.claim(scope, 'rehearsal-worker', 60_000);
    if (!lease) throw new Error('No lease');
    const result = await rehearseClaimedTurn(
      db,
      scope,
      lease,
      {
        analyze(input) {
          const span = input.spans[0];
          const fact = input.evidence[0];
          if (!span || !fact) throw new Error('Fixture missing evidence');
          return Promise.resolve({
            units: [
              {
                id: 'answer',
                spanIds: [span.id],
                evidenceIds: [fact.id],
                text: fact.text,
              },
            ],
          });
        },
        verify() {
          return Promise.resolve({
            units: [{ id: 'answer', grounded: true, complete: true }],
          });
        },
      },
      'en-IN',
      new AbortController().signal,
    );
    expect(result.status).toBe('DEFERRED');
    const turn = await db.conversationTurn.findUniqueOrThrow({
      where: { id: lease.turnId },
    });
    expect(turn).toMatchObject({
      status: 'DEFERRED',
      terminalReason: 'REHEARSAL_NOT_AUTHORIZED',
      frozenReplyPlan: {
        deliveryAuthorized: false,
        provenance: 'UNAUTHORIZED_REHEARSAL',
      },
      leaseOwner: null,
      leaseClaimedAt: null,
      leaseExpiresAt: null,
    });
    expect(
      await db.responseObligation.count({ where: { ...scope, state: 'OPEN' } }),
    ).toBe(2);
    expect(
      await db.message.count({
        where: {
          clinicId: scope.clinicId,
          conversationId: scope.conversationId,
          direction: 'OUTBOUND',
        },
      }),
    ).toBe(0);
  });

  it('rejects a plan when knowledge changes during analysis and leaves no partial mutations', async () => {
    const { scope, addMessage } = await fixture();
    const message = await addMessage('Published question?');
    await store.stage(scope, [message.id]);
    const lease = await store.claim(scope, 'stale-rehearsal-worker', 60_000);
    if (!lease) throw new Error('No lease');
    await expect(
      rehearseClaimedTurn(
        db,
        scope,
        lease,
        {
          async analyze() {
            await db.portfolioAssistant.update({
              where: { clinicId: scope.clinicId },
              data: { itemsJson: [] },
            });
            return { units: [] };
          },
          verify() {
            return Promise.reject(new Error('Unexpected verification'));
          },
        },
        'en',
        new AbortController().signal,
      ),
    ).rejects.toThrow('REHEARSAL_STALE');
    expect(await db.responseObligation.count({ where: scope })).toBe(0);
    expect(
      await db.conversationTurn.findUniqueOrThrow({
        where: { id: lease.turnId },
      }),
    ).toMatchObject({ status: 'CLAIMED', frozenReplyPlan: null });
  });

  it('rejects a plan after retraction during analysis', async () => {
    const { scope, addMessage } = await fixture();
    const message = await addMessage('Private question?');
    await store.stage(scope, [message.id]);
    const lease = await store.claim(
      scope,
      'retracted-rehearsal-worker',
      60_000,
    );
    if (!lease) throw new Error('No lease');
    await expect(
      rehearseClaimedTurn(
        db,
        scope,
        lease,
        {
          async analyze() {
            await retractStagedContactMemory(
              db,
              scope.clinicId,
              scope.contactId,
              'OWNER',
            );
            return { units: [] };
          },
          verify() {
            return Promise.reject(new Error('Unexpected verification'));
          },
        },
        'en',
        new AbortController().signal,
      ),
    ).rejects.toThrow('TURN_LEASE_LOST');
    expect(
      await db.conversationTurn.findUniqueOrThrow({
        where: { id: lease.turnId },
      }),
    ).toMatchObject({ status: 'SUPERSEDED', frozenReplyPlan: null });
    expect(await db.responseObligation.count({ where: scope })).toBe(0);
  });

  it('never stages another contact or tenant message', async () => {
    const first = await fixture();
    const second = await fixture();
    const message = await second.addMessage('Private fixture');
    await expect(store.stage(first.scope, [message.id])).rejects.toThrow(
      'TURN_INPUT_SCOPE_MISMATCH',
    );
    expect(await db.conversationTurn.count({ where: first.scope })).toBe(0);
  });

  it('rolls back grouped membership when the enclosing admission transaction fails', async () => {
    const { scope, addMessage } = await fixture();
    const message = await addMessage('Atomic admission fixture');
    const policy = { quietMs: 0, maxWaitMs: 0, maxMessages: 10 };
    await expect(
      withTenantTransaction(db, scope.clinicId, async (tx) => {
        const grouped = await store.stageReadyGroupInTransaction(
          tx,
          scope,
          [message.id],
          policy,
        );
        expect(grouped.status).toBe('READY');
        throw new Error('ADMISSION_WRITE_FAILED');
      }),
    ).rejects.toThrow('ADMISSION_WRITE_FAILED');
    expect(await db.conversationTurn.count({ where: scope })).toBe(0);
    expect(
      await db.conversationTurnInput.count({
        where: { clinicId: scope.clinicId, messageId: message.id },
      }),
    ).toBe(0);
    const recovered = await store.stageReadyGroup(scope, [message.id], policy);
    expect(recovered.status).toBe('READY');
    expect(await db.conversationTurn.count({ where: scope })).toBe(1);
    expect(
      await db.conversationTurnInput.count({
        where: { clinicId: scope.clinicId, messageId: message.id },
      }),
    ).toBe(1);
  });
});
