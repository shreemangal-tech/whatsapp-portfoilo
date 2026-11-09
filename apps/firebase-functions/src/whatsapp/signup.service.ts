import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  embeddedSignupSessionSchema,
  completeEmbeddedSignupSchema,
} from '@clinic/contracts';
import {
  MessagingProviderError,
  type MessagingProvider,
} from '@clinic/whatsapp';
import { BackendError } from '../errors.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { userRecordSchema } from '../identity/identity-record.js';
import type { WhatsAppCredentialVault } from './credential-vault.js';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import type { FirebaseWhatsAppOperationsService } from './operations.service.js';
import { WhatsAppAccountGate } from './account-gate.js';
import {
  connectionError,
  connectionInconsistent,
  nativeWhatsAppConnectionSchema,
} from './connection-records.js';
import {
  signupRecordSchema,
  signupResult,
  signupDigest,
  signupConfigHash,
  type SignupRecord,
  type EmbeddedSignupConfig,
} from './signup-records.js';

type Provider = Pick<
  MessagingProvider,
  'exchangeEmbeddedSignupCode' | 'validateConnection'
>;
const invalid = () =>
  connectionError(
    409,
    'EMBEDDED_SIGNUP_SESSION_INVALID',
    'The signup session is expired, unavailable or already consumed.',
  );
const terminal = (s: SignupRecord) =>
  ['SUCCEEDED', 'FAILED', 'SUPERSEDED', 'EXCHANGE_UNCERTAIN'].includes(
    s.status,
  );
