import {
  whatsAppOperationRecordSchema,
  whatsAppOperationResult,
} from './operation-records.js';
import type { WhatsappOperation } from '@clinic/contracts';
import { WhatsAppAccountGate } from './account-gate.js';
import { templateCatalogueSchema } from './template-records.js';
import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  saveWhatsappConnectionSchema,
  updateWhatsappAccessTokenSchema,
  whatsappConnectionSchema,
} from '@clinic/contracts';
import {
  whatsappConnectionReadiness,
  MessagingProviderError,
  type MessagingProvider,
} from '@clinic/whatsapp';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import type { WhatsAppCredentialVault } from './credential-vault.js';
import { callbackStateSchema } from './webhook-records.js';
import {
  nativeWhatsAppConnectionSchema,
  pendingWhatsAppConnection,
  whatsAppClaimSchema,
  whatsAppLookupKey,
  connectionError,
  connectionInconsistent,
  connectionNotConfigured,
  connectionChanged,
  connectionInvalid,
  validationFailed,
  type NativeWhatsAppConnection,
} from './connection-records.js';

export class FirebaseWhatsAppConnectionService {
  private readonly accounts: WhatsAppAccountGate;
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly vault: WhatsAppCredentialVault | null,
    private readonly provider: Pick<
      MessagingProvider,
      'validateConnection'
    > | null,
    private readonly now = () => new Date(),
    private readonly appId: string | null = null,
  ) {
    this.accounts = new WhatsAppAccountGate(db);
  }
  async get(actor: FirebaseActor, clinicId: string) {
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      return this.readWithin(tx, clinicId);
    });
  }
  /** Internal DTO reader; the caller must authorize within this same transaction. */
  async readWithin(tx: ConditionalTransaction, clinicId: string) {
    const row = await this.load(tx, clinicId);
    if (row) await this.verifyClaims(tx, clinicId, row);
    const stats = await this.templates(tx, clinicId);
    let operation: WhatsappOperation | null = null;
    if (row?.operationId) {
      const job = whatsAppOperationRecordSchema.safeParse(
        (
          await tx.get(this.db.doc(`whatsappOperations/${row.operationId}`))
        ).data(),
      );
      if (
        !job.success ||
        job.data.id !== row.operationId ||
        job.data.clinicId !== clinicId ||
        job.data.connectionId !== row.id ||
        job.data.connectionRevision !== row.revision ||
        job.data.wabaId !== row.wabaId ||
        ['SUCCEEDED', 'FAILED'].includes(job.data.status)
      )
        throw connectionInconsistent();
      operation = whatsAppOperationResult(job.data);
    }
    return this.result(row, stats, operation);
  }
  async save(actor: FirebaseActor, clinicId: string, raw: unknown) {
    const parsed = saveWhatsappConnectionSchema.strict().safeParse(raw);
    if (!parsed.success) throw connectionInvalid();
    const input = parsed.data,
      newId = randomUUID();
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const vault = this.requireVault();
      const before = await this.load(tx, clinicId);
      if (before) await this.mutable(tx, before);
      await this.accounts.unlocked(
        tx,
        parsed.data.wabaId,
        ...(before ? [before.wabaId] : []),
      );
      const id = before?.id ?? newId;
      const claims = await this.claims(tx, clinicId, id, before, {
        phoneNumberId: input.phoneNumberId,
        verifyTokenHash: whatsAppLookupKey(input.verifyToken),
      });
      const stats = await this.templates(tx, clinicId, {
          providerAppId: this.appId,
          wabaId: input.wabaId,
        }),
        at = this.now().toISOString();
      const row = pendingWhatsAppConnection({
        id,
        clinicId,
        at,
        before,
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        displayPhoneNumber: input.displayPhoneNumber,
        businessAccountName: input.businessAccountName ?? null,
        sealed: vault.seal(clinicId, id, {
          accessToken: input.accessToken,
          verifyToken: input.verifyToken,
          registrationPin: null,
        }),
        verifyTokenHash: whatsAppLookupKey(input.verifyToken),
      });
      const callback = await this.currentCallback(tx, this.appId);
      row.providerAppId = this.appId;
      row.callbackVerifiedAt = callback;
      row.callbackAppId = callback === null ? null : this.appId;
      const result = this.result(row, stats);
      claims();
      this.accounts.touch(tx);
      tx.set(this.ref(clinicId), row);
      this.audit(
        tx,
        actor.user.id,
        clinicId,
        before ? 'WHATSAPP_CONNECTION_UPDATED' : 'WHATSAPP_CONNECTION_CREATED',
        before,
        row,
      );
      return result;
    });
  }
  /** Internal workflow plan. Caller must authorize and fence its signup record. */
  async prepareSignup(
    tx: ConditionalTransaction,
    actorUserId: string,
    clinicId: string,
    signupId: string,
    expected: { id: string | null; revision: string | null },
    input: {
      wabaId: string;
      phoneNumberId: string;
      appId: string;
      credentials: ReturnType<WhatsAppCredentialVault['open']>;
      validated: Awaited<ReturnType<MessagingProvider['validateConnection']>>;
    },
  ) {
    const before = await this.load(tx, clinicId);
    if (
      (before?.id ?? null) !== expected.id ||
      (before?.revision ?? null) !== expected.revision
    )
      throw connectionChanged();
    if (before) await this.mutable(tx, before);
    await this.accounts.unlocked(
      tx,
      input.wabaId,
      ...(before ? [before.wabaId] : []),
    );
    const id = before?.id ?? randomUUID(),
      at = this.now().toISOString(),
      vault = this.requireVault();
    const samePhone = before?.phoneNumberId === input.phoneNumberId;
    const registrationPin =
      samePhone && before.registrationPinCiphertext !== null
        ? this.decrypt(before).registrationPin
        : null;
    const claims = await this.claims(tx, clinicId, id, before, {
      phoneNumberId: input.phoneNumberId,
      verifyTokenHash: whatsAppLookupKey(input.credentials.verifyToken),
    });
    const platform = z
      .object({ appId: z.string(), callbackVerifiedAt: z.iso.datetime() })
      .safeParse(
        (await tx.get(this.db.doc('whatsappPlatformState/META'))).data(),
      );
    const callback =
      platform.success && platform.data.appId === input.appId
        ? platform.data.callbackVerifiedAt
        : null;
    const row = nativeWhatsAppConnectionSchema.parse({
      ...pendingWhatsAppConnection({
        id,
        clinicId,
        before,
        at,
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        displayPhoneNumber:
          input.validated.displayPhoneNumber ??
          (samePhone ? before.displayPhoneNumber : null),
        businessAccountName: input.validated.businessAccountName ?? null,
        sealed: vault.seal(clinicId, id, {
          ...input.credentials,
          registrationPin,
        }),
        verifyTokenHash: whatsAppLookupKey(input.credentials.verifyToken),
      }),
      signupSessionId: signupId,
      providerAppId: input.appId,
      callbackAppId: callback === null ? null : input.appId,
      credentialsStatus: 'VALIDATED',
      assetsStatus: 'VALIDATED',
      credentialsValidatedAt: at,
      assetsValidatedAt: at,
      callbackVerifiedAt: callback,
    });
    return {
      row,
      apply: () => {
        claims();
        tx.set(this.ref(clinicId), row);
        this.accounts.touch(tx);
        this.audit(
          tx,
          actorUserId,
          clinicId,
          'WHATSAPP_EMBEDDED_SIGNUP_STAGED',
          before,
          row,
          true,
        );
      },
    };
  }
  async rotate(actor: FirebaseActor, clinicId: string, raw: unknown = {}) {
    this.empty(raw);
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const before = await this.load(tx, clinicId),
        vault = this.requireVault();
      const stats = await this.templates(tx, clinicId);
      if (!before) return this.result(null, stats);
      await this.mutable(tx, before);
      await this.verifyClaims(tx, clinicId, before);
      if (before.tokenKeyVersion === vault.currentVersion)
        return this.result(before, stats);
      const credentials = this.decrypt(before);
      const after = nativeWhatsAppConnectionSchema.parse({
        ...before,
        ...vault.seal(clinicId, before.id, credentials),
        revision: randomUUID(),
        updatedAt: this.now().toISOString(),
      });
      const result = this.result(after, stats);
      tx.set(this.ref(clinicId), after);
      this.audit(
        tx,
        actor.user.id,
        clinicId,
        'WHATSAPP_CREDENTIALS_ROTATED',
        before,
        after,
      );
      return result;
    });
  }
  async validate(actor: FirebaseActor, clinicId: string, raw: unknown = {}) {
    this.empty(raw);
    return this.validateAndCommit(actor, clinicId, null);
  }
  async updateAccessToken(
    actor: FirebaseActor,
    clinicId: string,
    raw: unknown,
  ) {
    const parsed = updateWhatsappAccessTokenSchema.strict().safeParse(raw);
    if (!parsed.success) throw connectionInvalid();
    return this.validateAndCommit(actor, clinicId, parsed.data.accessToken);
  }
  private async validateAndCommit(
    actor: FirebaseActor,
    clinicId: string,
    replacement: string | null,
  ) {
    const before = await conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const row = await this.load(tx, clinicId);
      if (!row || row.connectionStatus === 'DISABLED')
        throw connectionNotConfigured();
      await this.mutable(tx, row);
      await this.verifyClaims(tx, clinicId, row);
      return row;
    });
    this.requireVault();
    const provider = this.provider;
    if (!provider)
      throw connectionError(
        503,
        'WHATSAPP_PROVIDER_NOT_CONFIGURED',
        'WhatsApp provider is not configured.',
      );
    let credentials: ReturnType<WhatsAppCredentialVault['open']>;
    try {
      credentials = this.decrypt(before);
    } catch {
      if (replacement === null)
        await this.recordFailure(
          actor,
          clinicId,
          before,
          'CREDENTIAL_DECRYPTION_FAILED',
        );
      throw validationFailed();
    }
    let validated: Awaited<ReturnType<MessagingProvider['validateConnection']>>;
    try {
      validated = await provider.validateConnection({
        accessToken: replacement ?? credentials.accessToken,
        businessAccountId: before.wabaId,
        phoneNumberId: before.phoneNumberId,
      });
    } catch (error) {
      if (replacement === null)
        await this.recordFailure(
          actor,
          clinicId,
          before,
          error instanceof MessagingProviderError
            ? error.code
            : 'PROVIDER_TRANSIENT_FAILURE',
        );
      throw validationFailed();
    }
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const current = await this.current(tx, clinicId, before);
      await this.mutable(tx, current);
      await this.verifyClaims(tx, clinicId, current);
      const stats = await this.templates(tx, clinicId),
        at = this.now().toISOString();
      const appChanged =
        this.appId !== null && current.providerAppId !== this.appId;
      const callback =
        (await this.currentCallback(tx, this.appId)) ??
        (this.appId === null || current.callbackAppId === this.appId
          ? current.callbackVerifiedAt
          : null);
      const after = nativeWhatsAppConnectionSchema.safeParse({
        ...current,
        ...(replacement === null
          ? {}
          : this.requireVault().seal(clinicId, current.id, {
              ...credentials,
              accessToken: replacement,
            })),
        businessAccountName:
          validated.businessAccountName ?? current.businessAccountName,
        displayPhoneNumber:
          validated.displayPhoneNumber ?? current.displayPhoneNumber,
        providerReviewRequired: false,
        providerAppId: this.appId,
        callbackAppId: callback === null ? null : this.appId,
        callbackVerifiedAt: callback,
        ...(appChanged
          ? {
              subscriptionStatus: 'NOT_CONFIGURED',
              subscriptionUpdatedAt: null,
              phoneRegistrationStatus: 'NOT_REGISTERED',
              phoneRegisteredAt: null,
            }
          : {}),
        credentialsStatus: 'VALIDATED',
        assetsStatus: 'VALIDATED',
        credentialsValidatedAt: at,
        assetsValidatedAt: at,
        connectionStatus:
          !appChanged &&
          callback !== null &&
          current.subscriptionStatus === 'SUBSCRIBED' &&
          current.phoneRegistrationStatus === 'REGISTERED'
            ? 'CONNECTED'
            : 'PENDING',
        lastErrorCode: null,
        lastErrorAt: null,
        revision: randomUUID(),
        updatedAt: at,
      });
      if (!after.success) throw validationFailed();
      const result = this.result(after.data, stats);
      tx.set(this.ref(clinicId), after.data);
      this.audit(
        tx,
        actor.user.id,
        clinicId,
        replacement === null
          ? 'WHATSAPP_CONNECTION_VALIDATED'
          : 'WHATSAPP_ACCESS_TOKEN_UPDATED',
        current,
        after.data,
      );
      return result;
    });
  }
  private async recordFailure(
    actor: FirebaseActor,
    clinicId: string,
    before: NativeWhatsAppConnection,
    code: string,
  ) {
    await conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['WHATSAPP_MANAGE']);
      const current = await this.current(tx, clinicId, before);
      await this.mutable(tx, current);
      await this.verifyClaims(tx, clinicId, current);
      const at = this.now().toISOString();
      const after = nativeWhatsAppConnectionSchema.parse({
        ...current,
        assetsStatus: 'INVALID',
        connectionStatus: 'ERROR',
        credentialsStatus:
          code === 'PROVIDER_AUTHENTICATION_FAILED' ? 'INVALID' : 'STORED',
        lastErrorCode: code,
        lastErrorAt: at,
        revision: randomUUID(),
        updatedAt: at,
      });
      tx.set(this.ref(clinicId), after);
      this.audit(
        tx,
        actor.user.id,
        clinicId,
        'WHATSAPP_VALIDATION_FAILED',
        current,
        after,
      );
    });
  }
  private async current(
    tx: ConditionalTransaction,
    clinicId: string,
    before: NativeWhatsAppConnection,
  ) {
    const row = await this.load(tx, clinicId);
    if (row?.id !== before.id || row.revision !== before.revision)
      throw connectionChanged();
    return row;
  }
  /** Internal readers require caller authorization or an owned durable operation. */
  async load(tx: ConditionalTransaction, clinicId: string) {
    const doc = await tx.get(this.ref(clinicId));
    if (!doc.exists) return null;
    const result = nativeWhatsAppConnectionSchema.safeParse(doc.data());
    if (!result.success || result.data.clinicId !== clinicId)
      throw connectionInconsistent();
    return result.data;
  }
  async verifyClaims(
    tx: ConditionalTransaction,
    clinicId: string,
    row: NativeWhatsAppConnection,
  ) {
    await this.claims(tx, clinicId, row.id, row, row);
  }
  async claims(
    tx: ConditionalTransaction,
    clinicId: string,
    id: string,
    before: NativeWhatsAppConnection | null,
    after: { phoneNumberId: string; verifyTokenHash: string | null },
  ) {
    const keys = (row: typeof after | null) =>
      row === null
        ? []
        : [
            {
              kind: 'phone' as const,
              digest: whatsAppLookupKey(row.phoneNumberId),
            },
            ...(row.verifyTokenHash === null
              ? []
              : [{ kind: 'verify' as const, digest: row.verifyTokenHash }]),
          ];
    const old = keys(before),
      next = keys(after);
    const all = new Map(
      [...old, ...next].map((item) => [`${item.kind}/${item.digest}`, item]),
    );
    for (const item of all.values()) {
      const ref = this.claimRef(item.kind, item.digest),
        doc = await tx.get(ref);
      const owned = old.some(
        (key) => key.kind === item.kind && key.digest === item.digest,
      );
      if (!doc.exists) {
        if (owned) throw connectionInconsistent();
        continue;
      }
      const parsed = whatsAppClaimSchema.safeParse(doc.data());
      if (
        !parsed.success ||
        parsed.data.kind !== item.kind ||
        parsed.data.digest !== item.digest
      )
        throw connectionInconsistent();
      if (
        parsed.data.clinicId !== clinicId ||
        parsed.data.connectionId !== id
      ) {
        if (owned) throw connectionInconsistent();
        throw connectionError(
          409,
          'WHATSAPP_CONNECTION_CONFLICT',
          'That WhatsApp identity is already connected.',
        );
      }
      if (!owned) throw connectionInconsistent();
    }
    return () => {
      for (const item of old)
        if (
          !next.some(
            (key) => key.kind === item.kind && key.digest === item.digest,
          )
        )
          tx.delete(this.claimRef(item.kind, item.digest));
      for (const item of next)
        tx.set(this.claimRef(item.kind, item.digest), {
          ...item,
          clinicId,
          connectionId: id,
        });
    };
  }
  private async templates(
    tx: ConditionalTransaction,
    clinicId: string,
    context?: { providerAppId: string | null; wabaId: string },
  ) {
    const row = context ?? (await this.load(tx, clinicId));
    const doc = await tx.get(
      this.db.doc(`clinics/${clinicId}/templateCatalogue/main`),
    );
    const catalogue = doc.exists
      ? templateCatalogueSchema.parse(doc.data())
      : null;
    const current =
      catalogue &&
      row &&
      catalogue.clinicId === clinicId &&
      catalogue.providerAppId === row.providerAppId &&
      catalogue.providerAppId === this.appId &&
      catalogue.wabaId === row.wabaId;
    return {
      templateCount: current ? catalogue.count : 0,
      approvedTemplateCount:
        current && catalogue.trusted && !catalogue.refreshJobId
          ? catalogue.approvedCount
          : 0,
      lastTemplateSyncAt: current ? catalogue.synchronizedAt : null,
    };
  }
  private result(
    row: NativeWhatsAppConnection | null,
    stats: Awaited<ReturnType<FirebaseWhatsAppConnectionService['templates']>>,
    operation: WhatsappOperation | null = null,
  ) {
    const reasons = [
      ...whatsappConnectionReadiness(row),
      ...(row &&
      this.appId !== null &&
      (row.providerAppId !== this.appId || row.callbackAppId !== this.appId)
        ? ['PROVIDER_APP_CHANGED']
        : []),
      ...(row?.signupSessionId ? ['EMBEDDED_SIGNUP_IN_PROGRESS'] : []),
      ...(row?.operationId ? ['PROVIDER_OPERATION_PENDING'] : []),
      ...(row?.providerReviewRequired ? ['PROVIDER_REVIEW_REQUIRED'] : []),
    ];
    const fields = Object.fromEntries(
      Object.keys(whatsappConnectionSchema.shape).map((key) => [key, null]),
    );
    return whatsappConnectionSchema.parse({
      ...fields,
      ...row,
      ...stats,
      configured: row !== null && row.connectionStatus !== 'DISABLED',
      ready: row !== null && reasons.length === 0,
      readinessReasons: reasons,
      operation,
      hasRecentWebhook:
        row?.lastWebhookAt !== null &&
        row?.lastWebhookAt !== undefined &&
        Date.parse(row.lastWebhookAt) >= this.now().getTime() - 86400000,
      hasSuccessfulOutbound: row?.lastSuccessfulOutboundAt != null,
    });
  }
  private async currentCallback(
    tx: ConditionalTransaction,
    appId: string | null,
  ) {
    if (appId === null) return null;
    const state = callbackStateSchema.safeParse(
      (await tx.get(this.db.doc('whatsappPlatformState/META'))).data(),
    );
    return state.success && state.data.appId === appId
      ? state.data.callbackVerifiedAt
      : null;
  }
  decrypt(row: NativeWhatsAppConnection) {
    try {
      const credentials = this.requireVault().open(row.clinicId, row.id, row);
      if (
        row.verifyTokenHash !== null &&
        whatsAppLookupKey(credentials.verifyToken) !== row.verifyTokenHash
      )
        throw connectionInconsistent();
      return credentials;
    } catch {
      throw validationFailed();
    }
  }
  private async mutable(
    tx: ConditionalTransaction,
    row: NativeWhatsAppConnection,
  ) {
    if (row.signupSessionId !== null)
      throw connectionError(
        409,
        'EMBEDDED_SIGNUP_IN_PROGRESS',
        'Embedded Signup must finish or be reconciled before changing this connection.',
      );
    if (row.operationId !== null)
      throw connectionError(
        409,
        'WHATSAPP_ACCOUNT_BUSY',
        'A WhatsApp operation is pending or requires reconciliation.',
      );
    await this.accounts.unlocked(tx, row.wabaId);
  }
  private requireVault() {
    if (!this.vault)
      throw connectionError(
        503,
        'WHATSAPP_ENCRYPTION_NOT_CONFIGURED',
        'WhatsApp credential storage is not configured.',
      );
    return this.vault;
  }
  ref(clinicId: string) {
    return this.db.doc(`clinics/${clinicId}/whatsappConnections/main`);
  }
  private claimRef(kind: 'phone' | 'verify', digest: string) {
    return this.db.doc(
      `whatsapp${kind === 'phone' ? 'Phone' : 'Verify'}Claims/${digest}`,
    );
  }
  private empty(raw: unknown) {
    if (!z.strictObject({}).safeParse(raw).success) throw connectionInvalid();
  }
  audit(
    tx: ConditionalTransaction,
    actorUserId: string,
    clinicId: string,
    action: string,
    before: NativeWhatsAppConnection | null,
    after: NativeWhatsAppConnection,
    system = false,
  ) {
    const snapshot = (row: NativeWhatsAppConnection | null) =>
      row === null
        ? {}
        : {
            id: row.id,
            provider: row.provider,
            wabaId: row.wabaId,
            phoneNumberId: row.phoneNumberId,
            connectionStatus: row.connectionStatus,
            credentialsStatus: row.credentialsStatus,
            assetsStatus: row.assetsStatus,
            subscriptionStatus: row.subscriptionStatus,
            phoneRegistrationStatus: row.phoneRegistrationStatus,
            tokenKeyVersion: row.tokenKeyVersion,
            lastErrorCode: row.lastErrorCode,
          };
    tx.update(this.db.doc(`clinics/${clinicId}`), {
      _whatsappFence: randomUUID(),
    });
    tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
      clinicId,
      actorType: system ? 'SYSTEM' : 'USER',
      actorUserId,
      action,
      entityType: 'WHATSAPP_CONNECTION',
      entityId: after.id,
      before: snapshot(before),
      after: snapshot(after),
      createdAt: this.now().toISOString(),
    });
  }
}
