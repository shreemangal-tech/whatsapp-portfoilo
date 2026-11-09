import { randomUUID } from 'node:crypto';
import {
  FieldPath,
  type Firestore,
  type Query,
} from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  createOfflinePaymentSchema,
  listOfflinePaymentsQuerySchema,
  offlinePaymentListSchema,
  offlinePaymentSchema,
  type CreateOfflinePayment,
} from '@clinic/contracts';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { userRecordSchema } from '../identity/identity-record.js';
import { BackendError } from '../errors.js';
import { clinicRecordSchema } from '../platform/clinic-record.js';
import {
  planRecordSchema,
  subscriptionRecordSchema,
} from './billing-records.js';
import {
  paymentClaimSchema,
  paymentRecordSchema,
  type PaymentRecord,
} from './payment-records.js';

const error = (status: number, code: string, message: string) =>
  new BackendError(status, code, message);
const invalid = () =>
  error(400, 'PAYMENT_INPUT_INVALID', 'Payment input is invalid.');
const notFound = () =>
  error(404, 'PAYMENT_NOT_FOUND', 'Payment was not found.');
const inconsistent = () =>
  error(503, 'PAYMENT_DATA_INVALID', 'Payment references are inconsistent.');

export class FirebasePaymentService {
  constructor(
    readonly db: Firestore,
    readonly access: FirebaseAccessService,
  ) {}

