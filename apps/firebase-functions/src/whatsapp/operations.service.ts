import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  MessagingProviderError,
  isKnownRejectedMutation,
  type MessagingProvider,
} from '@clinic/whatsapp';
import { z } from 'zod';
import { Argon2PasswordHasher } from '@clinic/security';
import {
  reconcileWhatsappOperationSchema,
  whatsappOperationReviewSchema,
} from '@clinic/contracts';
import { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import { callbackStateSchema } from './webhook-records.js';
import { BackendError } from '../errors.js';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { userRecordSchema } from '../identity/identity-record.js';
import { signupRecordSchema } from './signup-records.js';
import type { WhatsAppCredentialVault } from './credential-vault.js';
import type { FirebaseWhatsAppConnectionService } from './connection.service.js';
import { WhatsAppAccountGate } from './account-gate.js';
import {
  nativeWhatsAppConnectionSchema,
  connectionError,
  connectionInconsistent,
  connectionNotConfigured,
  connectionInvalid,
  type NativeWhatsAppConnection,
} from './connection-records.js';
import {
  whatsAppOperationRecordSchema,
  whatsAppOperationResult,
  type WhatsAppOperationRecord,
} from './operation-records.js';

type Kind = WhatsAppOperationRecord['kind'];
type Provider = Pick<
  MessagingProvider,
  | 'registerPhoneNumber'
  | 'subscribeBusinessAccount'
  | 'unsubscribeBusinessAccount'
>;
const busy = () =>
  connectionError(
    409,
    'WHATSAPP_ACCOUNT_BUSY',
    'A WhatsApp account operation must finish or be reconciled first.',
  );
export class FirebaseWhatsAppOperationsService {
  private readonly accounts: WhatsAppAccountGate;
  private readonly reconciliationLimiter: AuthRateLimiter;
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly connections: FirebaseWhatsAppConnectionService,
    private readonly vault: WhatsAppCredentialVault | null,
    private readonly provider: Provider | null,
    private readonly now = () => new Date(),
    private readonly signupConfigurationHash: string | null = null,
    private readonly hasher = new Argon2PasswordHasher(),
    private readonly appId: string | null = null,
  ) {
    this.accounts = new WhatsAppAccountGate(db);
    this.reconciliationLimiter = new AuthRateLimiter(db, () =>
      this.now().getTime(),
    );
  }

  async review(actor: FirebaseActor, clinicId: string, rawId: unknown) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success) throw connectionInvalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.reviewScope(tx, actor, clinicId);
      const job = await this.reviewJob(tx, clinicId, id.data);
      return this.reviewResult(job);
    });
  }

  /** Records an operator-verified, settled provider fact; never dispatches a request. */
  async reconcile(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    raw: unknown,
  ) {
    const parsed = reconcileWhatsappOperationSchema.safeParse(raw),
      id = z.uuid().safeParse(rawId);
    if (!parsed.success || !id.success) throw connectionInvalid();
    const input = parsed.data;
    const inspected = await conditionalTransaction(this.db, async (tx) => {
      await this.reviewScope(tx, actor, clinicId);
      await this.reviewJob(tx, clinicId, id.data);
      return this.access.currentUser(actor, tx);
    });
    await this.reconciliationLimiter.consume('whatsapp-reconcile', actor.uid);
    if (
      !inspected.passwordHash ||
      !(await this.hasher.verifySafely(inspected.passwordHash, input.password))
    )
      throw connectionError(
        401,
        'PASSWORD_CONFIRMATION_FAILED',
        'Password confirmation failed.',
      );
    await conditionalTransaction(this.db, async (tx) => {
      await this.reviewScope(tx, actor, clinicId);
      const current = await this.access.currentUser(actor, tx);
      if (
        current.passwordHash !== inspected.passwordHash ||
        current.credentialVersion !== inspected.credentialVersion
      )
        throw connectionError(
          401,
          'PASSWORD_CONFIRMATION_FAILED',
          'Password confirmation failed.',
        );
      const job = await this.reviewJob(tx, clinicId, id.data);
      if (job.reconciliation) {
        if (
          job.reconciliation.outcome !== input.outcome ||
          job.reconciliation.evidenceReference !== input.evidenceReference ||
          job.connectionRevision !== input.expectedConnectionRevision ||
          job.reconciliation.dispatchLeaseId !== input.expectedLeaseId ||
          job.reconciliation.actorUserId !== actor.user.id
        )
          throw this.reconciliationConflict();
        return;
      }
      if (
        job.status !== 'UNCERTAIN' ||
        !job.externalRequired ||
        job.leaseId !== input.expectedLeaseId ||
        job.connectionRevision !== input.expectedConnectionRevision ||
        job.leaseUntil === null ||
        Date.parse(job.leaseUntil) > this.now().getTime() ||
        job.attempts < 1
      )
        throw this.reconciliationConflict();
      const row = await this.owned(tx, job);
      const at = this.now().toISOString();
      const reconciliation = {
        outcome: input.outcome,
        evidenceReference: input.evidenceReference,
        actorUserId: actor.user.id,
        dispatchLeaseId: input.expectedLeaseId,
        resolvedAt: at,
      };
      if (input.outcome === 'NOT_APPLIED') {
        this.fail(tx, job, row, 'WHATSAPP_PROVIDER_CONFIRMED_NOT_APPLIED');
        tx.update(this.connections.ref(clinicId), {
          providerReviewRequired: true,
          connectionStatus: 'ERROR',
        });
      } else {
        tx.update(this.ref(job.id), {
          status: 'CONFIRMED',
          failureCode: null,
          leaseId: null,
          leaseUntil: null,
          nextAttemptAt: at,
          updatedAt: at,
        });
      }
      tx.update(this.ref(job.id), { reconciliation });
      tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
        action: 'WHATSAPP_OPERATION_RECONCILED',
        actorType: 'USER',
        entityType: 'WHATSAPP_OPERATION',
        entityId: job.id,
        clinicId,
        operationId: job.id,
        kind: job.kind,
        expectedConnectionRevision: job.connectionRevision,
        expectedLeaseId: input.expectedLeaseId,
        requestsSettled: true,
        ...reconciliation,
        createdAt: at,
      });
    });
    // A crash here is recovered from CONFIRMED without a provider call.
    await this.finalize(id.data);
    return this.review(actor, clinicId, id.data);
  }
  private async reviewScope(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    clinicId: string,
  ) {
    await this.access.requirePlatformOwner(actor, tx);
    await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
  }
  private async reviewJob(
    tx: ConditionalTransaction,
    clinicId: string,
    id: string,
  ) {
    const job = await this.load(tx, id);
    if (job?.clinicId !== clinicId)
      throw connectionError(
        404,
        'WHATSAPP_OPERATION_NOT_FOUND',
        'WhatsApp operation was not found.',
      );
    return job;
  }
  private reviewResult(job: WhatsAppOperationRecord) {
    return whatsappOperationReviewSchema.parse({
      operation: whatsAppOperationResult(job),
      connectionRevision: job.connectionRevision,
      leaseId: job.leaseId,
      leaseUntil: job.leaseUntil,
      reconciliation: job.reconciliation,
    });
  }
  private reconciliationConflict() {
    return connectionError(
      409,
      'WHATSAPP_RECONCILIATION_CONFLICT',
      'Review the current operation and settled provider outcome before reconciling.',
    );
  }

  async subscribe(actor: FirebaseActor, clinicId: string, raw: unknown = {}) {
    return this.request(actor, clinicId, 'SUBSCRIBE', raw);
  }
  async disconnect(actor: FirebaseActor, clinicId: string, raw: unknown = {}) {
    return this.request(actor, clinicId, 'DISCONNECT', raw);
  }
  /** Internal signup dependency, not a public registration shortcut. */
  async register(actor: FirebaseActor, clinicId: string) {
    return this.request(actor, clinicId, 'REGISTER', {});
  }
  /** Parent workflow owns this server-only binding; public routes cannot supply it. */
  async forSignup(
    actor: FirebaseActor,
    clinicId: string,
    kind: 'REGISTER' | 'SUBSCRIBE',
    signupId: string,
  ) {
    return this.request(actor, clinicId, kind, {}, z.uuid().parse(signupId));
  }
  async status(actor: FirebaseActor, clinicId: string, rawId: unknown) {
    const id = z.uuid().safeParse(rawId);
    if (!id.success) throw connectionInvalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const job = await this.load(tx, id.data);
      if (job?.clinicId !== clinicId)
        throw connectionError(
          404,
          'WHATSAPP_OPERATION_NOT_FOUND',
          'WhatsApp operation was not found.',
        );
      return whatsAppOperationResult(job);
    });
  }
  private async request(
    actor: FirebaseActor,
    clinicId: string,
    kind: Kind,
    raw: unknown,
    signupId: string | null = null,
  ) {
    if (!z.strictObject({}).safeParse(raw).success) throw connectionInvalid();
    const id = randomUUID(),
      pin = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const operationId = await conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const before = await this.connections.load(tx, clinicId);
      if (!before || before.connectionStatus === 'DISABLED') {
        if (kind === 'DISCONNECT') return null;
        throw connectionNotConfigured();
      }
      await this.connections.verifyClaims(tx, clinicId, before);
      if (before.signupSessionId !== signupId) throw busy();
      if (signupId !== null)
        await this.signupAuthority(
          tx,
          signupId,
          kind,
          actor,
          clinicId,
          before.id,
        );
      if (before.operationId !== null) {
        const existing = await this.load(tx, before.operationId);
        if (
          existing?.clinicId !== clinicId ||
          existing.connectionId !== before.id ||
          existing.connectionRevision !== before.revision ||
          existing.wabaId !== before.wabaId ||
          ['SUCCEEDED', 'FAILED'].includes(existing.status)
        )
          throw connectionInconsistent();
        if (existing.kind !== kind) throw busy();
        return existing.id;
      }
      await this.accounts.unlocked(tx, before.wabaId);
      if (before.providerReviewRequired && kind !== 'DISCONNECT')
        throw connectionError(
          409,
          'WHATSAPP_PROVIDER_REVIEW_REQUIRED',
          'Validate the current connection before continuing provider setup.',
        );
      if (
        kind === 'REGISTER' &&
        before.phoneRegistrationStatus === 'REGISTERED'
      )
        return null;
      if (kind === 'SUBSCRIBE' && before.subscriptionStatus === 'SUBSCRIBED')
        return null;
      if (
        kind !== 'DISCONNECT' &&
        (before.credentialsStatus !== 'VALIDATED' ||
          before.assetsStatus !== 'VALIDATED' ||
          (kind === 'SUBSCRIBE' &&
            before.phoneRegistrationStatus !== 'REGISTERED'))
      )
        throw connectionError(
          409,
          'WHATSAPP_CONNECTION_NOT_VALIDATED',
          'Validate the credentials and register the phone before subscribing.',
        );
      const vault = this.storage();
      const members = await this.accounts.members(tx, before.wabaId);
      if (
        !members.some(
          (row) => row.clinicId === clinicId && row.id === before.id,
        )
      )
        throw connectionInconsistent();
      const at = this.now().toISOString(),
        revision = randomUUID();
      const externalRequired =
        kind !== 'DISCONNECT' ||
        !members.some((row) => row.clinicId !== clinicId);
      if (
        externalRequired &&
        this.appId !== null &&
        before.providerAppId !== this.appId
      )
        throw connectionError(
          409,
          'WHATSAPP_PROVIDER_APP_CHANGED',
          'Validate the connection for the current provider app before continuing.',
        );
      if (externalRequired) this.configuration();
      const credentials =
        kind === 'REGISTER' ? this.connections.decrypt(before) : null;
      if (
        credentials?.registrationPin != null &&
        !/^\d{6}$/.test(credentials.registrationPin)
      )
        throw connectionInconsistent();
      const after = nativeWhatsAppConnectionSchema.parse({
        ...before,
        operationId: id,
        revision,
        updatedAt: at,
        ...(credentials === null
          ? {}
          : {
              ...vault.seal(clinicId, before.id, {
                ...credentials,
                registrationPin: credentials.registrationPin ?? pin,
              }),
              phoneRegistrationStatus: 'PENDING',
            }),
      });
      const job = whatsAppOperationRecordSchema.parse({
        id,
        clinicId,
        connectionId: before.id,
        connectionRevision: revision,
        signupId,
        configuredAppId: this.appId,
        wabaId: before.wabaId,
        actor: {
          uid: actor.uid,
          userId: actor.user.id,
          sessionId: actor.sessionId,
          issuedAt: actor.issuedAt,
        },
        kind,
        status: 'PENDING',
        attempts: 0,
        failureCode: null,
        leaseId: null,
        leaseUntil: null,
        externalRequired,
        nextAttemptAt: at,
        createdAt: at,
        updatedAt: at,
      });
      tx.create(this.ref(id), job);
      tx.set(this.connections.ref(clinicId), after);
      this.accounts.hold(tx, before.wabaId, id);
      this.accounts.touch(tx);
      this.connections.audit(
        tx,
        actor.user.id,
        clinicId,
        `WHATSAPP_${kind}_REQUESTED`,
        before,
        after,
      );
      return id;
    });
    if (operationId === null) return this.connections.get(actor, clinicId);
    await this.run(operationId);
    const job = await this.status(actor, clinicId, operationId);
    if (job.status === 'SUCCEEDED')
      return this.connections.get(actor, clinicId);
    if (job.status === 'UNCERTAIN')
      throw new BackendError(
        409,
        'WHATSAPP_OPERATION_UNCERTAIN',
        'The provider outcome needs reconciliation before another account change.',
        { operationId, retryable: false },
      );
    throw new BackendError(
      job.status === 'FAILED' ? 409 : 503,
      job.status === 'FAILED'
        ? `WHATSAPP_${job.kind === 'REGISTER' ? 'PHONE_REGISTRATION' : job.kind === 'SUBSCRIBE' ? 'SUBSCRIPTION' : 'DISCONNECT'}_FAILED`
        : 'WHATSAPP_OPERATION_PENDING',
      job.status === 'FAILED'
        ? 'The WhatsApp provider operation could not be completed.'
        : 'The WhatsApp operation was saved and is still pending.',
      { operationId, retryable: job.retryable },
    );
  }
  async run(rawId: string) {
    const id = z.uuid().parse(rawId);
    try {
      await this.execute(id);
    } catch (error) {
      if (
        !(error instanceof BackendError) ||
        error.code !== 'WHATSAPP_CONNECTION_INCONSISTENT'
      )
        throw error;
      await conditionalTransaction(this.db, async (tx) => {
        const job = await this.load(tx, id);
        if (!job || ['SUCCEEDED', 'FAILED'].includes(job.status)) return;
        const account = await this.accounts.read(tx, job.wabaId);
        if (account.operationId !== id) throw connectionInconsistent();
        tx.update(this.ref(id), {
          status: 'UNCERTAIN',
          failureCode: 'WHATSAPP_CONNECTION_INCONSISTENT',
          updatedAt: this.now().toISOString(),
        });
      });
    }
  }
  private async execute(rawId: string) {
    const id = z.uuid().parse(rawId);
    const initial = whatsAppOperationRecordSchema.safeParse(
      (await this.ref(id).get()).data(),
    );
    if (!initial.success || initial.data.id !== id) return;
    if (initial.data.status === 'CONFIRMED') {
      await this.finalize(id);
      return;
    }
    if (initial.data.status === 'DISPATCHING') {
      if (
        initial.data.leaseUntil !== null &&
        Date.parse(initial.data.leaseUntil) <= this.now().getTime()
      )
        await this.uncertain(
          id,
          initial.data.leaseId,
          'WHATSAPP_DISPATCH_OUTCOME_UNKNOWN',
        );
      return;
    }
    if (
      initial.data.status !== 'PENDING' ||
      Date.parse(initial.data.nextAttemptAt) > this.now().getTime()
    )
      return;
    const leaseId = randomUUID();
    const claimed = await conditionalTransaction(this.db, async (tx) => {
      const job = await this.load(tx, id);
      if (
        job?.status !== 'PENDING' ||
        Date.parse(job.nextAttemptAt) > this.now().getTime()
      )
        return null;
      const row = await this.owned(tx, job);
      const members = await this.accounts.members(tx, job.wabaId);
      const expectedExternal =
        job.kind !== 'DISCONNECT' ||
        !members.some((member) => member.clinicId !== job.clinicId);
      if (
        job.externalRequired !== expectedExternal ||
        !members.some(
          (member) => member.clinicId === job.clinicId && member.id === row.id,
        )
      )
        throw connectionInconsistent();
      try {
        await this.authorize(tx, job);
      } catch (error) {
        if (!(error instanceof BackendError)) throw error;
        this.fail(tx, job, row, 'WHATSAPP_OPERATION_AUTHORIZATION_CHANGED');
        return null;
      }
      let credentials: ReturnType<
        FirebaseWhatsAppConnectionService['decrypt']
      > | null = null;
      try {
        if (job.externalRequired) this.configuration();
        else this.storage();
        if (job.externalRequired) credentials = this.connections.decrypt(row);
        if (
          job.kind === 'REGISTER' &&
          (credentials?.registrationPin === null ||
            credentials === null ||
            !/^\d{6}$/.test(credentials.registrationPin))
        )
          throw connectionInconsistent();
      } catch (error) {
        this.fail(
          tx,
          job,
          row,
          error instanceof BackendError
            ? error.code
            : 'WHATSAPP_CREDENTIAL_UNAVAILABLE',
        );
        return null;
      }
      const at = this.now().toISOString(),
        until = new Date(this.now().getTime() + 120000).toISOString();
      const next = whatsAppOperationRecordSchema.parse({
        ...job,
        status: job.externalRequired ? 'DISPATCHING' : 'CONFIRMED',
        attempts: job.attempts + 1,
        leaseId: job.externalRequired ? leaseId : null,
        leaseUntil: job.externalRequired ? until : null,
        nextAttemptAt: job.externalRequired ? until : at,
        updatedAt: at,
      });
      tx.set(this.ref(id), next);
      this.accounts.touch(tx);
      return { job: next, credentials, phoneNumberId: row.phoneNumberId };
    });
    if (!claimed) return;
    if (!claimed.job.externalRequired) {
      await this.finalize(id);
      return;
    }
    const credentials = claimed.credentials;
    if (credentials === null) throw connectionInconsistent();
    let failure: unknown = null;
    try {
      const provider = this.configuration().provider;
      if (claimed.job.kind === 'REGISTER')
        await provider.registerPhoneNumber({
          accessToken: credentials.accessToken,
          phoneNumberId: claimed.phoneNumberId,
          pin: credentials.registrationPin ?? '',
        });
      else if (claimed.job.kind === 'SUBSCRIBE')
        await provider.subscribeBusinessAccount({
          accessToken: credentials.accessToken,
          businessAccountId: claimed.job.wabaId,
        });
      else
        await provider.unsubscribeBusinessAccount({
          accessToken: credentials.accessToken,
          businessAccountId: claimed.job.wabaId,
        });
    } catch (error) {
      failure = error;
    }
    const known = isKnownRejectedMutation(failure);
    if (failure !== null && !known) {
      await this.uncertain(id, leaseId, 'WHATSAPP_PROVIDER_OUTCOME_UNKNOWN');
      return;
    }
    await conditionalTransaction(this.db, async (tx) => {
      const job = await this.load(tx, id);
      if (
        job?.leaseId !== leaseId ||
        !['DISPATCHING', 'UNCERTAIN'].includes(job.status)
      )
        return;
      const row = await this.owned(tx, job);
      const at = this.now().toISOString();
      if (failure instanceof MessagingProviderError) {
        const retryAfter = failure.details.retryAfterSeconds ?? 0;
        if (
          !Number.isFinite(retryAfter) ||
          retryAfter < 0 ||
          retryAfter > 86400
        ) {
          this.fail(tx, job, row, 'WHATSAPP_RETRY_WINDOW_EXCEEDED');
          return;
        }
        if (failure.retryable && job.attempts < 5)
          tx.update(this.ref(id), {
            status: 'PENDING',
            failureCode: failure.code,
            leaseId: null,
            leaseUntil: null,
            nextAttemptAt: new Date(
              this.now().getTime() +
                Math.max(
                  Math.min(600000, 30000 * 2 ** (job.attempts - 1)),
                  Math.ceil(retryAfter * 1000),
                ),
            ).toISOString(),
            updatedAt: at,
          });
        else this.fail(tx, job, row, failure.code);
      } else
        tx.update(this.ref(id), {
          status: 'CONFIRMED',
          failureCode: null,
          leaseId: null,
          leaseUntil: null,
          nextAttemptAt: at,
          updatedAt: at,
        });
    });
    await this.finalize(id);
  }
  private async finalize(id: string) {
    await conditionalTransaction(this.db, async (tx) => {
      const job = await this.load(tx, id);
      if (job?.status !== 'CONFIRMED') return;
      const row = await this.owned(tx, job);
      let authorized = true;
      try {
        await this.authorize(tx, job);
      } catch (error) {
        if (!(error instanceof BackendError)) throw error;
        authorized = false;
      }
      if (!authorized && !job.externalRequired) {
        this.fail(tx, job, row, 'WHATSAPP_OPERATION_AUTHORIZATION_CHANGED');
        return;
      }
      const reviewRequired = !authorized || job.reconciliation !== null;
      const at = this.now().toISOString(),
        code =
          job.reconciliation !== null
            ? 'WHATSAPP_PROVIDER_RECONCILED_REVIEW_REQUIRED'
            : authorized
              ? null
              : 'WHATSAPP_OPERATION_AUTHORIZATION_CHANGED';
      const platform = await tx.get(this.db.doc('whatsappPlatformState/META'));
      const state = callbackStateSchema.safeParse(platform.data());
      const callback =
        this.appId !== null && state.success && state.data.appId === this.appId
          ? state.data.callbackVerifiedAt
          : this.appId === null || row.callbackAppId === this.appId
            ? row.callbackVerifiedAt
            : null;
      const after = nativeWhatsAppConnectionSchema.parse({
        ...row,
        operationId: null,
        providerReviewRequired: reviewRequired,
        revision: randomUUID(),
        updatedAt: at,
        lastErrorCode: code,
        lastErrorAt: code === null ? null : at,
        ...(job.kind === 'REGISTER'
          ? { phoneRegistrationStatus: 'REGISTERED', phoneRegisteredAt: at }
          : {}),
        ...(job.kind === 'SUBSCRIBE'
          ? {
              subscriptionStatus: 'SUBSCRIBED',
              subscriptionUpdatedAt: at,
              callbackVerifiedAt: callback,
              callbackAppId:
                callback === null ? null : (this.appId ?? row.callbackAppId),
            }
          : {}),
        ...(job.kind === 'DISCONNECT'
          ? {
              ...this.storage().seal(job.clinicId, row.id, {
                accessToken: randomBytes(32).toString('base64url'),
                verifyToken: randomBytes(32).toString('base64url'),
                registrationPin: null,
              }),
              verifyTokenHash: null,
              connectionStatus: 'DISABLED',
              credentialsStatus: 'REVOKED',
              subscriptionStatus: 'NOT_CONFIGURED',
              subscriptionUpdatedAt: at,
              phoneRegistrationStatus: 'NOT_REGISTERED',
              phoneRegisteredAt: null,
              disconnectedAt: at,
            }
          : {}),
      });
      if (job.kind !== 'DISCONNECT')
        after.connectionStatus = !reviewRequired
          ? after.credentialsStatus === 'VALIDATED' &&
            after.assetsStatus === 'VALIDATED' &&
            after.phoneRegistrationStatus === 'REGISTERED' &&
            after.subscriptionStatus === 'SUBSCRIBED' &&
            after.callbackVerifiedAt !== null
            ? 'CONNECTED'
            : 'PENDING'
          : 'ERROR';
      const claims = await this.connections.claims(
        tx,
        job.clinicId,
        row.id,
        row,
        after,
      );
      claims();
      tx.set(this.connections.ref(job.clinicId), after);
      tx.update(this.ref(id), {
        status: 'SUCCEEDED',
        failureCode: code,
        leaseId: null,
        leaseUntil: null,
        updatedAt: at,
      });
      this.accounts.hold(tx, job.wabaId, null);
      this.accounts.touch(tx);
      this.connections.audit(
        tx,
        job.actor.userId,
        job.clinicId,
        `WHATSAPP_${job.kind}_CONFIRMED`,
        row,
        after,
        true,
      );
    });
  }
  private async uncertain(id: string, leaseId: string | null, code: string) {
    await conditionalTransaction(this.db, async (tx) => {
      const job = await this.load(tx, id);
      if (job?.status !== 'DISPATCHING' || job.leaseId !== leaseId) return;
      await this.owned(tx, job);
      tx.update(this.ref(id), {
        status: 'UNCERTAIN',
        failureCode: code,
        updatedAt: this.now().toISOString(),
      });
    });
  }
  private fail(
    tx: ConditionalTransaction,
    job: WhatsAppOperationRecord,
    row: NativeWhatsAppConnection,
    code: string,
  ) {
    const at = this.now().toISOString();
    const after = nativeWhatsAppConnectionSchema.parse({
      ...row,
      operationId: null,
      revision: randomUUID(),
      updatedAt: at,
      lastErrorCode: code,
      lastErrorAt: at,
      ...(job.kind === 'SUBSCRIBE'
        ? { subscriptionStatus: 'ERROR', connectionStatus: 'ERROR' }
        : {}),
      ...(job.kind === 'REGISTER'
        ? { phoneRegistrationStatus: 'ERROR', connectionStatus: 'ERROR' }
        : {}),
    });
    tx.set(this.connections.ref(job.clinicId), after);
    tx.update(this.ref(job.id), {
      status: 'FAILED',
      failureCode: code,
      leaseId: null,
      leaseUntil: null,
      updatedAt: at,
    });
    this.accounts.hold(tx, job.wabaId, null);
    this.accounts.touch(tx);
    this.connections.audit(
      tx,
      job.actor.userId,
      job.clinicId,
      `WHATSAPP_${job.kind}_FAILED`,
      row,
      after,
      true,
    );
  }
  private async owned(
    tx: ConditionalTransaction,
    job: WhatsAppOperationRecord,
  ) {
    const row = await this.connections.load(tx, job.clinicId),
      account = await this.accounts.read(tx, job.wabaId);
    await tx.get(this.accounts.registry());
    if (
      row?.id !== job.connectionId ||
      row.revision !== job.connectionRevision ||
      row.operationId !== job.id ||
      row.signupSessionId !== job.signupId ||
      row.wabaId !== job.wabaId ||
      account.operationId !== job.id
    )
      throw connectionInconsistent();
    await this.connections.verifyClaims(tx, job.clinicId, row);
    return row;
  }
  private async authorize(
    tx: ConditionalTransaction,
    job: WhatsAppOperationRecord,
  ) {
    if (job.configuredAppId !== this.appId)
      throw connectionError(
        403,
        'WHATSAPP_PROVIDER_APP_CHANGED',
        'The provider app changed after this operation was approved.',
      );
    const user = userRecordSchema.safeParse(
      (await tx.get(this.db.doc(`users/${job.actor.uid}`))).data(),
    );
    if (!user.success || user.data.profile.id !== job.actor.userId)
      throw connectionError(
        403,
        'WHATSAPP_OPERATION_AUTHORIZATION_CHANGED',
        'The requested operation is no longer authorized.',
      );
    await this.access.clinic(
      tx,
      {
        uid: job.actor.uid,
        sessionId: job.actor.sessionId,
        issuedAt: job.actor.issuedAt,
        user: user.data.profile,
      },
      job.clinicId,
      ['WHATSAPP_MANAGE'],
    );
    if (job.signupId !== null)
      await this.signupAuthority(
        tx,
        job.signupId,
        job.kind,
        {
          uid: job.actor.uid,
          sessionId: job.actor.sessionId,
          issuedAt: job.actor.issuedAt,
          user: user.data.profile,
        },
        job.clinicId,
        job.connectionId,
      );
  }
  private async signupAuthority(
    tx: ConditionalTransaction,
    id: string,
    kind: Kind,
    actor: FirebaseActor,
    clinicId: string,
    connectionId: string,
  ) {
    const session = signupRecordSchema.safeParse(
      (await tx.get(this.db.doc(`whatsappSignupSessions/${id}`))).data(),
    );
    await this.access.requirePlatformOwner(actor, tx);
    if (
      !session.success ||
      session.data.id !== id ||
      session.data.clinicId !== clinicId ||
      session.data.connectionId !== connectionId ||
      session.data.configHash !== this.signupConfigurationHash ||
      session.data.actor.uid !== actor.uid ||
      session.data.actor.userId !== actor.user.id ||
      session.data.actor.sessionId !== actor.sessionId ||
      session.data.status !==
        (kind === 'REGISTER' ? 'REGISTERING' : 'SUBSCRIBING') ||
      !session.data.workPending
    )
      throw connectionError(
        403,
        'EMBEDDED_SIGNUP_AUTHORIZATION_CHANGED',
        'The signup no longer authorizes this provider step.',
      );
  }
  private async load(tx: ConditionalTransaction, id: string) {
    const doc = await tx.get(this.ref(id));
    if (!doc.exists) return null;
    const parsed = whatsAppOperationRecordSchema.safeParse(doc.data());
    if (!parsed.success || parsed.data.id !== id)
      throw connectionInconsistent();
    return parsed.data;
  }
  private configuration() {
    if (!this.vault || !this.provider)
      throw connectionError(
        503,
        'WHATSAPP_PROVIDER_NOT_CONFIGURED',
        'WhatsApp provider operation services are not configured.',
      );
    return { vault: this.vault, provider: this.provider };
  }
  private storage() {
    if (!this.vault)
      throw connectionError(
        503,
        'WHATSAPP_ENCRYPTION_NOT_CONFIGURED',
        'WhatsApp credential storage is not configured.',
      );
    return this.vault;
  }
  private ref(id: string) {
    return this.db.doc(`whatsappOperations/${id}`);
  }
  async drain() {
    const jobs = await this.db
      .collection('whatsappOperations')
      .where('status', 'in', ['PENDING', 'DISPATCHING', 'CONFIRMED'])
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(25)
      .get();
    const deadline = Date.now() + 240000;
    for (const job of jobs.docs) {
      if (Date.now() >= deadline) break;
      await this.run(job.id);
    }
  }
}
