import { z } from 'zod';
import {
  availabilityReadProjection,
  availabilityReadSchema,
  readTurnAvailability,
  validateAvailabilityReads,
} from '../src/portfolio/turns/turn-availability.js';
import { randomUUID, createHash } from 'node:crypto';
import { createDatabaseClient } from '@clinic/database';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { PortfolioTurnModelService } from '../src/portfolio/turns/portfolio-turn-model.service.js';

import { withTenantTransaction } from '../src/database/tenant-transaction-context.js';
import { ContextBuilder } from '../src/portfolio/turns/context-builder.js';
import {
  customerRecallEvidence,
  fitTurnModelContext,
  projectTurnModelContext,
  projectWorkflow,
  turnContextEvidence,
} from '../src/portfolio/turns/turn-model-context.js';
import { DurableTurnStore } from '../src/portfolio/turns/durable-turn-store.js';
import {
  persistVerifiedMemory,
  eraseContactMemory,
  retractStagedContactMemory,
} from '../src/portfolio/turns/memory-store.js';
import { deferTurnWithObligations } from '../src/portfolio/turns/response-obligation-store.js';
import { rehearseClaimedTurn } from './helpers/p1-rehearsal.js';
import { purgeRecord } from '../src/record-deletion/deletion-mutations.js';
import { reconcileTurnDelivery } from '../src/portfolio/turns/turn-delivery-reconciliation.js';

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
  it.each(['Asha', 'Ravi'])(
    'replaces an expired singleton from a fresh verified source (%s)',
    async (nextName) => {
      const { scope, addMessage } = await fixture();
      const old = await addMessage('Asha');
      const fresh = await addMessage(nextName);
      const historical = await addMessage('Rohan');
      const expiry = new Date(Date.now() - 60_000);
      await db.message.update({
        where: { id: old.id },
        data: { createdAt: new Date(expiry.getTime() - 60_000) },
      });
      await db.message.update({
        where: { id: historical.id },
        data: { createdAt: expiry },
      });
      await store.stage(scope, [old.id, historical.id, fresh.id]);
      const lease = await store.claim(scope, 'expired-memory', 60_000);
      if (!lease) throw new Error('Expected lease');
      const persist = (messageId: string, quote: string, revision: number) =>
        withTenantTransaction(db, scope.clinicId, (tx) =>
          persistVerifiedMemory(
            tx,
            scope,
            lease,
            { memoryEpoch: 0, memoryRevision: revision },
            {
              field: 'customerName',
              inquiryId: null,
              messageId,
              startUtf16: 0,
              endUtf16: quote.length,
              quote,
            },
          ),
        );
      const first = await persist(old.id, 'Asha', 0);
      await db.customerMemoryFact.update({
        where: { id: first.id },
        data: { validUntil: expiry },
      });
      const before = await context.build(scope, lease);
      if (before.status !== 'READY') throw new Error('Expected context');
      expect(projectTurnModelContext(before).customerIdentity.name).toBeNull();
      expect(customerRecallEvidence(before)).toEqual([]);
      await expect(persist(historical.id, 'Rohan', 1)).rejects.toThrow(
        'MEMORY_SOURCE_REPLAY_STALE',
      );
      expect(
        await db.patient.findUniqueOrThrow({ where: { id: scope.contactId } }),
      ).toMatchObject({ memoryRevision: 1 });
      const replacement = await persist(fresh.id, nextName, 1);
      expect(replacement.status).toBe('ACTIVE');
      expect(replacement.id).not.toBe(first.id);
      expect(
        await db.customerMemoryFact.findUniqueOrThrow({
          where: { id: first.id },
        }),
      ).toMatchObject({ status: 'SUPERSEDED', supersededById: replacement.id });
      await expect(persist(old.id, 'Asha', 2)).rejects.toThrow(
        'MEMORY_SOURCE_REPLAY_STALE',
      );
      const after = await context.build(scope, lease);
      if (after.status !== 'READY') throw new Error('Expected context');
      expect(after.customerIdentity.name).toBe(nextName);
      expect(after.customerFacts).toHaveLength(1);
      expect(after.revisions.memoryRevision).toBe(2);
    },
  );

  it('retains same-provider-second dialogue without including current, future, failed or foreign messages', async () => {
    const { scope, addMessage } = await fixture();
    const other = await fixture();
    const at = new Date(Math.floor(Date.now() / 1000) * 1000 - 1000);
    const prior = await addMessage('The earlier project is a website.');
    const current = await addMessage('Please schedule a discussion.');
    await db.message.updateMany({
      where: { id: { in: [prior.id, current.id] } },
      data: { createdAt: at },
    });
    const delivered = await db.message.create({
      data: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        direction: 'OUTBOUND',
        senderType: 'BOT',
        messageType: 'TEXT',
        status: 'DELIVERED',
        textBody: 'What would you like to discuss?',
        createdAt: at,
      },
    });
    const acknowledged = await db.message.create({
      data: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        direction: 'OUTBOUND',
        senderType: 'BOT',
        messageType: 'TEXT',
        status: 'SENT',
        outboundSendState: 'ACKNOWLEDGED',
        outboundSendStartedAt: at,
        providerMessageId: `wamid.${randomUUID()}`,
        textBody: 'Which date and time works for you?',
        createdAt: at,
      },
    });
    const failed = await db.message.create({
      data: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        direction: 'OUTBOUND',
        senderType: 'BOT',
        messageType: 'TEXT',
        status: 'FAILED',
        textBody: 'An undelivered draft.',
        createdAt: at,
      },
    });
    const future = await addMessage('A later customer request.');
    await db.message.update({
      where: { id: future.id },
      data: { createdAt: new Date(at.getTime() + 1000) },
    });
    const foreign = await other.addMessage('Another customer project.');
    await db.message.update({
      where: { id: foreign.id },
      data: { createdAt: at },
    });
    await store.stage(scope, [current.id]);
    const lease = await store.claim(scope, 'same-second-context', 60_000);
    if (!lease) throw new Error('Expected context lease');
    const snapshot = await context.build(scope, lease);
    if (snapshot.status !== 'READY') throw new Error('Expected ready context');
    const ids = snapshot.recentDialogue.map((message) => message.id);
    expect(ids).toContain(prior.id);
    expect(ids).toContain(delivered.id);
    expect(ids).toContain(acknowledged.id);
    for (const excluded of [current, failed, future, foreign])
      expect(ids).not.toContain(excluded.id);
    expect(projectTurnModelContext(snapshot).currentInputs).toEqual([
      expect.objectContaining({ id: current.id, text: current.textBody }),
    ]);
  });

  it('rejects cross-tenant and inbound-message frozen envelope links in PostgreSQL', async () => {
    const first = await fixture();
    const second = await fixture();
    const inbound = await first.addMessage('Current request');
    const foreign = await db.message.create({
      data: {
        clinicId: second.scope.clinicId,
        conversationId: second.scope.conversationId,
        direction: 'OUTBOUND',
        senderType: 'BOT',
        messageType: 'TEXT',
        status: 'QUEUED',
        textBody: 'Other tenant reply',
      },
    });
    const turn = await store.stage(first.scope, [inbound.id]);
    for (const messageId of [inbound.id, foreign.id]) {
      await expect(
        db.portfolioTurnEnvelope.create({
          data: {
            clinicId: first.scope.clinicId,
            conversationId: first.scope.conversationId,
            turnId: turn.turnId,
            messageId,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    }
    expect(
      await db.portfolioTurnEnvelope.count({
        where: { clinicId: first.scope.clinicId },
      }),
    ).toBe(0);
  });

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
    const reference = `customer-memory:${fact.id}:${String(fact.revision)}`;
    expect(turnContextEvidence(current).get(reference)).toBe(quote);
    expect(customerRecallEvidence(current)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ evidenceId: reference, text: quote }),
      ]),
    );
    expect(
      turnContextEvidence({
        ...current,
        customerFacts: current.customerFacts.map((item) => ({
          ...item,
          revision: item.revision + 1,
        })),
      }).has(reference),
    ).toBe(false);
    const conflicting = {
      ...current,
      customerIdentity: { ...current.customerIdentity, name: 'Stale name' },
      customerFacts: [],
      memoryConflicts: current.customerFacts,
    };
    expect(customerRecallEvidence(conflicting)).toEqual([]);
    expect(
      projectTurnModelContext(conflicting).customerIdentity.name,
    ).toBeNull();
    const privateFact = {
      ...current,
      customerFacts: current.customerFacts.map((item) => ({
        ...item,
        value: { kind: 'CUSTOMER_STATED_TEXT', text: 'private@example.test' },
      })),
    };
    expect(turnContextEvidence(privateFact).has(reference)).toBe(false);
    expect(JSON.stringify(projectTurnModelContext(privateFact))).not.toContain(
      'private@example.test',
    );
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

  it('keeps memory conflicts unsettled and fences stale erasure targets', async () => {
    const { scope, addMessage } = await fixture();
    const text = 'Asha; Ravi; Rohan';
    const message = await addMessage(text);
    await store.stage(scope, [message.id]);
    const lease = await store.claim(scope, 'memory-conflict-worker', 60_000);
    if (!lease) throw new Error('Expected lease');
    const proposal = (quote: string) => ({
      field: 'customerName',
      inquiryId: null,
      messageId: message.id,
      startUtf16: text.indexOf(quote),
      endUtf16: text.indexOf(quote) + quote.length,
      quote,
    });
    const persist = (quote: string, revision: number, priorFactId?: string) =>
      withTenantTransaction(db, scope.clinicId, (tx) =>
        persistVerifiedMemory(
          tx,
          scope,
          lease,
          { memoryEpoch: 0, memoryRevision: revision },
          proposal(quote),
          priorFactId
            ? { kind: 'EXPLICIT_CORRECTION', priorFactId }
            : { kind: 'ASSERTION' },
        ),
      );
    const first = await persist('Asha', 0);
    const conflicting = await persist('Ravi', 1);
    expect(conflicting.status).toBe('CONFLICT');
    const before = await context.build(scope, lease);
    if (before.status !== 'READY') throw new Error(before.reason);
    expect(before.customerFacts).toHaveLength(0);
    expect(before.memoryConflicts).toHaveLength(2);
    expect(before.customerIdentity.name).toBeNull();
    expect(customerRecallEvidence(before)).toEqual([]);
    const corrected = await persist('Rohan', 2, conflicting.id);
    const after = await context.build(scope, lease);
    if (after.status !== 'READY') throw new Error(after.reason);
    expect(after.memoryConflicts).toHaveLength(0);
    expect(customerRecallEvidence(after)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ factId: corrected.id, text: 'Rohan' }),
      ]),
    );
    const ownerCorrected = {
      ...after,
      customerFacts: after.customerFacts.map((fact) => ({
        ...fact,
        provenance: 'OWNER_CONFIRMED',
        value: { kind: 'OWNER_CORRECTED_TEXT', text: 'Rohan' },
      })),
    };
    expect(customerRecallEvidence(ownerCorrected)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          factId: corrected.id,
          provenance: 'OWNER_CONFIRMED',
        }),
      ]),
    );
    await expect(persist('Asha', 3)).rejects.toThrow(
      'MEMORY_SOURCE_REPLAY_STALE',
    );
    await expect(
      eraseContactMemory(db, scope.clinicId, scope.contactId, 'OWNER', {
        factId: first.id,
      }),
    ).rejects.toThrow('MEMORY_ERASURE_TARGET_STALE');
    const stillCurrent = await db.patient.findUniqueOrThrow({
      where: { id: scope.contactId },
    });
    expect(stillCurrent.memoryEpoch).toBe(0);
    expect(stillCurrent.name).toBe('Rohan');
    await eraseContactMemory(db, scope.clinicId, scope.contactId, 'OWNER', {
      factId: corrected.id,
    });
    const rows = await db.customerMemoryFact.findMany({
      where: { clinicId: scope.clinicId, contactId: scope.contactId },
    });
    expect(rows).toHaveLength(3);
    expect(
      rows.every((fact) => fact.status === 'RETRACTED' && fact.value === null),
    ).toBe(true);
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

  it('projects only active V2 workflow fields, never private legacy context', () => {
    const meetingTypeId = randomUUID();
    const raw = {
      flow: 'BUSINESS_WHATSAPP_V2',
      stage: 'SELECT_DATE',
      meetingTypeId,
      updatedAt: '2026-11-28T20:00:00.000Z',
      privateNote: 'do not send',
      customerEmail: 'customer@example.test',
    };
    expect(projectWorkflow(raw, new Set([meetingTypeId]))).toEqual({
      flow: raw.flow,
      stage: raw.stage,
      meetingTypeId,
      updatedAt: raw.updatedAt,
    });
    expect(projectWorkflow(raw, new Set())).toBeNull();
    expect(
      projectWorkflow(
        { ...raw, flow: 'BUSINESS_WHATSAPP_V1' },
        new Set([meetingTypeId]),
      ),
    ).toBeNull();
  });

  it('builds scoped historical evidence and fences later history changes', async () => {
    const { scope, addMessage } = await fixture();
    const other = await fixture();
    const old = await addMessage(
      'Orchid requirement; contact author@example.test',
    );
    await db.message.update({
      where: { id: old.id },
      data: { createdAt: new Date(Date.now() - 60_000) },
    });
    const unrelated = await other.addMessage(
      'Orchid unrelated private requirement',
    );
    const delivered = await db.message.create({
      data: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        direction: 'OUTBOUND',
        senderType: 'USER',
        messageType: 'TEXT',
        status: 'DELIVERED',
        textBody: 'Orchid earlier reply',
        createdAt: new Date(Date.now() - 50_000),
      },
    });
    const failed = await db.message.create({
      data: {
        clinicId: scope.clinicId,
        conversationId: scope.conversationId,
        direction: 'OUTBOUND',
        senderType: 'BOT',
        messageType: 'TEXT',
        status: 'FAILED',
        textBody: 'Orchid failed draft must not be history',
        createdAt: new Date(Date.now() - 40_000),
      },
    });
    const current = await addMessage('Orchid requirement status?');
    await store.stage(scope, [current.id]);
    const lease = await store.claim(scope, 'history-context-fixture', 60_000);
    if (!lease) throw new Error('Expected lease');
    const before = await context.build(scope, lease);
    if (
      before.status !== 'READY' ||
      before.historicalEvidence.status !== 'READY'
    )
      throw new Error('Expected history');
    const projected = projectTurnModelContext({
      ...before,
      observedAt: new Date('2026-11-28T20:00:00.000Z'),
      bookingConfiguration: {
        ...before.bookingConfiguration,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(projected.clock).toMatchObject({
      localDate: '2026-11-29',
      localTime: '01:30',
      timezone: 'Asia/Kolkata',
    });
    expect(projected.currentInputs[0]?.receivedAt).toBe(
      current.createdAt.toISOString(),
    );
    if (projected.historicalEvidence.status !== 'READY')
      throw new Error('Expected projected history');
    expect(
      projected.historicalEvidence.matches.some((item) =>
        projected.recentDialogue.some((recent) => recent.id === item.id),
      ),
    ).toBe(false);
    const small = {
      ...projected,
      historicalEvidence: {
        ...projected.historicalEvidence,
        matches: before.historicalEvidence.matches.map((item) => ({
          ...item,
          text: 'x'.repeat(10000),
        })),
      },
    };
    const essential = {
      ...small,
      historicalEvidence: { ...small.historicalEvidence, matches: [] },
    };
    const essentialSize = Buffer.byteLength(JSON.stringify(essential), 'utf8');
    const original = JSON.stringify(small);
    expect(fitTurnModelContext(small, essentialSize)).toEqual(essential);
    expect(fitTurnModelContext(small, 1)).toBeNull();
    expect(JSON.stringify(small)).toBe(original);
    const stage = {
      ...small,
      historicalEvidence: {
        ...small.historicalEvidence,
        matches: small.historicalEvidence.matches.map((item) => ({
          ...item,
          text: 'वेबसाइट🙂'.repeat(1000),
        })),
      },
      proposedActions: [{ id: 'fixture-action' }],
      composedText: 'कृपया अधिक जानकारी दें।',
    };
    const withPrefix = (length: number) => ({
      ...stage,
      historicalEvidence: {
        ...stage.historicalEvidence,
        matches: stage.historicalEvidence.matches.slice(0, length),
      },
    });
    const byteSize = (value: object) =>
      Buffer.byteLength(JSON.stringify(value), 'utf8');
    const beforeFit = JSON.stringify(stage);
    for (let n = 0; n <= stage.historicalEvidence.matches.length; n++) {
      const expected = withPrefix(n);
      expect(fitTurnModelContext(stage, byteSize(expected))).toEqual(expected);
      expect(JSON.stringify(stage)).toBe(beforeFit);
      if (n > 0) {
        expect(fitTurnModelContext(stage, byteSize(expected) - 1)).toEqual(
          withPrefix(n - 1),
        );
      }
    }
    const trimmed = fitTurnModelContext(stage, byteSize(withPrefix(0)) - 1);
    if (trimmed) {
      expect(trimmed.currentInputs).toEqual(stage.currentInputs);
      expect(trimmed.customerFacts).toEqual(stage.customerFacts);
      expect(trimmed.bookingConfiguration).toEqual(stage.bookingConfiguration);
      expect(byteSize(trimmed)).toBeLessThan(byteSize(withPrefix(0)));
    }
    const ids = before.historicalEvidence.matches.map((item) => item.id);
    expect(ids).toContain(old.id);
    expect(ids).toContain(delivered.id);
    expect(ids).not.toContain(failed.id);
    expect(ids).not.toContain(unrelated.id);
    expect(JSON.stringify(before.historicalEvidence)).not.toContain(
      'author@example.test',
    );
    await db.message.update({
      where: { id: delivered.id },
      data: { textBody: 'Orchid amended earlier reply' },
    });
    const after = await context.build(scope, lease);
    if (after.status !== 'READY') throw new Error('Expected refreshed history');
    expect(after.revisions.entityRevisions.history).not.toBe(
      before.revisions.entityRevisions.history,
    );
  });

  it.each([false, true])(
    'requires a complete delivered attempt despite prior failure=%s',
    async (priorFailure) => {
      const { scope, addMessage } = await fixture();
      const inbound = await addMessage('Multi-envelope delivery fixture');
      const staged = await store.stage(scope, [inbound.id]);
      const lease = await store.claim(scope, 'envelope-ledger-fixture', 60_000);
      if (!lease) throw new Error('Expected lease');
      const snapshot = await context.build(scope, lease);
      if (snapshot.status !== 'READY' || !snapshot.inbound[0])
        throw new Error('Expected source span');
      const span = snapshot.inbound[0];
      const obligation = await db.responseObligation.create({
        data: {
          ...scope,
          sourceTurnId: staged.turnId,
          sourceSpanId: span.id,
          sourceMessageId: inbound.id,
          startUtf16: span.startUtf16,
          endUtf16: span.endUtf16,
          kind: 'CUSTOMER_REQUEST',
          state: 'PLANNED',
        },
      });
      await db.conversationTurn.update({
        where: { id: staged.turnId },
        data: {
          status: 'COMMITTED',
          leaseOwner: null,
          leaseClaimedAt: null,
          leaseExpiresAt: null,
        },
      });
      if (priorFailure) {
        const priorInput = await addMessage('Earlier failed reply fixture');
        const prior = await store.stage(scope, [priorInput.id]);
        await db.conversationTurn.update({
          where: { id: prior.turnId },
          data: { status: 'DEFERRED', terminalReason: 'DELIVERY_FAILED' },
        });
        const failed = await db.message.create({
          data: {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
            direction: 'OUTBOUND',
            senderType: 'BOT',
            messageType: 'TEXT',
            status: 'FAILED',
            textBody: 'Failed attempt fixture',
          },
        });
        await db.portfolioTurnEnvelope.create({
          data: {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
            turnId: prior.turnId,
            messageId: failed.id,
          },
        });
        await db.portfolioObligationEnvelope.create({
          data: {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
            obligationId: obligation.id,
            messageId: failed.id,
          },
        });
        await db.$transaction((tx) =>
          reconcileTurnDelivery(tx, scope.clinicId, failed.id, 'FAILED'),
        );
      }
      const messages = [];
      for (const status of ['DELIVERED', 'SENT'] as const) {
        const message = await db.message.create({
          data: {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
            direction: 'OUTBOUND',
            messageType: 'TEXT',
            senderType: 'BOT',
            status,
            providerMessageId: `wamid.ledger.${randomUUID()}`,
            textBody: 'Envelope fixture',
            outboundSendState: 'ACKNOWLEDGED',
          },
        });
        messages.push(message);
        await db.portfolioTurnEnvelope.create({
          data: {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
            turnId: staged.turnId,
            messageId: message.id,
          },
        });
        await db.portfolioObligationEnvelope.create({
          data: {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
            obligationId: obligation.id,
            messageId: message.id,
          },
        });
      }
      const first = messages[0];
      const second = messages[1];
      if (!first || !second) throw new Error('Expected two envelopes');
      await db.$transaction((tx) =>
        reconcileTurnDelivery(tx, scope.clinicId, first.id, 'DELIVERED'),
      );
      expect(
        await db.responseObligation.findUniqueOrThrow({
          where: { id: obligation.id },
        }),
      ).toMatchObject({
        state: priorFailure ? 'DELIVERY_FAILED_NEEDS_RECOVERY' : 'PLANNED',
      });
      expect(
        await db.conversationTurn.findUniqueOrThrow({
          where: { id: staged.turnId },
        }),
      ).toMatchObject({ status: 'COMMITTED' });
      await db.message.update({
        where: { id: second.id },
        data: { status: 'DELIVERED' },
      });
      await db.$transaction((tx) =>
        reconcileTurnDelivery(tx, scope.clinicId, second.id, 'DELIVERED'),
      );
      expect(
        await db.responseObligation.findUniqueOrThrow({
          where: { id: obligation.id },
        }),
      ).toMatchObject({
        state: 'RESOLVED',
        resolutionEvidence: {
          kind: 'WHATSAPP_DELIVERY',
        },
      });
      const resolved = await db.responseObligation.findUniqueOrThrow({
        where: { id: obligation.id },
      });
      expect(resolved.resolutionEvidence).toHaveProperty(
        'messageIds',
        expect.arrayContaining([first.id, second.id]),
      );
      expect(
        await db.portfolioObligationEnvelope.count({
          where: { clinicId: scope.clinicId, obligationId: obligation.id },
        }),
      ).toBe(priorFailure ? 3 : 2);
      expect(
        await db.conversationTurn.findUniqueOrThrow({
          where: { id: staged.turnId },
        }),
      ).toMatchObject({ status: 'COMPLETED' });
    },
  );

  it.each([
    'CURRENT',
    'BUSY',
    'TAMPERED',
    'EXPIRED',
    'FOREIGN',
    'KOLKATA',
    'NEW_YORK',
  ] as const)(
    'revalidates public availability against PostgreSQL: %s',
    async (scenario) => {
      const { scope, addMessage } = await fixture();
      const typeId = randomUUID();
      const timezone =
        scenario === 'KOLKATA'
          ? 'Asia/Kolkata'
          : scenario === 'NEW_YORK'
            ? 'America/New_York'
            : 'UTC';
      const policy = {
        businessId: scope.clinicId,
        mode: 'INSTANT',
        timezone,
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        minimumNoticeMinutes: 0,
        maximumAdvanceDays: 60,
        meetingTypes: [
          {
            id: typeId,
            name: 'Fixture consultation',
            durationMinutes: 30,
            active: true,
          },
        ],
        weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          windows: [{ startMinute: 540, endMinute: 660 }],
          breaks: [],
        })),
        closedDates: [],
        updatedAt: new Date().toISOString(),
      };
      const calendar = await db.portfolioCalendar.create({
        data: {
          clinicId: scope.clinicId,
          timezone,
          mode: 'INSTANT',
          policyJson: policy,
        },
      });
      await db.portfolioAutomationRuntime.create({
        data: { clinicId: scope.clinicId, engineVersion: 2, phase: 'ACTIVE' },
      });
      const message = await addMessage(
        'Please check the fixture consultation availability',
      );
      await store.stage(scope, [message.id]);
      const lease = await store.claim(scope, 'availability-reader', 60_000);
      if (!lease) throw new Error('Expected read lease');
      const snapshot = await context.build(scope, lease);
      if (snapshot.status !== 'READY' || !snapshot.inbound[0])
        throw new Error('Expected read context');
      const date = new Date(snapshot.observedAt.getTime() + 2 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const reads = await readTurnAvailability(
        { client: db } as never,
        scope,
        lease,
        {
          accepted: [
            {
              id: 'availability-request',
              spanIds: [snapshot.inbound[0].id],
              topic: 'Calendar availability',
              kind: 'ACTION',
              evidenceRefs: [],
              action: {
                capability: 'READ_AVAILABILITY',
                input: { meetingTypeRef: typeId, date },
              },
            },
          ],
          unresolvedSpanIds: [],
        },
        snapshot.revisions,
      );
      const read = reads[0];
      if (!read?.slots[0]) throw new Error('Expected actual available slots');
      expect(reads).toHaveLength(1);
      expect(
        await db.conversationTurn.findUniqueOrThrow({
          where: { id: lease.turnId },
        }),
      ).toMatchObject({ segments: { readResults: reads } });
      const projection = availabilityReadProjection(read);
      expect(
        projection.localSlots.every((slot) => slot.localDate === date),
      ).toBe(true);
      expect(projection.localSlots[0]?.localTime).toBe('09:00');
      expect(projection.reservationCreated).toBe(false);
      expect(
        await db.portfolioMeeting.count({
          where: { clinicId: scope.clinicId },
        }),
      ).toBe(0);
      if (scenario === 'CURRENT') {
        const firstSpan = snapshot.inbound[0];
        const wireSchema = z.object({
          response_format: z.object({
            json_schema: z.object({ name: z.string() }),
          }),
          messages: z.array(
            z.object({ role: z.string(), content: z.string() }),
          ),
        });
        let composedText = '';
        const fetch = vi
          .spyOn(globalThis, 'fetch')
          .mockImplementation((_url, init) => {
            if (typeof init?.body !== 'string')
              throw new Error('Expected structured request body');
            const wire = wireSchema.parse(JSON.parse(init.body));
            const stage = wire.response_format.json_schema.name;
            let value: unknown;
            if (stage === 'portfolio_turn_analysis')
              value = {
                analysis: {
                  segments: [
                    {
                      id: 'availability-request',
                      spanIds: [firstSpan.id],
                      topic: 'Calendar availability',
                      kind: 'ACTION',
                      evidenceRefs: [],
                      action: {
                        capability: 'READ_AVAILABILITY',
                        input: { meetingTypeRef: typeId, date },
                      },
                    },
                  ],
                },
                units: [],
              };
            else if (stage === 'portfolio_turn_composition') {
              const content = wire.messages.find(
                (message) => message.role === 'user',
              )?.content;
              if (!content) throw new Error('Expected composition input');
              const input = z
                .object({
                  readResults: z.array(
                    availabilityReadSchema.extend({
                      reservationCreated: z.literal(false),
                      localSlots: z.array(z.object({ localTime: z.string() })),
                    }),
                  ),
                })
                .parse(JSON.parse(content));
              const tool = input.readResults[0];
              if (!tool?.localSlots[0])
                throw new Error('Expected scoped public read in composer');
              expect(tool.localSlots[0].localTime).toBe('09:00');
              composedText =
                'Availability: 9:00 AM UTC; no reservation created.';
              value = {
                units: [
                  {
                    id: 'availability-unit',
                    spanIds: [firstSpan.id],
                    evidenceIds: ['invented-evidence-id'],
                    text: composedText,
                  },
                ],
              };
            } else if (stage === 'portfolio_turn_verification') {
              const content = wire.messages.find(
                (message) => message.role === 'user',
              )?.content;
              if (!content) throw new Error('Expected verification input');
              expect(
                z
                  .object({ composedText: z.string() })
                  .parse(JSON.parse(content)).composedText,
              ).toBe(composedText);
              value = {
                replyAccepted: true,
                units: [{ id: 'availability-unit', accepted: true }],
              };
            } else throw new Error('Unexpected model stage');
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  choices: [
                    {
                      message: { content: JSON.stringify(value) },
                      finish_reason: 'stop',
                    },
                  ],
                  usage: {
                    prompt_tokens: 20,
                    completion_tokens: 10,
                    cost: 0.0001,
                  },
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              ),
            );
          });
        try {
          const model = new PortfolioTurnModelService(
            { client: db } as never,
            new ConfigService({
              OPENROUTER_API_KEY: 'synthetic-model-test-key',
              PORTFOLIO_ANALYZER_MODEL: 'fixture/analyzer',
              PORTFOLIO_VERIFIER_MODEL: 'fixture/verifier',
            }),
          );
          const result = await model.evaluate(scope, snapshot, lease);
          expect(result?.deliveryAuthorized).toBe(false);
          expect(result?.candidates).toHaveLength(1);
          expect(result?.candidates[0]?.text).toBe(composedText);
          expect(result?.candidates[0]?.evidenceIds).toEqual([
            result?.readResults[0]?.evidenceId,
          ]);
          expect(result?.readResults).toHaveLength(1);
          expect(fetch).toHaveBeenCalledTimes(3);
          expect(
            await db.portfolioMeeting.count({
              where: { clinicId: scope.clinicId },
            }),
          ).toBe(0);
          const attempt = await db.portfolioAiReplyAttempt.findFirstOrThrow({
            where: {
              clinicId: scope.clinicId,
              conversationId: scope.conversationId,
            },
          });
          expect(attempt).toMatchObject({
            providerCalls: 3,
            meteredCalls: 3,
            promptTokens: 60,
            completionTokens: 30,
            costReportedCalls: 3,
          });
          expect(attempt.finishedAt).not.toBeNull();
          expect(Number(attempt.providerCostCredits)).toBeCloseTo(0.0003, 8);
        } finally {
          fetch.mockRestore();
        }
      }
      let clinicId = scope.clinicId;
      if (scenario === 'BUSY') {
        const startsAt = new Date(read.slots[0]);
        const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
        await db.portfolioMeeting.create({
          data: {
            clinicId,
            calendarId: calendar.id,
            meetingTypeId: typeId,
            customerName: 'Other appointment fixture',
            customerPhone: '+15559999999',
            startsAt,
            endsAt,
            reservedStartsAt: startsAt,
            reservedEndsAt: endsAt,
            status: 'CONFIRMED',
            idempotencyKey: randomUUID(),
          },
        });
      }
      if (scenario === 'TAMPERED' || scenario === 'EXPIRED') {
        if (scenario === 'TAMPERED') read.slots = ['2040-01-01T00:00:00.000Z'];
        else {
          read.observedAt = new Date(Date.now() - 60_000).toISOString();
          read.expiresAt = new Date(
            Date.parse(read.observedAt) + 30_000,
          ).toISOString();
        }
        // Even a recomputed public digest cannot authorize fabricated/stale data.
        const { evidenceId: ignored, ...value } = read;
        void ignored;
        read.evidenceId =
          'availability:' +
          createHash('sha256')
            .update(JSON.stringify([clinicId, value]))
            .digest('hex');
      }
      if (scenario === 'FOREIGN') {
        const foreign = await fixture();
        clinicId = foreign.scope.clinicId;
        await db.portfolioCalendar.create({
          data: {
            clinicId,
            timezone,
            mode: 'INSTANT',
            policyJson: { ...policy, businessId: clinicId },
          },
        });
      }
      const valid = await db.$transaction((tx) =>
        validateAvailabilityReads(
          { client: db } as never,
          tx,
          clinicId,
          lease.turnId,
          reads,
        ),
      );
      expect(valid).toBe(['CURRENT', 'KOLKATA', 'NEW_YORK'].includes(scenario));
    },
  );

  it.each([
    { accepted: true, capability: 'NO_ACTION', unknownSpan: false },
    { accepted: false, capability: 'NO_ACTION', unknownSpan: false },
    { accepted: true, capability: 'REQUEST_OWNER', unknownSpan: false },
    { accepted: true, capability: 'NO_ACTION', unknownSpan: true },
  ] as const)(
    'validates and meters analysis without action authority ($accepted/$capability/foreign=$unknownSpan)',
    async ({ accepted, capability, unknownSpan }) => {
      const { scope, addMessage } = await fixture();
      await db.clinic.update({
        where: { id: scope.clinicId },
        data: { phone: '+15551234567' },
      });
      const message = await addMessage(
        'Published question? Email author@example.test',
      );
      await store.stage(scope, [message.id]);
      const lease = await store.claim(scope, 'model-fixture', 60_000);
      if (!lease) throw new Error('Expected lease');
      const snapshot = await context.build(scope, lease);
      if (snapshot.status !== 'READY') throw new Error('Expected context');
      const span = snapshot.inbound[0];
      const fact = snapshot.publishedFacts[0];
      if (!span || !fact) throw new Error('Expected scoped evidence');
      const response = (value: unknown) =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: JSON.stringify(value) },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.0001 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('Unexpected provider call'))
        .mockResolvedValueOnce(
          response({
            analysis: {
              segments: [
                {
                  id: 'segment-one',
                  spanIds: [unknownSpan ? 'foreign-span' : span.id],
                  topic: 'Published fixture question',
                  kind: 'QUESTION',
                  evidenceRefs: [fact.id],
                  action: { capability, input: {} },
                },
              ],
            },
            units: [
              {
                id: 'unit-one',
                spanIds: [span.id],
                evidenceIds: [fact.id],
                text: 'Published answer',
              },
            ],
          }),
        )
        .mockResolvedValueOnce(
          response(
            capability === 'REQUEST_OWNER'
              ? { decisions: [{ segmentId: 'segment-one', authorized: false }] }
              : {
                  replyAccepted: accepted,
                  units: [{ id: 'unit-one', accepted }],
                },
          ),
        );
      if (capability === 'REQUEST_OWNER') {
        // Exercise the new response-only path, while deliberately withholding
        // final approval. A denied action is never a successful owner handoff.
        fetch
          .mockResolvedValueOnce(
            response({
              units: [
                {
                  id: 'clarify-denied',
                  spanIds: [span.id],
                  evidenceIds: ['assistant-identity'],
                  text: 'Which part of the published information would you like to clarify?',
                },
              ],
            }),
          )
          .mockResolvedValueOnce(
            response({
              replyAccepted: false,
              units: [{ id: 'clarify-denied', accepted: false }],
            }),
          );
      }
      try {
        const models = new PortfolioTurnModelService(
          { client: db } as never,
          new ConfigService({
            OPENROUTER_API_KEY: 'synthetic-model-test-key',
            PORTFOLIO_ANALYZER_MODEL: 'fixture/analyzer',
            PORTFOLIO_VERIFIER_MODEL: 'fixture/verifier',
          }),
        );
        const result = await models.evaluate(scope, snapshot, lease);
        expect(result?.deliveryAuthorized).toBe(false);
        expect(result?.candidates).toHaveLength(
          accepted && capability === 'NO_ACTION' && !unknownSpan ? 1 : 0,
        );
        expect(result?.analysis.accepted).toHaveLength(unknownSpan ? 0 : 1);
        if (capability === 'REQUEST_OWNER')
          expect(result?.analysis.accepted[0]).toMatchObject({
            kind: 'CLARIFICATION',
            action: { capability: 'NO_ACTION' },
          });
        expect(
          await db.portfolioTask.count({ where: { clinicId: scope.clinicId } }),
        ).toBe(0);
        expect(
          await db.conversation.findUniqueOrThrow({
            where: { id: scope.conversationId },
          }),
        ).toMatchObject({ mode: 'BOT' });
        expect(
          await db.portfolioMeeting.count({
            where: { clinicId: scope.clinicId },
          }),
        ).toBe(0);
        const expectedCalls = unknownSpan
          ? 1
          : capability === 'REQUEST_OWNER'
            ? 4
            : 2;
        expect(fetch).toHaveBeenCalledTimes(expectedCalls);
        const body = fetch.mock.calls[0]?.[1]?.body;
        if (typeof body !== 'string')
          throw new Error('Expected provider request body');
        expect(body).toContain('+15551234567');
        expect(body).not.toContain(span.id);
        expect(body).toContain('ref_1');
        expect(body).toContain('assistant-identity');
        expect(body).toContain('Mishti');
        expect(body).not.toContain('author@example.test');

        const attempt = await db.portfolioAiReplyAttempt.findFirstOrThrow({
          where: {
            clinicId: scope.clinicId,
            conversationId: scope.conversationId,
          },
        });
        expect(attempt).toMatchObject({
          providerCalls: expectedCalls,
          meteredCalls: expectedCalls,
          promptTokens: expectedCalls * 20,
          completionTokens: expectedCalls * 10,
          costReportedCalls: expectedCalls,
        });
        expect(attempt.finishedAt).not.toBeNull();
        expect(Number(attempt.providerCostCredits)).toBe(
          expectedCalls * 0.0001,
        );
      } finally {
        fetch.mockRestore();
      }
    },
  );

  it.each([true, false])(
    'requires scoped recall evidence and independent verification (%s)',
    async (accepted) => {
      const { scope, addMessage } = await fixture();
      const message = await addMessage('My name is Asha');
      await store.stage(scope, [message.id]);
      const lease = await store.claim(scope, 'recall-fixture', 60_000);
      if (!lease) throw new Error('Expected lease');
      const fact = await withTenantTransaction(db, scope.clinicId, (tx) =>
        persistVerifiedMemory(
          tx,
          scope,
          lease,
          { memoryEpoch: 0, memoryRevision: 0 },
          {
            field: 'customerName',
            inquiryId: null,
            messageId: message.id,
            startUtf16: 11,
            endUtf16: 15,
            quote: 'Asha',
          },
        ),
      );
      const snapshot = await context.build(scope, lease);
      if (snapshot.status !== 'READY') throw new Error('Expected context');
      const span = snapshot.inbound[0];
      if (!span) throw new Error('Expected span');
      const evidenceId = `customer-memory:${fact.id}:${String(fact.revision)}`;
      const unit = {
        id: 'recall',
        spanIds: [span.id],
        evidenceIds: [evidenceId],
        text: 'You told me your name is Asha.',
      };
      const response = (value: unknown) =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: JSON.stringify(value) },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.0001 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('Unexpected provider call'))
        .mockResolvedValueOnce(
          response({
            analysis: {
              segments: [
                {
                  id: 'recall-segment',
                  spanIds: [span.id],
                  topic: 'Customer identity',
                  kind: 'OTHER',
                  evidenceRefs: [evidenceId],
                  action: { capability: 'NO_ACTION', input: {} },
                },
              ],
            },
            units: [unit],
          }),
        )
        .mockResolvedValueOnce(
          response({
            replyAccepted: accepted,
            units: [{ id: unit.id, accepted }],
          }),
        );
      try {
        const models = new PortfolioTurnModelService(
          { client: db } as never,
          new ConfigService({
            OPENROUTER_API_KEY: 'synthetic-model-test-key',
            PORTFOLIO_ANALYZER_MODEL: 'fixture/analyzer',
            PORTFOLIO_VERIFIER_MODEL: 'fixture/verifier',
          }),
        );
        const result = await models.evaluate(scope, snapshot, lease);
        expect(result?.deliveryAuthorized).toBe(false);
        expect(result?.candidates).toEqual(accepted ? [unit] : []);
        expect(fetch).toHaveBeenCalledTimes(2);
      } finally {
        fetch.mockRestore();
      }
    },
  );

  it('filters unsupported literal claims before the first verification call', async () => {
    const { scope, addMessage } = await fixture();
    const messages = await Promise.all([
      addMessage('Published question'),
      addMessage('Unknown price?'),
    ]);
    await store.stage(
      scope,
      messages.map((message) => message.id),
    );
    const lease = await store.claim(scope, 'pre-filter-fixture', 60_000);
    if (!lease) throw new Error('Expected lease');
    const snapshot = await context.build(scope, lease);
    if (snapshot.status !== 'READY') throw new Error('Expected context');
    const [first, second] = snapshot.inbound;
    const fact = snapshot.publishedFacts[0];
    if (!first || !second || !fact) throw new Error('Expected sources');
    const supported = {
      id: 'valid',
      spanIds: [first.id],
      evidenceIds: [fact.id],
      text: 'Published answer',
    };
    const unsupported = {
      id: 'invalid',
      spanIds: [second.id],
      evidenceIds: [fact.id],
      text: 'It costs 98765 USD.',
    };
    const response = (value: unknown) =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: JSON.stringify(value) },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.0001 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        response({
          analysis: {
            segments: [supported, unsupported].map((unit) => ({
              id: unit.id + '-intent',
              spanIds: unit.spanIds,
              topic: 'Customer question',
              kind: 'QUESTION',
              evidenceRefs: unit.evidenceIds,
              action: { capability: 'NO_ACTION', input: {} },
            })),
          },
          units: [supported, unsupported],
        }),
      )
      .mockResolvedValueOnce(response({ units: [supported] }))
      .mockResolvedValueOnce(
        response({
          replyAccepted: true,
          units: [{ id: supported.id, accepted: true }],
        }),
      );
    try {
      const models = new PortfolioTurnModelService(
        { client: db } as never,
        new ConfigService({
          OPENROUTER_API_KEY: 'synthetic-model-test-key',
          PORTFOLIO_ANALYZER_MODEL: 'fixture/analyzer',
          PORTFOLIO_VERIFIER_MODEL: 'fixture/verifier',
        }),
      );
      const result = await models.evaluate(scope, snapshot, lease);
      expect(result?.candidates).toEqual([supported]);
      expect(fetch).toHaveBeenCalledTimes(3);
      const body = fetch.mock.calls[2]?.[1]?.body;
      if (typeof body !== 'string')
        throw new Error('Expected verification request');
      const wire = z
        .object({ messages: z.array(z.object({ content: z.string() })) })
        .parse(JSON.parse(body));
      const input = z
        .object({
          composedText: z.string(),
          omittedSpanIds: z.array(z.string()),
          verificationRisk: z.string(),
        })
        .parse(JSON.parse(wire.messages[1]?.content ?? '{}'));
      expect(input.composedText).toBe(supported.text);
      expect(input.omittedSpanIds).toEqual(['ref_2']);
      expect(input.verificationRisk).toBe('GROUNDED_INFORMATION');
    } finally {
      fetch.mockRestore();
    }
  });

  it.each([true, false])(
    'rechecks a partial informational envelope before returning candidates (%s)',
    async (repairAccepted) => {
      const { scope, addMessage } = await fixture();
      const messages = await Promise.all([
        addMessage('Published question'),
        addMessage('Who are you?'),
        addMessage('Unknown price?'),
      ]);
      await store.stage(
        scope,
        messages.map((message) => message.id),
      );
      const lease = await store.claim(scope, 'partial-fixture', 60_000);
      if (!lease) throw new Error('Expected lease');
      const snapshot = await context.build(scope, lease);
      if (snapshot.status !== 'READY') throw new Error('Expected context');
      const fact = snapshot.publishedFacts[0];
      if (!fact || snapshot.inbound.length !== 3)
        throw new Error('Expected three spans and published evidence');
      const units = [
        { id: 'supported', text: 'Published answer', evidenceId: fact.id },
        {
          id: 'identity',
          text: 'I am Mishti, the AI assistant.',
          evidenceId: 'assistant-identity',
        },
        { id: 'unsupported', text: 'Unsupported price', evidenceId: fact.id },
      ].map((unit, index) => {
        const span = snapshot.inbound[index];
        if (!span) throw new Error('Missing span');
        return {
          id: unit.id,
          text: unit.text,
          evidenceIds: [unit.evidenceId],
          spanIds: [span.id],
        };
      });
      const response = (value: unknown) =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: JSON.stringify(value) },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.0001 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('Unexpected provider call'))
        .mockResolvedValueOnce(
          response({
            analysis: {
              segments: units.map((unit) => ({
                id: 'segment-' + unit.id,
                spanIds: unit.spanIds,
                topic: unit.id,
                kind: 'QUESTION',
                evidenceRefs: unit.evidenceIds,
                action: { capability: 'NO_ACTION', input: {} },
              })),
            },
            units,
          }),
        )
        .mockResolvedValueOnce(
          response({
            replyAccepted: false,
            units: units.map((unit) => ({
              id: unit.id,
              accepted: unit.id !== 'unsupported',
            })),
          }),
        )
        .mockResolvedValueOnce(
          response({
            replyAccepted: repairAccepted,
            units: units.slice(0, 2).map((unit) => ({
              id: unit.id,
              accepted: repairAccepted,
            })),
          }),
        );
      try {
        const models = new PortfolioTurnModelService(
          { client: db } as never,
          new ConfigService({
            OPENROUTER_API_KEY: 'synthetic-model-test-key',
            PORTFOLIO_ANALYZER_MODEL: 'fixture/analyzer',
            PORTFOLIO_VERIFIER_MODEL: 'fixture/verifier',
          }),
        );
        const result = await models.evaluate(scope, snapshot, lease);
        expect(result?.deliveryAuthorized).toBe(false);
        expect(result?.candidates).toEqual(
          repairAccepted ? units.slice(0, 2) : [],
        );
        expect(fetch).toHaveBeenCalledTimes(3);
        const body = fetch.mock.calls[2]?.[1]?.body;
        if (typeof body !== 'string')
          throw new Error('Expected repair request');
        const payload = z
          .object({ messages: z.array(z.object({ content: z.string() })) })
          .parse(JSON.parse(body));
        const content = payload.messages[1]?.content;
        if (!content) throw new Error('Expected repair context');
        expect(
          z.object({ composedText: z.string() }).parse(JSON.parse(content))
            .composedText,
        ).toBe(
          units
            .slice(0, 2)
            .map((unit) => unit.text)
            .join('\n\n'),
        );
      } finally {
        fetch.mockRestore();
      }
    },
  );

  it('assigns admitted input once and preserves the tenant purge path', async () => {
    const { scope, addMessage } = await fixture();
    const message = await addMessage('Persisted ownership fixture');
    await db.portfolioAutomationRuntime.create({
      data: { clinicId: scope.clinicId, engineVersion: 2, phase: 'ACTIVE' },
    });
    await db.portfolioTurnAdmission.create({
      data: {
        ...scope,
        messageId: message.id,
        engineVersion: 2,
        runtimeRevision: 1,
      },
    });
    const policy = { quietMs: 0, maxWaitMs: 0, maxMessages: 10 };
    const first = await withTenantTransaction(db, scope.clinicId, (tx) =>
      store.stageAdmittedGroupInTransaction(tx, scope, policy),
    );
    expect(first.status).toBe('READY');
    expect(
      await withTenantTransaction(db, scope.clinicId, (tx) =>
        store.stageAdmittedGroupInTransaction(tx, scope, policy),
      ),
    ).toEqual({ status: 'EMPTY' });
    expect(
      await db.portfolioTurnAdmission.findUniqueOrThrow({
        where: {
          clinicId_messageId: {
            clinicId: scope.clinicId,
            messageId: message.id,
          },
        },
      }),
    ).toMatchObject({ state: 'ASSIGNED' });
    await db.$transaction((tx) =>
      purgeRecord(tx, 'clinics', scope.clinicId, scope.clinicId),
    );
    expect(
      await db.portfolioTurnAdmission.count({
        where: { clinicId: scope.clinicId },
      }),
    ).toBe(0);
    expect(await db.clinic.count({ where: { id: scope.clinicId } })).toBe(0);
  });

  it('claims only admitted V2 work and stops while paused', async () => {
    const { scope, addMessage } = await fixture();
    const historical = await addMessage('Unadmitted staging input');
    const old = await store.stage(scope, [historical.id]);
    const message = await addMessage('Explicitly admitted input');
    await db.portfolioAutomationRuntime.create({
      data: { clinicId: scope.clinicId, engineVersion: 2, phase: 'ACTIVE' },
    });
    await db.portfolioTurnAdmission.create({
      data: {
        ...scope,
        messageId: message.id,
        engineVersion: 2,
        runtimeRevision: 1,
      },
    });
    const grouped = await withTenantTransaction(db, scope.clinicId, (tx) =>
      store.stageAdmittedGroupInTransaction(tx, scope, {
        quietMs: 0,
        maxWaitMs: 0,
        maxMessages: 10,
      }),
    );
    if (grouped.status !== 'READY') throw new Error('Expected admitted turn');
    await db.portfolioAutomationRuntime.update({
      where: { clinicId: scope.clinicId },
      data: { phase: 'PAUSED' },
    });
    expect(await store.claim(scope, 'paused-worker', 60_000, true)).toBeNull();
    await db.portfolioAutomationRuntime.update({
      where: { clinicId: scope.clinicId },
      data: { phase: 'ACTIVE' },
    });
    const claims = await Promise.all([
      store.claim(scope, 'first-production-worker', 60_000, true),
      store.claim(scope, 'second-production-worker', 60_000, true),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(claims.find((claim) => claim !== null)?.turnId).toBe(grouped.turnId);
    expect(
      await db.conversationTurn.findUniqueOrThrow({
        where: { id: old.turnId },
      }),
    ).toMatchObject({ status: 'PENDING', leaseOwner: null });
    await db.portfolioTurnAdmission.deleteMany({
      where: { clinicId: scope.clinicId },
    });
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