export class FirebaseEmbeddedSignupService {
  private readonly accounts: WhatsAppAccountGate;
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly connections: FirebaseWhatsAppConnectionService,
    private readonly operations: FirebaseWhatsAppOperationsService,
    private readonly vault: WhatsAppCredentialVault | null,
    private readonly provider: Provider | null,
    private readonly config: EmbeddedSignupConfig | null,
    private readonly now = () => new Date(),
  ) {
    this.accounts = new WhatsAppAccountGate(db);
  }
  async create(actor: FirebaseActor, clinicId: string, raw: unknown = {}) {
    if (!z.strictObject({}).safeParse(raw).success)
      throw connectionError(
        400,
        'INVALID_EMBEDDED_SIGNUP_INPUT',
        'Signup data is invalid.',
      );
    const state = randomBytes(32).toString('base64url'),
      id = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const { config } = this.configuration();
      const row = await this.connections.load(tx, clinicId);
      if (row?.operationId || row?.signupSessionId)
        throw connectionError(
          409,
          'EMBEDDED_SIGNUP_IN_PROGRESS',
          'A provider setup operation must finish or be reconciled first.',
        );
      if (row) await this.accounts.unlocked(tx, row.wabaId);
      const gate = await tx.get(this.gate(clinicId));
      const oldId: unknown = gate.data()?.signupId;
      let old: SignupRecord | null = null;
      if (oldId !== undefined) {
        if (!z.uuid().safeParse(oldId).success) throw connectionInconsistent();
        old = await this.load(tx, z.uuid().parse(oldId));
        if (old?.clinicId !== clinicId) throw connectionInconsistent();
        if (
          !terminal(old) &&
          old.status !== 'OPEN' &&
          !(
            old.status === 'EXCHANGING' &&
            old.leaseUntil !== null &&
            Date.parse(old.leaseUntil) <= this.now().getTime()
          )
        )
          throw connectionError(
            409,
            'EMBEDDED_SIGNUP_IN_PROGRESS',
            'A captured signup must finish before starting another.',
          );
      }
      const at = this.now().toISOString(),
        expiresAt = new Date(this.now().getTime() + 600000).toISOString();
      const session = signupRecordSchema.parse({
        id,
        clinicId,
        stateHash: signupDigest(state),
        configHash: signupConfigHash(config),
        actor: {
          uid: actor.uid,
          userId: actor.user.id,
          sessionId: actor.sessionId,
          issuedAt: actor.issuedAt,
        },
        status: 'OPEN',
        failureCode: null,
        connectionId: null,
        operationId: null,
        expectedConnectionId: row?.id ?? null,
        expectedRevision: row?.revision ?? null,
        finishedRevision: null,
        requestHash: null,
        wabaId: null,
        phoneNumberId: null,
        credentials: null,
        leaseId: null,
        leaseUntil: null,
        workPending: false,
        nextAttemptAt: at,
        attempts: 0,
        createdAt: at,
        updatedAt: at,
        expiresAt,
      });
      if (old && old.status !== 'SUCCEEDED')
        tx.update(this.ref(old.id), {
          status: 'SUPERSEDED',
          workPending: false,
          credentials: null,
          leaseId: null,
          leaseUntil: null,
          updatedAt: at,
        });
      tx.create(this.ref(id), session);
      tx.create(this.state(session.stateHash), { signupId: id, clinicId });
      tx.set(this.gate(clinicId), { signupId: id });
      this.audit(tx, actor.user.id, session, 'EMBEDDED_SIGNUP_SESSION_CREATED');
      return embeddedSignupSessionSchema.parse({
        appId: config.appId,
        configId: config.configId,
        graphApiVersion: config.graphApiVersion,
        state,
        expiresAt,
      });
    });
  }
  async status(actor: FirebaseActor, clinicId: string, rawId: unknown) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success) throw invalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const session = await this.load(tx, id.data);
      if (session?.clinicId !== clinicId)
        throw connectionError(
          404,
          'EMBEDDED_SIGNUP_NOT_FOUND',
          'Signup was not found in this clinic.',
        );
      return signupResult(session);
    });
  }
  async complete(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = completeEmbeddedSignupSchema.strict().safeParse(raw);
    if (!parsed.success)
      throw connectionError(
        400,
        'INVALID_EMBEDDED_SIGNUP_INPUT',
        'Signup data is invalid.',
      );
    const input = parsed.data,
      hash = signupDigest(input.state),
      requestHash = signupDigest(
        JSON.stringify([input.code, input.wabaId, input.phoneNumberId]),
      ),
      leaseId = randomUUID();
    const claimed = await conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const { config } = this.configuration();
      const claim = (await tx.get(this.state(hash))).data();
      const id = z.uuid().safeParse(claim?.signupId);
      if (!id.success || claim?.clinicId !== clinicId) throw invalid();
      const session = await this.load(tx, id.data);
      if (
        session?.clinicId !== clinicId ||
        session.stateHash !== hash ||
        session.configHash !== signupConfigHash(config) ||
        session.actor.uid !== actor.uid ||
        session.actor.userId !== actor.user.id ||
        session.actor.sessionId !== actor.sessionId ||
        (session.requestHash !== null && session.requestHash !== requestHash) ||
        Date.parse(session.createdAt) + 86400000 <= this.now().getTime()
      )
        throw invalid();
      await this.ownsGate(tx, session);
      if (
        ['FAILED', 'SUPERSEDED', 'EXCHANGE_UNCERTAIN'].includes(session.status)
      )
        throw invalid();
      if (session.status !== 'OPEN') {
        if (session.status !== 'SUCCEEDED')
          tx.update(this.ref(session.id), {
            actor: {
              ...session.actor,
              issuedAt: Math.max(session.actor.issuedAt, actor.issuedAt),
            },
          });
        return { session, exchange: false };
      }
      if (Date.parse(session.expiresAt) <= this.now().getTime())
        throw invalid();
      const before = await this.connections.load(tx, clinicId);
      if (
        (before?.id ?? null) !== session.expectedConnectionId ||
        (before?.revision ?? null) !== session.expectedRevision
      )
        throw invalid();
      if (before?.operationId || before?.signupSessionId) throw invalid();
      if (before) await this.accounts.unlocked(tx, before.wabaId);
      const until = new Date(this.now().getTime() + 120000).toISOString();
      const updated = signupRecordSchema.parse({
        ...session,
        requestHash,
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        actor: { ...session.actor, issuedAt: actor.issuedAt },
        status: 'EXCHANGING',
        leaseId,
        leaseUntil: until,
        workPending: true,
        nextAttemptAt: until,
        updatedAt: this.now().toISOString(),
      });
      tx.set(this.ref(session.id), updated);
      return { session: updated, exchange: true };
    });
    if (claimed.exchange) {
      let token: string;
      try {
        const { config, provider } = this.configuration();
        token = await provider.exchangeEmbeddedSignupCode({
          appId: config.appId,
          appSecret: config.appSecret,
          code: input.code,
        });
        if (!z.string().min(16).max(4096).safeParse(token).success)
          throw new Error('INVALID_EXCHANGE_RESULT');
      } catch (error) {
        const known =
          error instanceof MessagingProviderError &&
          error.details.httpStatus !== undefined &&
          error.details.httpStatus >= 400 &&
          error.details.httpStatus < 500;
        await this.exchangeFailed(
          claimed.session.id,
          leaseId,
          known ? 'FAILED' : 'EXCHANGE_UNCERTAIN',
        );
        throw connectionError(
          409,
          'EMBEDDED_SIGNUP_EXCHANGE_FAILED',
          'Authorization could not be captured. Start a fresh signup.',
        );
      }
      const verify = randomBytes(32).toString('base64url');
      await conditionalTransaction(this.db, async (tx) => {
        const session = await this.load(tx, claimed.session.id);
        if (
          session?.leaseId !== leaseId ||
          !['EXCHANGING', 'EXCHANGE_UNCERTAIN'].includes(session.status)
        )
          return;
        await this.ownsGate(tx, session);
        tx.update(this.ref(session.id), {
          credentials: this.configuration().vault.seal(clinicId, session.id, {
            accessToken: token,
            verifyToken: verify,
            registrationPin: null,
          }),
          status: 'TOKEN_STORED',
          leaseId: null,
          leaseUntil: null,
          failureCode: null,
          workPending: true,
          nextAttemptAt: this.now().toISOString(),
          updatedAt: this.now().toISOString(),
        });
      });
    }
    const current = await this.status(actor, clinicId, claimed.session.id);
    if (current.status === 'SUCCEEDED')
      return this.completed(actor, clinicId, claimed.session.id);
    if (!current.retryable) throw invalid();
    throw new BackendError(
      503,
      'EMBEDDED_SIGNUP_PENDING',
      'Authorization was saved; provider setup is in progress.',
      { signupId: current.id, status: current.status, retryable: true },
    );
  }
  async run(rawId: string) {
    const id = z.uuid().parse(rawId),
      initial = await this.snapshot(id);
    if (!initial) return;
    if (terminal(initial)) {
      await this.cleanup(initial.id);
      return;
    }
    if (
      !initial.workPending ||
      Date.parse(initial.nextAttemptAt) > this.now().getTime()
    )
      return;
    if (initial.status === 'EXCHANGING') {
      await this.exchangeFailed(id, initial.leaseId, 'EXCHANGE_UNCERTAIN');
      return;
    }
    const leaseId = randomUUID();
    const claimed = await conditionalTransaction(this.db, async (tx) => {
      const session = await this.load(tx, id);
      if (
        !session ||
        !session.workPending ||
        terminal(session) ||
        Date.parse(session.nextAttemptAt) > this.now().getTime() ||
        (session.leaseUntil !== null &&
          Date.parse(session.leaseUntil) > this.now().getTime())
      )
        return null;
      let actor: FirebaseActor;
      try {
        actor = await this.authorize(tx, session);
      } catch (error) {
        if (!(error instanceof BackendError)) throw error;
        await this.finish(tx, session, 'FAILED', error.code);
        return null;
      }
      const validation =
        session.status === 'TOKEN_STORED' || session.status === 'VALIDATING';
      const phase = validation
        ? 'VALIDATING'
        : session.status === 'STAGED'
          ? 'REGISTERING'
          : session.status;
      if (!['VALIDATING', 'REGISTERING', 'SUBSCRIBING'].includes(phase))
        throw connectionInconsistent();
      const until = new Date(this.now().getTime() + 120000).toISOString();
      const next = signupRecordSchema.parse({
        ...session,
        status: phase,
        leaseId,
        leaseUntil: until,
        nextAttemptAt: until,
        updatedAt: this.now().toISOString(),
        attempts: validation ? session.attempts + 1 : session.attempts,
      });
      tx.set(this.ref(id), next);
      return { session: next, actor };
    });
    if (!claimed) return;
    const session = claimed.session;
    if (session.status === 'VALIDATING') {
      try {
        const { vault, provider, config } = this.configuration();
        if (
          session.credentials === null ||
          session.wabaId === null ||
          session.phoneNumberId === null
        )
          throw connectionInconsistent();
        const credentials = vault.open(
          session.clinicId,
          session.id,
          session.credentials,
        );
        const validated = await provider.validateConnection({
          accessToken: credentials.accessToken,
          businessAccountId: session.wabaId,
          phoneNumberId: session.phoneNumberId,
        });
        await conditionalTransaction(this.db, async (tx) => {
          const current = await this.leased(tx, id, leaseId);
          if (!current) return;
          await this.authorize(tx, current);
          const plan = await this.connections.prepareSignup(
            tx,
            current.actor.userId,
            current.clinicId,
            current.id,
            {
              id: current.expectedConnectionId,
              revision: current.expectedRevision,
            },
            {
              wabaId: session.wabaId ?? '',
              phoneNumberId: session.phoneNumberId ?? '',
              appId: config.appId,
              credentials,
              validated,
            },
          );
          plan.apply();
          tx.update(this.ref(id), {
            status: 'STAGED',
            connectionId: plan.row.id,
            credentials: null,
            leaseId: null,
            leaseUntil: null,
            attempts: 0,
            nextAttemptAt: this.now().toISOString(),
            updatedAt: this.now().toISOString(),
          });
        });
      } catch (error) {
        await this.phaseFailed(id, leaseId, error);
      }
      return;
    }
    try {
      await this.operations.forSignup(
        claimed.actor,
        session.clinicId,
        session.status === 'REGISTERING' ? 'REGISTER' : 'SUBSCRIBE',
        session.id,
      );
      await conditionalTransaction(this.db, async (tx) => {
        const current = await this.leased(tx, id, leaseId);
        if (!current) return;
        await this.authorize(tx, current);
        const row = await this.connections.load(tx, current.clinicId);
        if (
          row?.signupSessionId !== id ||
          row.id !== current.connectionId ||
          row.operationId !== null ||
          row.providerReviewRequired
        )
          throw connectionInconsistent();
        if (session.status === 'REGISTERING') {
          if (row.phoneRegistrationStatus !== 'REGISTERED')
            throw connectionInconsistent();
          tx.update(this.ref(id), {
            status: 'SUBSCRIBING',
            operationId: null,
            leaseId: null,
            leaseUntil: null,
            nextAttemptAt: this.now().toISOString(),
            updatedAt: this.now().toISOString(),
          });
        } else {
          if (
            row.subscriptionStatus !== 'SUBSCRIBED' ||
            row.phoneRegistrationStatus !== 'REGISTERED'
          )
            throw connectionInconsistent();
          await this.finish(tx, current, 'SUCCEEDED', null);
        }
      });
    } catch (error) {
      await this.phaseFailed(id, leaseId, error);
    }
  }
  private async phaseFailed(id: string, leaseId: string, error: unknown) {
    await conditionalTransaction(this.db, async (tx) => {
      const session = await this.leased(tx, id, leaseId);
      if (!session) return;
      const requestedDelay =
        error instanceof MessagingProviderError
          ? (error.details.retryAfterSeconds ?? 0)
          : 0;
      const validDelay =
        Number.isFinite(requestedDelay) &&
        requestedDelay >= 0 &&
        requestedDelay <= 86400;
      const retryable =
        validDelay &&
        ((error instanceof BackendError &&
          ['WHATSAPP_OPERATION_PENDING', 'WHATSAPP_ACCOUNT_BUSY'].includes(
            error.code,
          )) ||
          (session.status === 'VALIDATING' &&
            error instanceof MessagingProviderError &&
            error.retryable &&
            session.attempts < 5));
      const operationId =
        error instanceof BackendError
          ? z.uuid().safeParse(error.details.operationId)
          : null;
      const code = !validDelay
        ? 'EMBEDDED_SIGNUP_RETRY_WINDOW_EXCEEDED'
        : error instanceof BackendError
          ? error.code
          : error instanceof MessagingProviderError
            ? error.code
            : 'EMBEDDED_SIGNUP_PROVIDER_FAILED';
      if (retryable)
        tx.update(this.ref(id), {
          status:
            session.status === 'VALIDATING' ? 'TOKEN_STORED' : session.status,
          operationId: operationId?.success
            ? operationId.data
            : session.operationId,
          failureCode: code,
          leaseId: null,
          leaseUntil: null,
          nextAttemptAt: new Date(
            this.now().getTime() +
              Math.max(30000, Math.ceil(requestedDelay * 1000)),
          ).toISOString(),
          updatedAt: this.now().toISOString(),
        });
      else
        await this.finish(
          tx,
          {
            ...session,
            operationId: operationId?.success
              ? operationId.data
              : session.operationId,
          },
          'FAILED',
          code,
        );
    });
  }
  private async completed(actor: FirebaseActor, clinicId: string, id: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.scope(tx, actor, clinicId);
      const session = await this.load(tx, id),
        row = await this.connections.load(tx, clinicId);
      if (
        session?.status !== 'SUCCEEDED' ||
        row?.id !== session.connectionId ||
        row.revision !== session.finishedRevision
      )
        throw invalid();
      return this.connections.readWithin(tx, clinicId);
    });
  }
  private async finish(
    tx: ConditionalTransaction,
    session: SignupRecord,
    status: 'SUCCEEDED' | 'FAILED' | 'SUPERSEDED',
    code: string | null,
  ) {
    const row = await this.connections.load(tx, session.clinicId);
    await tx.get(this.accounts.registry());
    let finishedRevision: string | null = null;
    if (row?.signupSessionId === session.id && row.operationId === null) {
      finishedRevision = randomUUID();
      const after = nativeWhatsAppConnectionSchema.parse({
        ...row,
        signupSessionId: null,
        revision: finishedRevision,
        updatedAt: this.now().toISOString(),
        ...(status === 'SUCCEEDED'
          ? {}
          : {
              providerReviewRequired: true,
              connectionStatus:
                row.connectionStatus === 'DISABLED' ? 'DISABLED' : 'ERROR',
            }),
      });
      tx.set(this.connections.ref(session.clinicId), after);
      this.accounts.touch(tx);
      this.connections.audit(
        tx,
        session.actor.userId,
        session.clinicId,
        status === 'SUCCEEDED'
          ? 'WHATSAPP_EMBEDDED_SIGNUP_COMPLETED'
          : 'WHATSAPP_EMBEDDED_SIGNUP_FAILED',
        row,
        after,
        true,
      );
    }
    tx.update(this.ref(session.id), {
      operationId: session.operationId,
      status,
      failureCode: code,
      finishedRevision,
      credentials: null,
      workPending: false,
      leaseId: null,
      leaseUntil: null,
      updatedAt: this.now().toISOString(),
    });
  }
  private async cleanup(id: string) {
    await conditionalTransaction(this.db, async (tx) => {
      const session = await this.load(tx, id);
      if (
        !session ||
        !terminal(session) ||
        session.status === 'EXCHANGE_UNCERTAIN'
      )
        return;
      const row = await this.connections.load(tx, session.clinicId);
      if (row?.signupSessionId === id && row.operationId === null)
        await this.finish(
          tx,
          session,
          session.status === 'SUCCEEDED' ? 'SUCCEEDED' : 'FAILED',
          session.failureCode,
        );
    });
  }
  private async exchangeFailed(
    id: string,
    leaseId: string | null,
    status: 'FAILED' | 'EXCHANGE_UNCERTAIN',
  ) {
    await conditionalTransaction(this.db, async (tx) => {
      const session = await this.load(tx, id);
      if (
        session?.leaseId !== leaseId ||
        !['EXCHANGING', 'EXCHANGE_UNCERTAIN'].includes(session.status)
      )
        return;
      tx.update(this.ref(id), {
        status,
        failureCode: 'EMBEDDED_SIGNUP_EXCHANGE_FAILED',
        workPending: false,
        updatedAt: this.now().toISOString(),
      });
    });
  }
  private async authorize(tx: ConditionalTransaction, session: SignupRecord) {
    if (Date.parse(session.createdAt) + 86400000 <= this.now().getTime())
      throw invalid();
    const user = userRecordSchema.safeParse(
      (await tx.get(this.db.doc(`users/${session.actor.uid}`))).data(),
    );
    if (!user.success || user.data.profile.id !== session.actor.userId)
      throw invalid();
    const actor = {
      uid: session.actor.uid,
      sessionId: session.actor.sessionId,
      issuedAt: session.actor.issuedAt,
      user: user.data.profile,
    };
    await this.scope(tx, actor, session.clinicId);
    await this.ownsGate(tx, session);
    if (signupConfigHash(this.configuration().config) !== session.configHash)
      throw connectionError(
        409,
        'EMBEDDED_SIGNUP_CONFIGURATION_CHANGED',
        'Start a new signup with the current provider configuration.',
      );
    return actor;
  }
  private async scope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
  ) {
    await this.access.requirePlatformOwner(actor, tx);
    await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
  }
  private async ownsGate(tx: ConditionalTransaction, session: SignupRecord) {
    if (
      (await tx.get(this.gate(session.clinicId))).data()?.signupId !==
      session.id
    )
      throw invalid();
  }
  private async leased(
    tx: ConditionalTransaction,
    id: string,
    leaseId: string,
  ) {
    const row = await this.load(tx, id);
    return row?.leaseId === leaseId && !terminal(row) ? row : null;
  }
  private async load(tx: ConditionalTransaction, id: string) {
    const doc = await tx.get(this.ref(id));
    if (!doc.exists) return null;
    const parsed = signupRecordSchema.safeParse(doc.data());
    if (!parsed.success || parsed.data.id !== id)
      throw connectionInconsistent();
    return parsed.data;
  }
  private async snapshot(id: string) {
    return conditionalTransaction(this.db, (tx) => this.load(tx, id));
  }
  private ref(id: string) {
    return this.db.doc(`whatsappSignupSessions/${id}`);
  }
  private state(hash: string) {
    return this.db.doc(`whatsappSignupStates/${hash}`);
  }
  private gate(clinicId: string) {
    return this.db.doc(`whatsappSignupGates/${clinicId}`);
  }
  private configuration() {
    if (!this.config || !this.vault || !this.provider)
      throw connectionError(
        503,
        'EMBEDDED_SIGNUP_NOT_CONFIGURED',
        'Embedded Signup is not configured.',
      );
    return { config: this.config, vault: this.vault, provider: this.provider };
  }
  private audit(
    tx: ConditionalTransaction,
    actorUserId: string,
    session: SignupRecord,
    action: string,
  ) {
    tx.create(
      this.db.doc(`clinics/${session.clinicId}/auditLogs/${randomUUID()}`),
      {
        clinicId: session.clinicId,
        actorType: 'USER',
        actorUserId,
        action,
        entityType: 'WHATSAPP_SIGNUP',
        entityId: session.id,
        before: {},
        after: { status: session.status },
        createdAt: this.now().toISOString(),
      },
    );
  }
  async drain() {
    const rows = await this.db
      .collection('whatsappSignupSessions')
      .where('workPending', '==', true)
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    const deadline = Date.now() + 240000;
    for (const row of rows.docs) {
      if (Date.now() >= deadline) break;
      await this.run(row.id);
    }
  }
}