  private id(raw: string) {
    const parsed = z.uuid().safeParse(raw);
    if (!parsed.success) throw invalid();
    return parsed.data.toLowerCase();
  }
  private record(id: string, raw: unknown) {
    const row = paymentRecordSchema.safeParse(raw);
    if (!row.success || row.data.id !== id) throw inconsistent();
    return row.data;
  }
  private async serialize(tx: ConditionalTransaction, row: PaymentRecord) {
    const [clinicDoc, userDoc] = await tx.getAll(
      this.db.doc('clinics/' + row.clinicId),
      this.db.doc('users/' + row.recordedByUid),
    );
    const clinic = clinicRecordSchema.safeParse(clinicDoc?.data()),
      user = userRecordSchema.safeParse(userDoc?.data());
    if (
      !clinic.success ||
      clinic.data.id !== row.clinicId ||
      !user.success ||
      user.data.profile.id !== row.recordedByUserId
    )
      throw inconsistent();
    let subscription = null;
    if (row.subscriptionId !== null) {
      const record = subscriptionRecordSchema.safeParse(
        (
          await tx.get(this.db.doc('clinicSubscriptions/' + row.clinicId))
        ).data(),
      );
      if (
        !record.success ||
        record.data.id !== row.subscriptionId ||
        record.data.clinicId !== row.clinicId
      )
        throw inconsistent();
      const plan = planRecordSchema.safeParse(
        (await tx.get(this.db.doc('plans/' + record.data.planId))).data(),
      );
      if (!plan.success || plan.data.id !== record.data.planId)
        throw inconsistent();
      subscription = {
        id: record.data.id,
        status: record.data.status,
        startsAt: record.data.startsAt,
        endsAt: record.data.endsAt,
        plan: { id: plan.data.id, name: plan.data.name, code: plan.data.code },
      };
    }
    return offlinePaymentSchema.parse({
      ...row,
      clinic: {
        id: clinic.data.id,
        name: clinic.data.name,
        slug: clinic.data.slug,
      },
      recordedBy: { id: user.data.profile.id, name: user.data.profile.name },
      subscription,
    });
  }
  async get(actor: FirebaseActor, rawId: string) {
    const id = this.id(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const doc = await tx.get(this.db.doc('payments/' + id));
      if (!doc.exists) throw notFound();
      return this.serialize(tx, this.record(id, doc.data()));
    });
  }
  async list(actor: FirebaseActor, raw: unknown) {
    const parsed = listOfflinePaymentsQuerySchema.strict().safeParse(raw);
    if (!parsed.success) {
      if (
        parsed.error.issues.some(
          (issue) =>
            issue.message ===
            'Payment date range end must be on or after its start.',
        )
      )
        throw error(
          400,
          'PAYMENT_DATE_RANGE_INVALID',
          'Payment date range end must be on or after its start.',
        );
      throw invalid();
    }
    const input = parsed.data;
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      let query: Query = this.db.collection('payments');
      for (const key of ['clinicId', 'subscriptionId', 'method'] as const)
        if (input[key] !== undefined)
          query = query.where(
            key,
            '==',
            key === 'method' ? input[key] : this.id(input[key]),
          );
      if (input.paidFrom !== undefined)
        query = query.where(
          'paidAt',
          '>=',
          new Date(input.paidFrom).toISOString(),
        );
      if (input.paidTo !== undefined)
        query = query.where(
          'paidAt',
          '<=',
          new Date(input.paidTo).toISOString(),
        );
      query = query
        .orderBy('paidAt', 'desc')
        .orderBy('createdAt', 'desc')
        .orderBy(FieldPath.documentId(), 'desc');
      if (input.cursor) {
        const cursor = await tx.get(
          this.db.doc('payments/' + this.id(input.cursor)),
        );
        if (!cursor.exists)
          return offlinePaymentListSchema.parse({
            items: [],
            nextCursor: null,
            truncated: false,
          });
        this.record(cursor.id, cursor.data());
        query = query.startAfter(cursor);
      }
      // Platform-only immutable ledger: no tenant query can reach this collection.
      const page = await query.limit(input.limit + 1).get();
      const rows = page.docs
        .slice(0, input.limit)
        .map((doc) => this.record(doc.id, doc.data()));
      const items = await Promise.all(
        rows.map((row) => this.serialize(tx, row)),
      );
      await this.access.requirePlatformOwner(actor);
      return offlinePaymentListSchema.parse({
        items,
        nextCursor: page.size > input.limit ? (rows.at(-1)?.id ?? null) : null,
        truncated: page.size > input.limit,
      });
    });
  }
  async create(
    actor: FirebaseActor,
    rawClinicId: string,
    raw: unknown,
    requestId: string | null = null,
  ) {
    const clinicId = this.id(rawClinicId),
      parsed = createOfflinePaymentSchema.strict().safeParse(raw);
    if (!parsed.success) {
      if (
        parsed.error.issues.some(
          (issue) =>
            issue.message ===
            'Payment period end must be on or after its start.',
        )
      )
        throw error(
          400,
          'PAYMENT_PERIOD_INVALID',
          'Payment period end must be on or after its start.',
        );
      throw invalid();
    }
    const input = {
      ...parsed.data,
      idempotencyKey: this.id(parsed.data.idempotencyKey),
      subscriptionId: parsed.data.subscriptionId
        ? this.id(parsed.data.subscriptionId)
        : null,
    };
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.requirePlatformOwner(actor, tx);
      const clinicRef = this.db.doc('clinics/' + clinicId),
        claimRef = clinicRef
          .collection('paymentRequests')
          .doc(input.idempotencyKey);
      const [clinicDoc, claim] = await tx.getAll(clinicRef, claimRef);
      if (!clinicDoc?.exists || clinicDoc.data()?.purgeJobId !== undefined)
        throw error(404, 'PAYMENT_CLINIC_NOT_FOUND', 'Clinic was not found.');
      const clinic = clinicRecordSchema.safeParse(clinicDoc.data());
      if (!clinic.success || clinic.data.id !== clinicId) throw inconsistent();
      let expectedCurrency = clinic.data.currency;
      const subscriptionId = input.subscriptionId ?? null;
      if (subscriptionId !== null) {
        const subscription = subscriptionRecordSchema.safeParse(
          (await tx.get(this.db.doc('clinicSubscriptions/' + clinicId))).data(),
        );
        if (
          !subscription.success ||
          subscription.data.id !== subscriptionId ||
          subscription.data.clinicId !== clinicId
        )
          throw error(
            404,
            'PAYMENT_SUBSCRIPTION_NOT_FOUND',
            'Subscription was not found for this clinic.',
          );
        expectedCurrency = subscription.data.currency;
      }
      const currency = input.currency ?? expectedCurrency;
      if (currency !== expectedCurrency)
        throw new BackendError(
          400,
          'PAYMENT_CURRENCY_MISMATCH',
          `Payment currency must be ${expectedCurrency}.`,
          { expectedCurrency },
        );
      if (claim?.exists) {
        const pointer = paymentClaimSchema.safeParse(claim.data());
        if (!pointer.success) throw inconsistent();
        const doc = await tx.get(
          this.db.doc('payments/' + pointer.data.paymentId),
        );
        const row = this.record(doc.id, doc.data());
        if (
          row.clinicId !== clinicId ||
          row.idempotencyKey !== input.idempotencyKey
        )
          throw inconsistent();
        if (!this.matches(row, input, currency))
          throw error(
            409,
            'PAYMENT_IDEMPOTENCY_CONFLICT',
            'That payment request key was already used with different details.',
          );
        return this.serialize(tx, row);
      }
      const row = paymentRecordSchema.parse({
        id: randomUUID(),
        clinicId,
        subscriptionId,
        recordedByUid: actor.uid,
        recordedByUserId: actor.user.id,
        idempotencyKey: input.idempotencyKey,
        amountMinor: input.amountMinor,
        currency,
        method: input.method,
        paidAt: new Date(input.paidAt).toISOString(),
        periodFrom: input.periodFrom,
        periodTo: input.periodTo,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        createdAt: new Date().toISOString(),
      });
      const result = await this.serialize(tx, row);
      tx.create(this.db.doc('payments/' + row.id), row);
      tx.create(claimRef, { paymentId: row.id });
      tx.update(clinicRef, { _paymentFence: randomUUID() });
      tx.create(this.db.doc('platformAuditLogs/' + randomUUID()), {
        clinicId,
        actorUserId: actor.user.id,
        action: 'PLATFORM_PAYMENT_RECORDED',
        entityId: row.id,
        entityType: 'PAYMENT',
        before: {},
        after: result,
        requestId,
        createdAt: row.createdAt,
      });
      return result;
    });
  }
  private matches(
    row: PaymentRecord,
    input: CreateOfflinePayment,
    currency: string,
  ) {
    return (
      row.amountMinor === input.amountMinor &&
      row.currency === currency &&
      row.subscriptionId === (input.subscriptionId ?? null) &&
      row.method === input.method &&
      row.paidAt === new Date(input.paidAt).toISOString() &&
      row.periodFrom === input.periodFrom &&
      row.periodTo === input.periodTo &&
      row.reference === (input.reference ?? null) &&
      row.notes === (input.notes ?? null)
    );
  }
}
