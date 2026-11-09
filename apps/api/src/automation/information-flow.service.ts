import { subtractScheduleBreaks as subtractBreaks } from '@clinic/scheduling';
import { Injectable } from '@nestjs/common';

import type { Prisma } from '@clinic/database';

import { formatMoney } from '../common/format-money.js';
import { EffectiveBookingPolicyService } from '../booking-rules/effective-booking-policy.service.js';
import { EffectiveBookingReadinessService } from '../booking-rules/effective-booking-readiness.service.js';

import {
  type OutboundMessageContent,
  WHATSAPP_LIST_MAX_ROWS,
} from '../whatsapp/outbound/outbound-message.types.js';
import type { ProviderInboundContent } from '../whatsapp/provider/messaging-provider.js';
import type {
  ConversationContext,
  ConversationState,
} from './conversation-state.js';
import type { AppointmentFlowResult } from './appointment-flow.service.js';
import { InteractionPayloadCodec } from './interaction-payload.codec.js';
import { pageOffset, paginateList, paginateWindow } from './paginated-list.js';

interface ClinicConversation {
  clinicId: string;
  id: string;
}

const SERVICE_CATALOG_BATCH_SIZE = 25;

@Injectable()
export class InformationFlowService {
  constructor(
    private readonly codec: InteractionPayloadCodec,
    private readonly bookingPolicy: EffectiveBookingPolicyService,
    private readonly bookingReadiness: EffectiveBookingReadinessService,
  ) {}

  async advance(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    content: ProviderInboundContent,
    previousState: ConversationState,
    base: AppointmentFlowResult,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    if (previousState === 'SHOW_TIMINGS') {
      const payload = this.interaction(content, conversation, now);
      if (payload?.action === 'info:timings:page') {
        return this.timingsPrompt(
          transaction,
          conversation,
          base.context,
          now,
          false,
          pageOffset(payload.value),
        );
      }
      if (
        payload?.action === 'info:timings' &&
        payload.entityId !== undefined
      ) {
        return this.doctorTimings(
          transaction,
          conversation,
          base.context,
          payload.entityId,
          now,
        );
      }
      if (base.state === 'SHOW_TIMINGS') {
        return this.timingsPrompt(
          transaction,
          conversation,
          base.context,
          now,
          true,
        );
      }
    }
    if (previousState === 'SHOW_FEES') {
      const payload = this.interaction(content, conversation, now);
      if (payload?.action === 'info:fees:page') {
        return this.fees(
          transaction,
          conversation,
          base.context,
          now,
          pageOffset(payload.value),
        );
      }
      if (payload?.action === 'info:fee' && payload.entityId !== undefined) {
        return this.feeDetail(
          transaction,
          conversation,
          base.context,
          payload.entityId,
          now,
        );
      }
      if (base.state === 'SHOW_FEES') {
        return this.fees(transaction, conversation, base.context, now);
      }
    }
    if (previousState === 'SHOW_SERVICES') {
      const payload = this.interaction(content, conversation, now);
      if (payload?.action === 'info:services:page') {
        return this.services(
          transaction,
          conversation,
          base.context,
          now,
          pageOffset(payload.value),
        );
      }
      if (
        payload?.action === 'info:service' &&
        payload.entityId !== undefined
      ) {
        return this.serviceDetail(
          transaction,
          conversation,
          base.context,
          payload.entityId,
          now,
        );
      }
      if (base.state === 'SHOW_SERVICES') {
        return this.services(transaction, conversation, base.context, now);
      }
    }
    if (previousState === 'ROOT_MENU') {
      if (base.state === 'SHOW_TIMINGS') {
        return this.timingsPrompt(transaction, conversation, base.context, now);
      }
      if (base.state === 'SHOW_FEES') {
        return this.fees(transaction, conversation, base.context, now);
      }
      if (base.state === 'SHOW_SERVICES') {
        return this.services(transaction, conversation, base.context, now);
      }
      if (base.state === 'SHOW_ADDRESS') {
        return this.address(transaction, conversation, base.context, now);
      }
    }
    if (base.state === 'ROOT_MENU' && base.response === undefined) {
      return this.rootMenu(transaction, conversation, base.context, now);
    }
    return base;
  }

