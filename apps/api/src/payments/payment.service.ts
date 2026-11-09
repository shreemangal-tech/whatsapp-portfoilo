import { Injectable } from '@nestjs/common';

import {
  createOfflinePaymentSchema,
  listOfflinePaymentsQuerySchema,
  offlinePaymentListSchema,
  offlinePaymentSchema,
  type CreateOfflinePayment,
  type ListOfflinePaymentsQuery,
  type OfflinePayment,
  type OfflinePaymentList,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { currentRequestId } from '../common/request-context.js';
import { DatabaseService } from '../database/database.service.js';
import { EntitlementService } from '../entitlements/entitlement.service.js';
import { PlatformAuditService } from '../plans/platform-audit.service.js';
import {
  paymentClinicNotFound,
  paymentCurrencyMismatch,
  paymentDateRangeInvalid,
  paymentInputInvalid,
  paymentIdempotencyConflict,
  paymentNotFound,
  paymentPeriodInvalid,
  paymentSubscriptionNotFound,
} from './payment.errors.js';

const paymentInclude = {
  clinic: {
    select: {
      id: true,
      name: true,
      slug: true,
    },
  },
  recordedBy: {
    select: {
      id: true,
      name: true,
    },
  },
  subscription: {
    select: {
      endsAt: true,
      id: true,
      plan: {
        select: {
          code: true,
          id: true,
          name: true,
        },
      },
      startsAt: true,
      status: true,
    },
  },
} as const satisfies Prisma.PaymentInclude;

type PaymentRecord = Prisma.PaymentGetPayload<{
  include: typeof paymentInclude;
}>;

@Injectable()
export class PaymentService {
  constructor(
    private readonly database: DatabaseService,
    private readonly entitlements: EntitlementService,
    private readonly audit: PlatformAuditService,
  ) {}

  async list(rawQuery: unknown): Promise<OfflinePaymentList> {
    const query = this.parseListQuery(rawQuery);
    if (
      query.paidFrom !== undefined &&
      query.paidTo !== undefined &&
      Date.parse(query.paidTo) < Date.parse(query.paidFrom)
    ) {
      throw paymentDateRangeInvalid();
    }

    const paidAt =
      query.paidFrom === undefined && query.paidTo === undefined
        ? undefined
        : {
            ...(query.paidFrom === undefined
              ? {}
              : { gte: new Date(query.paidFrom) }),
            ...(query.paidTo === undefined
              ? {}
              : { lte: new Date(query.paidTo) }),
          };

    const payments = await this.database.client.payment.findMany({
      ...(query.cursor === undefined
        ? {}
        : { cursor: { id: query.cursor }, skip: 1 }),
      include: paymentInclude,
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      where: {
        ...(query.clinicId === undefined ? {} : { clinicId: query.clinicId }),
        ...(query.method === undefined ? {} : { method: query.method }),
        ...(paidAt === undefined ? {} : { paidAt }),
        ...(query.subscriptionId === undefined
          ? {}
          : { subscriptionId: query.subscriptionId }),
      },
    });

    return offlinePaymentListSchema.parse({
      items: payments
        .slice(0, query.limit)
        .map((payment) => this.serialize(payment)),
      nextCursor:
        payments.length > query.limit
          ? (payments.at(query.limit - 1)?.id ?? null)
          : null,
      truncated: payments.length > query.limit,
    });
  }

  async get(paymentId: string): Promise<OfflinePayment> {
    const payment = await this.database.client.payment.findUnique({
      include: paymentInclude,
      where: { id: paymentId },
    });
    if (payment === null) throw paymentNotFound();
    return this.serialize(payment);
  }

  async create(
    clinicId: string,
    actorUserId: string,
    rawInput: unknown,
  ): Promise<OfflinePayment> {
    const input = this.parseCreateInput(rawInput);
    if (input.periodTo < input.periodFrom) throw paymentPeriodInvalid();

    return this.database.client.$transaction(async (transaction) => {
      // Subscription updates also take this clinic lock. Sharing the lock keeps
      // payment currency validation and subscription edits race-safe.
      await this.entitlements.lockClinic(transaction, clinicId);

      const clinic = await transaction.clinic.findUnique({
        select: { currency: true, id: true },
        where: { id: clinicId },
      });
      if (clinic === null) throw paymentClinicNotFound();

      let subscription: { currency: string; id: string } | null = null;
      if (input.subscriptionId !== undefined && input.subscriptionId !== null) {
        subscription = await transaction.clinicSubscription.findFirst({
          select: { currency: true, id: true },
          where: { clinicId, id: input.subscriptionId },
        });
        if (subscription === null) throw paymentSubscriptionNotFound();
      }

      const expectedCurrency = subscription?.currency ?? clinic.currency;
      const currency = input.currency ?? expectedCurrency;
      if (currency !== expectedCurrency) {
        throw paymentCurrencyMismatch(expectedCurrency);
      }

      const existing = await transaction.payment.findUnique({
        include: paymentInclude,
        where: {
          clinicId_idempotencyKey: {
            clinicId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (existing !== null) {
        if (
          !this.matchesInput(
            existing,
            input,
            currency,
            subscription?.id ?? null,
          )
        ) {
          throw paymentIdempotencyConflict();
        }
        return this.serialize(existing);
      }

      const payment = await transaction.payment.create({
        data: {
          amountMinor: input.amountMinor,
          clinicId,
          currency,
          idempotencyKey: input.idempotencyKey,
          method: input.method,
          notes: input.notes ?? null,
          paidAt: new Date(input.paidAt),
          periodFrom: this.dateOnly(input.periodFrom),
          periodTo: this.dateOnly(input.periodTo),
          recordedByUserId: actorUserId,
          reference: input.reference ?? null,
          subscriptionId: subscription?.id ?? null,
        },
        include: paymentInclude,
      });

      const result = this.serialize(payment);
      await this.audit.record(transaction, {
        action: 'PLATFORM_PAYMENT_RECORDED',
        actorUserId,
        after: result,
        before: {},
        entityId: payment.id,
        entityType: 'PAYMENT',
        requestId: currentRequestId(),
      });
      return result;
    });
  }

  private parseCreateInput(rawInput: unknown): CreateOfflinePayment {
    const result = createOfflinePaymentSchema.safeParse(rawInput);
    if (!result.success) {
      if (
        result.error.issues.some(
          (issue) =>
            issue.path[0] === 'periodTo' &&
            issue.message ===
              'Payment period end must be on or after its start.',
        )
      ) {
        throw paymentPeriodInvalid();
      }
      throw paymentInputInvalid();
    }
    return result.data;
  }

  private parseListQuery(rawQuery: unknown): ListOfflinePaymentsQuery {
    const result = listOfflinePaymentsQuerySchema.safeParse(rawQuery);
    if (!result.success) {
      if (
        result.error.issues.some(
          (issue) =>
            issue.path[0] === 'paidTo' &&
            issue.message ===
              'Payment date range end must be on or after its start.',
        )
      ) {
        throw paymentDateRangeInvalid();
      }
      throw paymentInputInvalid();
    }
    return result.data;
  }

  private dateOnly(value: string): Date {
    return new Date(`${value}T00:00:00.000Z`);
  }

  private serialize(payment: PaymentRecord): OfflinePayment {
    return offlinePaymentSchema.parse({
      amountMinor: payment.amountMinor,
      clinic: payment.clinic,
      createdAt: payment.createdAt.toISOString(),
      currency: payment.currency,
      id: payment.id,
      method: payment.method,
      notes: payment.notes,
      paidAt: payment.paidAt.toISOString(),
      periodFrom: payment.periodFrom.toISOString().slice(0, 10),
      periodTo: payment.periodTo.toISOString().slice(0, 10),
      recordedBy: payment.recordedBy,
      reference: payment.reference,
      subscription:
        payment.subscription === null
          ? null
          : {
              endsAt: payment.subscription.endsAt.toISOString(),
              id: payment.subscription.id,
              plan: payment.subscription.plan,
              startsAt: payment.subscription.startsAt.toISOString(),
              status: payment.subscription.status,
            },
    });
  }

  private matchesInput(
    payment: PaymentRecord,
    input: CreateOfflinePayment,
    currency: string,
    subscriptionId: string | null,
  ): boolean {
    return (
      payment.amountMinor === input.amountMinor &&
      payment.currency === currency &&
      payment.method === input.method &&
      payment.paidAt.getTime() === new Date(input.paidAt).getTime() &&
      payment.periodFrom.toISOString().slice(0, 10) === input.periodFrom &&
      payment.periodTo.toISOString().slice(0, 10) === input.periodTo &&
      payment.reference === (input.reference ?? null) &&
      payment.notes === (input.notes ?? null) &&
      payment.subscriptionId === subscriptionId
    );
  }
}