  private async rootMenu(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const clinic = await transaction.clinic.findFirstOrThrow({
      select: { name: true },
      where: { id: conversation.clinicId, status: 'ACTIVE' },
    });
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: {
        action: {
          buttonText: 'How can we help?',
          sections: [
            {
              rows: [
                { id: 'menu:book', title: 'Book Appointment' },
                { id: 'menu:my_appointments', title: 'My Appointment' },
                { id: 'menu:timings', title: 'Doctor Timings' },
                { id: 'menu:fees', title: 'Consultation Fee' },
                { id: 'menu:services', title: 'Services' },
                { id: 'menu:address', title: 'Clinic Address' },
                { id: 'menu:handoff', title: 'Talk to Reception' },
              ],
            },
          ],
          type: 'LIST',
        },
        body: `Hello 👋 Welcome to ${clinic.name}.\n\nHow can we help you?`,
        type: 'INTERACTIVE',
      },
      state: 'ROOT_MENU',
    };
  }

  private async timingsPrompt(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    context: ConversationContext,
    now: Date,
    invalid = false,
    offset = 0,
  ): Promise<AppointmentFlowResult> {
    const where = { clinicId: conversation.clinicId, isActive: true } as const;
    const total = await transaction.doctor.count({ where });
    if (total === 0) {
      return this.text(
        context,
        'No active doctor schedules are currently configured.',
        now,
      );
    }
    const safeOffset = offset < total ? offset : 0;
    const doctors = await transaction.doctor.findMany({
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
      skip: safeOffset,
      take: WHATSAPP_LIST_MAX_ROWS,
      where,
    });
    const page = paginateWindow(doctors, safeOffset, total);
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: this.list(
        invalid
          ? 'That doctor is no longer available. Please choose again.'
          : 'Choose a doctor to view their weekly timings.',
        'Choose doctor',
        [
          ...page.items.map((doctor) => ({
            id: this.token(conversation, now, 'info:timings', doctor.id),
            title: clip(doctor.name, 24),
          })),
          ...(page.previousOffset === null
            ? []
            : [
                {
                  id: this.token(
                    conversation,
                    now,
                    'info:timings:page',
                    undefined,
                    String(page.previousOffset),
                  ),
                  title: 'Previous doctors',
                },
              ]),
          ...(page.nextOffset !== null
            ? [
                {
                  id: this.token(
                    conversation,
                    now,
                    'info:timings:page',
                    undefined,
                    String(page.nextOffset),
                  ),
                  title: 'More doctors',
                },
              ]
            : []),
        ],
      ),
      state: 'SHOW_TIMINGS',
    };
  }

  private async doctorTimings(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    context: ConversationContext,
    doctorId: string,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const clinic = await this.bookingPolicy.loadClinic(
      transaction,
      conversation.clinicId,
    );
    const doctor =
      clinic === null
        ? null
        : await this.bookingPolicy.resolveDoctor(transaction, clinic, {
            doctorId,
          });
    if (!doctor?.isBookable) {
      return this.timingsPrompt(transaction, conversation, context, now, true);
    }
    const lines = weekdays.map((day, weekday) => {
      const breaks = doctor.breaks.filter(
        (scheduleBreak) => scheduleBreak.weekday === weekday,
      );
      const ranges = doctor.weeklySchedules
        .filter((schedule) => schedule.weekday === weekday && schedule.isActive)
        .toSorted((left, right) =>
          left.startLocalTime.localeCompare(right.startLocalTime),
        )
        .flatMap((schedule) => subtractBreaks(schedule, breaks))
        .map(
          (schedule) => `${schedule.startLocalTime}–${schedule.endLocalTime}`,
        );
      return `${day}: ${ranges.length === 0 ? 'Closed' : ranges.join(', ')}`;
    });
    return this.text(
      context,
      `${doctor.doctorName}\n\n${lines.join('\n')}\n\nTimes use the clinic's local timezone. Leave and special-date hours may change availability.`,
      now,
    );
  }

  private async fees(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    context: ConversationContext,
    now: Date,
    offset = 0,
  ): Promise<AppointmentFlowResult> {
    const catalogServices = await this.catalogServicesThroughOffset(
      transaction,
      conversation.clinicId,
      now,
      offset + WHATSAPP_LIST_MAX_ROWS + 1,
    );
    const feeItems = catalogServices.map(({ service, terms }) => {
      const fees = [...new Set(terms.map((term) => term.feeMinor))].toSorted(
        (left, right) => left - right,
      );
      const currency = terms[0]?.currency ?? 'INR';
      const price =
        fees.length === 1
          ? formatMoney(fees[0] ?? 0, currency)
          : `${formatMoney(fees[0] ?? 0, currency)}–${formatMoney(fees.at(-1) ?? 0, currency)}`;
      const durations = [
        ...new Set(terms.map((term) => term.durationMinutes)),
      ].toSorted((left, right) => left - right);
      const duration =
        durations.length === 1
          ? `${String(durations[0])} min`
          : `${String(durations[0])}–${String(durations.at(-1))} min`;
      return { id: service.id, name: service.name, price, duration };
    });
    if (feeItems.length > WHATSAPP_LIST_MAX_ROWS) {
      const page = paginateList(feeItems, offset);
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response: this.list(
          'Choose a service to view its current fee.',
          'View fees',
          [
            ...page.items.map((item) => ({
              description: clip(`${item.price} · ${item.duration}`, 72),
              id: this.token(conversation, now, 'info:fee', item.id),
              title: clip(item.name, 24),
            })),
            ...this.navigationRows(
              conversation,
              now,
              'info:fees:page',
              page.previousOffset,
              page.nextOffset,
              'fees',
            ),
          ],
        ),
        state: 'SHOW_FEES',
      };
    }
    const parts =
      feeItems.length === 0
        ? []
        : [feeItems.map((item) => `• ${item.name}: ${item.price}`).join('\n')];
    return this.text(
      context,
      parts.length === 0
        ? 'No consultation fees are currently configured.'
        : `${parts.join('\n\n')}\n\nExact price is shown before confirmation.`,
      now,
    );
  }

  private async services(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    context: ConversationContext,
    now: Date,
    offset = 0,
  ): Promise<AppointmentFlowResult> {
    const catalogServices = await this.catalogServicesThroughOffset(
      transaction,
      conversation.clinicId,
      now,
      offset + WHATSAPP_LIST_MAX_ROWS + 1,
    );
    const serviceItems = catalogServices.map(({ service, terms }) => {
      const durations = [
        ...new Set(terms.map((term) => term.durationMinutes)),
      ].toSorted((left, right) => left - right);
      const duration =
        durations.length === 1
          ? `${String(durations[0])} min`
          : `${String(durations[0])}–${String(durations.at(-1))} min`;
      return { ...service, duration };
    });
    if (serviceItems.length > WHATSAPP_LIST_MAX_ROWS) {
      const page = paginateList(serviceItems, offset);
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response: this.list(
          'Choose a service to view its duration.',
          'View services',
          [
            ...page.items.map((service) => ({
              description: clip(service.duration, 72),
              id: this.token(conversation, now, 'info:service', service.id),
              title: clip(service.name, 24),
            })),
            ...this.navigationRows(
              conversation,
              now,
              'info:services:page',
              page.previousOffset,
              page.nextOffset,
              'services',
            ),
          ],
        ),
        state: 'SHOW_SERVICES',
      };
    }
    const body =
      serviceItems.length === 0
        ? 'No services are currently configured.'
        : serviceItems
            .map((service) => {
              return `• ${service.name} (${service.duration})${service.description === null ? '' : `\n  ${service.description}`}`;
            })
            .join('\n');
    return this.text(context, body, now);
  }

  private async feeDetail(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    context: ConversationContext,
    serviceId: string,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const service = await transaction.service.findFirst({
      select: { name: true },
      where: {
        clinicId: conversation.clinicId,
        id: serviceId,
        isActive: true,
      },
    });
    const terms =
      (
        await this.bookingCatalog(transaction, conversation.clinicId, now, [
          serviceId,
        ])
      ).get(serviceId) ?? [];
    if (service === null || terms.length === 0) {
      return this.fees(transaction, conversation, context, now);
    }
    const fees = [...new Set(terms.map((term) => term.feeMinor))].toSorted(
      (left, right) => left - right,
    );
    const durations = [
      ...new Set(terms.map((term) => term.durationMinutes)),
    ].toSorted((left, right) => left - right);
    const currency = terms[0]?.currency ?? 'INR';
    const price =
      fees.length === 1
        ? formatMoney(fees[0] ?? 0, currency)
        : `${formatMoney(fees[0] ?? 0, currency)}–${formatMoney(fees.at(-1) ?? 0, currency)}`;
    const duration =
      durations.length === 1
        ? `${String(durations[0])} min`
        : `${String(durations[0])}–${String(durations.at(-1))} min`;
    return this.text(
      context,
      `${service.name}\n${price} · ${duration}\n\nExact price and duration are shown before confirmation.`,
      now,
    );
  }

  private async serviceDetail(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    context: ConversationContext,
    serviceId: string,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const service = await transaction.service.findFirst({
      select: { description: true, name: true },
      where: {
        clinicId: conversation.clinicId,
        id: serviceId,
        isActive: true,
      },
    });
    const terms =
      (
        await this.bookingCatalog(transaction, conversation.clinicId, now, [
          serviceId,
        ])
      ).get(serviceId) ?? [];
    if (service === null || terms.length === 0) {
      return this.services(transaction, conversation, context, now);
    }
    const durations = [
      ...new Set(terms.map((term) => term.durationMinutes)),
    ].toSorted((left, right) => left - right);
    const duration =
      durations.length === 1
        ? `${String(durations[0])} min`
        : `${String(durations[0])}–${String(durations.at(-1))} min`;
    return this.text(
      context,
      `${service.name} (${duration})${service.description === null ? '' : `\n${service.description}`}`,
      now,
    );
  }

  private async address(
    transaction: Prisma.TransactionClient,
    conversation: ClinicConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const clinic = await transaction.clinic.findFirstOrThrow({
      select: {
        addressLine1: true,
        addressLine2: true,
        city: true,
        country: true,
        name: true,
        postalCode: true,
        state: true,
      },
      where: { id: conversation.clinicId, status: 'ACTIVE' },
    });
    const address = [
      clinic.addressLine1,
      clinic.addressLine2,
      [clinic.city, clinic.state, clinic.postalCode].filter(Boolean).join(', '),
      clinic.country,
    ].filter(
      (part): part is string => typeof part === 'string' && part.length > 0,
    );
    return this.text(
      context,
      address.length === 0
        ? `${clinic.name}\n\nThe clinic address is not configured. Please talk to reception.`
        : `${clinic.name}\n\n${address.join('\n')}`,
      now,
    );
  }

  private async bookingCatalog(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    now: Date,
    serviceIds?: readonly string[],
  ): Promise<
    Map<
      string,
      { currency: string; durationMinutes: number; feeMinor: number }[]
    >
  > {
    const clinic = await this.bookingPolicy.loadClinic(transaction, clinicId);
    const result = new Map<
      string,
      { currency: string; durationMinutes: number; feeMinor: number }[]
    >();
    if (clinic === null) return result;
    const candidates = this.bookingReadiness.filterReady(
      serviceIds === undefined
        ? await this.bookingPolicy.resolveServiceCandidates(transaction, clinic)
        : await this.bookingPolicy.resolveServiceCandidatesForServiceIds(
            transaction,
            clinic,
            serviceIds,
          ),
      now,
    );
    for (const candidate of candidates) {
      if (candidate.service === null) continue;
      const terms = result.get(candidate.service.id) ?? [];
      terms.push(candidate.terms);
      result.set(candidate.service.id, terms);
    }
    return result;
  }

  private async catalogServicesThroughOffset(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    now: Date,
    wanted: number,
  ) {
    const result: {
      service: { description: string | null; id: string; name: string };
      terms: { currency: string; durationMinutes: number; feeMinor: number }[];
    }[] = [];
    for (
      let skip = 0;
      result.length < wanted;
      skip += SERVICE_CATALOG_BATCH_SIZE
    ) {
      const services = await transaction.service.findMany({
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: { description: true, id: true, name: true },
        skip,
        take: SERVICE_CATALOG_BATCH_SIZE,
        where: { clinicId, isActive: true },
      });
      if (services.length === 0) break;
      const catalog = await this.bookingCatalog(
        transaction,
        clinicId,
        now,
        services.map(({ id }) => id),
      );
      result.push(
        ...services.flatMap((service) => {
          const terms = catalog.get(service.id) ?? [];
          return terms.length === 0 ? [] : [{ service, terms }];
        }),
      );
      if (services.length < SERVICE_CATALOG_BATCH_SIZE) break;
    }
    return result;
  }

  private text(
    context: ConversationContext,
    text: string,
    now: Date,
  ): AppointmentFlowResult {
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: { text: clip(text, 4096), type: 'TEXT' },
      state: 'ROOT_MENU',
    };
  }

  private interaction(
    content: ProviderInboundContent,
    conversation: ClinicConversation,
    now: Date,
  ) {
    if (content.type !== 'BUTTON_REPLY' && content.type !== 'LIST_REPLY') {
      return null;
    }
    return this.codec.decode(content.id, {
      clinicId: conversation.clinicId,
      conversationId: conversation.id,
      now,
    });
  }

  private token(
    conversation: ClinicConversation,
    now: Date,
    action: string,
    entityId?: string,
    value?: string,
  ) {
    return this.codec.encode({
      action,
      clinicId: conversation.clinicId,
      conversationId: conversation.id,
      ...(entityId === undefined ? {} : { entityId }),
      expiresAt: new Date(now.getTime() + 30 * 60_000),
      ...(value === undefined ? {} : { value }),
    });
  }

  private list(
    body: string,
    buttonText: string,
    rows: { description?: string; id: string; title: string }[],
  ): OutboundMessageContent {
    return {
      action: {
        buttonText,
        sections: [{ rows: rows.slice(0, WHATSAPP_LIST_MAX_ROWS) }],
        type: 'LIST',
      },
      body,
      type: 'INTERACTIVE',
    };
  }

  private navigationRows(
    conversation: ClinicConversation,
    now: Date,
    action: string,
    previousOffset: number | null,
    nextOffset: number | null,
    noun: string,
  ): { id: string; title: string }[] {
    return [
      ...(previousOffset === null
        ? []
        : [
            {
              id: this.token(
                conversation,
                now,
                action,
                undefined,
                String(previousOffset),
              ),
              title: `Previous ${noun}`,
            },
          ]),
      ...(nextOffset === null
        ? []
        : [
            {
              id: this.token(
                conversation,
                now,
                action,
                undefined,
                String(nextOffset),
              ),
              title: `More ${noun}`,
            },
          ]),
    ];
  }

  private touch(context: ConversationContext, now: Date) {
    context.stateUpdatedAt = now.toISOString();
    context.lastMenuAt ??= now.toISOString();
    return context;
  }
}

const weekdays = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

function clip(value: string, maximum: number): string {
  const trimmed = value.trim();
  return trimmed.length <= maximum
    ? trimmed
    : `${trimmed.slice(0, maximum - 1)}…`;
}
