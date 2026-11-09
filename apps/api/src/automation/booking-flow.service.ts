import { HttpException, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

import type {
  AvailabilitySlot,
  TokenQueueAvailability,
} from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AppointmentsService } from '../appointments/appointments.service.js';
import { AvailabilityService } from '../availability/availability.service.js';
import {
  type EffectiveClinicBookingSettings,
  EffectiveBookingPolicyService,
} from '../booking-rules/effective-booking-policy.service.js';
import { EffectiveBookingReadinessService } from '../booking-rules/effective-booking-readiness.service.js';
import { formatMoney } from '../common/format-money.js';
import { TokenQueueService } from '../token-queue/token-queue.service.js';
import type { ProviderInboundContent } from '../whatsapp/provider/messaging-provider.js';
import {
  type OutboundMessageContent,
  WHATSAPP_LIST_MAX_ROWS,
} from '../whatsapp/outbound/outbound-message.types.js';
import {
  createConversationContext,
  type ConversationContext,
  type ConversationState,
} from './conversation-state.js';
import type { StateMachineResult } from './conversation-state-machine.js';
import { InteractionPayloadCodec } from './interaction-payload.codec.js';
import {
  pageOffset,
  paginateList,
  previousPageOffset,
} from './paginated-list.js';

interface BookingConversation {
  clinicId: string;
  id: string;
  patientId: string;
}

type BookingSelectionStatus =
  | 'AVAILABLE'
  | 'DOCTOR_SCHEDULE_UNAVAILABLE'
  | 'DOCTOR_UNAVAILABLE'
  | 'SERVICE_UNAVAILABLE';

const SERVICE_CATALOG_BATCH_SIZE = 25;

export interface BookingFlowResult extends StateMachineResult {
  response?: OutboundMessageContent;
}

@Injectable()
export class BookingFlowService {
  constructor(
    private readonly appointments: AppointmentsService,
    private readonly availability: AvailabilityService,
    private readonly payloadCodec: InteractionPayloadCodec,
    private readonly bookingPolicy: EffectiveBookingPolicyService,
    private readonly bookingReadiness: EffectiveBookingReadinessService,
    private readonly tokenQueue: TokenQueueService,
  ) {}

  async advance(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    content: ProviderInboundContent,
    previousState: ConversationState,
    base: StateMachineResult,
    now: Date,
  ): Promise<BookingFlowResult> {
    if (previousState === 'ROOT_MENU' && base.state === 'BOOK_SERVICE') {
      return {
        ...base,
        response: await this.servicePrompt(transaction, conversation, now),
      };
    }
    if (!previousState.startsWith('BOOK_')) return base;
    const payload = this.interaction(content, conversation, now);
    if (payload === null) return base;

    if (
      previousState === 'BOOK_SERVICE' &&
      payload.action === 'book:service:page'
    ) {
      return {
        ...base,
        response: await this.servicePrompt(
          transaction,
          conversation,
          now,
          false,
          pageOffset(payload.value),
        ),
      };
    }
    if (
      previousState === 'BOOK_DOCTOR' &&
      payload.action === 'book:doctor:page'
    ) {
      return {
        ...base,
        response: await this.doctorPrompt(
          transaction,
          conversation,
          base.context,
          now,
          false,
          undefined,
          pageOffset(payload.value),
        ),
      };
    }
    if (previousState === 'BOOK_DATE' && payload.action === 'book:date:page') {
      const unavailable = await this.recoverUnavailableSelection(
        transaction,
        conversation,
        base.context,
        now,
      );
      if (unavailable !== null) {
        return unavailable;
      }
      return {
        ...base,
        response: await this.datePrompt(
          transaction,
          conversation,
          base.context,
          now,
          false,
          undefined,
          pageOffset(payload.value),
        ),
      };
    }
    if (previousState === 'BOOK_SLOT' && payload.action === 'book:slot:page') {
      const unavailable = await this.recoverUnavailableSelection(
        transaction,
        conversation,
        base.context,
        now,
      );
      if (unavailable !== null) return unavailable;
      return {
        ...base,
        response: this.slotPrompt(
          conversation,
          await this.slots(transaction, conversation, base.context),
          now,
          false,
          undefined,
          pageOffset(payload.value),
        ),
      };
    }

    if (previousState === 'BOOK_SERVICE' && payload.action === 'book:service') {
      return this.selectService(
        transaction,
        conversation,
        base.context,
        payload,
        now,
      );
    }
    if (previousState === 'BOOK_DOCTOR' && payload.action === 'book:doctor') {
      return this.selectDoctor(
        transaction,
        conversation,
        base.context,
        payload,
        now,
      );
    }
    if (previousState === 'BOOK_DATE' && payload.action === 'book:date') {
      return this.selectDate(
        transaction,
        conversation,
        base.context,
        payload,
        now,
      );
    }
    if (previousState === 'BOOK_SLOT' && payload.action === 'book:slot') {
      return this.selectSlot(
        transaction,
        conversation,
        base.context,
        payload,
        now,
      );
    }
    if (previousState === 'BOOK_SESSION' && payload.action === 'book:session') {
      return this.selectSession(
        transaction,
        conversation,
        base.context,
        payload,
        now,
      );
    }
    if (previousState === 'BOOK_CONFIRM' && payload.action === 'book:confirm') {
      return this.confirm(transaction, conversation, base.context, now);
    }
    return base;
  }

  private async selectService(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    payload: DecodedInteraction,
    now: Date,
  ): Promise<BookingFlowResult> {
    if (payload.entityId !== undefined) {
      const service = await transaction.service.findFirst({
        where: {
          clinicId: conversation.clinicId,
          id: payload.entityId,
          isActive: true,
        },
      });
      if (service === null) {
        return this.invalidSelection(
          'BOOK_SERVICE',
          context,
          await this.servicePrompt(transaction, conversation, now, true),
          now,
        );
      }
      context.bookingDraft.serviceId = service.id;
    } else {
      return this.invalidSelection(
        'BOOK_SERVICE',
        context,
        await this.servicePrompt(transaction, conversation, now, true),
        now,
      );
    }
    context.bookingDraft.doctorId = null;
    context.bookingDraft.date = null;
    context.bookingDraft.queueSessionId = null;
    context.bookingDraft.slotStart = null;
    this.clearQuote(context);
    const unavailable = await this.recoverUnavailableSelection(
      transaction,
      conversation,
      context,
      now,
    );
    if (unavailable !== null) return unavailable;
    const doctors = await this.eligibleDoctors(
      transaction,
      conversation.clinicId,
      context.bookingDraft.serviceId,
      now,
    );
    const onlyDoctor = doctors[0];
    if (doctors.length === 1 && onlyDoctor?.bookingMode === 'TOKEN_QUEUE') {
      context.bookingDraft.doctorId = onlyDoctor.id;
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response: await this.datePrompt(
          transaction,
          conversation,
          context,
          now,
        ),
        state: 'BOOK_DATE',
      };
    }
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: await this.doctorPrompt(
        transaction,
        conversation,
        context,
        now,
      ),
      state: 'BOOK_DOCTOR',
    };
  }

  private async selectDoctor(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    payload: DecodedInteraction,
    now: Date,
  ): Promise<BookingFlowResult> {
    if (context.bookingDraft.serviceId === null) {
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response: await this.servicePrompt(
          transaction,
          conversation,
          now,
          true,
        ),
        state: 'BOOK_SERVICE',
      };
    }
    if (payload.value === 'any') {
      const doctors = await this.eligibleDoctors(
        transaction,
        conversation.clinicId,
        context.bookingDraft.serviceId,
        now,
      );
      if (
        doctors.length > 0 &&
        doctors.every(({ bookingMode }) => bookingMode === 'TIME_SLOT')
      ) {
        context.bookingDraft.doctorId = null;
      } else if (
        doctors.length === 1 &&
        doctors[0]?.bookingMode === 'TOKEN_QUEUE'
      ) {
        context.bookingDraft.doctorId = doctors[0].id;
      } else {
        return this.invalidSelection(
          'BOOK_DOCTOR',
          context,
          await this.doctorPrompt(
            transaction,
            conversation,
            context,
            now,
            true,
            'Choose a specific doctor for token queue appointments.',
          ),
          now,
        );
      }
    } else if (payload.entityId !== undefined) {
      const doctor = await transaction.doctor.findFirst({
        where: {
          clinicId: conversation.clinicId,
          id: payload.entityId,
          isActive: true,
          services: {
            some: { serviceId: context.bookingDraft.serviceId },
          },
        },
      });
      if (doctor === null) {
        return this.invalidSelection(
          'BOOK_DOCTOR',
          context,
          await this.doctorPrompt(
            transaction,
            conversation,
            context,
            now,
            true,
          ),
          now,
        );
      }
      context.bookingDraft.doctorId = doctor.id;
    } else {
      return this.invalidSelection(
        'BOOK_DOCTOR',
        context,
        await this.doctorPrompt(transaction, conversation, context, now, true),
        now,
      );
    }
    context.bookingDraft.date = null;
    context.bookingDraft.queueSessionId = null;
    context.bookingDraft.slotStart = null;
    this.clearQuote(context);
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: await this.datePrompt(transaction, conversation, context, now),
      state: 'BOOK_DATE',
    };
  }

  private async selectDate(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    payload: DecodedInteraction,
    now: Date,
  ): Promise<BookingFlowResult> {
    const unavailable = await this.recoverUnavailableSelection(
      transaction,
      conversation,
      context,
      now,
    );
    if (unavailable !== null) return unavailable;
    const window = await this.bookingWindow(transaction, conversation, context);
    const selected = DateTime.fromISO(payload.value ?? '', {
      zone: window.timezone,
    }).startOf('day');
    const today = DateTime.fromJSDate(now, { zone: window.timezone }).startOf(
      'day',
    );
    if (
      !selected.isValid ||
      selected < today ||
      selected > today.plus({ days: window.bookingHorizonDays })
    ) {
      return this.invalidSelection(
        'BOOK_DATE',
        context,
        await this.datePrompt(transaction, conversation, context, now, true),
        now,
      );
    }
    const localDate = selected.toISODate();
    context.bookingDraft.date = localDate;
    context.bookingDraft.queueSessionId = null;
    context.bookingDraft.slotStart = null;
    this.clearQuote(context);
    const doctor =
      context.bookingDraft.doctorId === null
        ? null
        : await transaction.doctor.findFirst({
            select: { bookingMode: true },
            where: {
              clinicId: conversation.clinicId,
              id: context.bookingDraft.doctorId,
              isActive: true,
            },
          });
    if (
      doctor?.bookingMode === 'TOKEN_QUEUE' &&
      context.bookingDraft.doctorId !== null &&
      context.bookingDraft.serviceId !== null
    ) {
      const sessions = await this.queueSessions(
        transaction,
        conversation,
        context,
      );
      if (sessions.length === 0) {
        return {
          context: this.touch(context, now),
          requestHandoff: false,
          response: await this.datePrompt(
            transaction,
            conversation,
            context,
            now,
            false,
            'No queue sessions are available on that date. Please choose another date.',
          ),
          state: 'BOOK_DATE',
        };
      }
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response: this.sessionPrompt(conversation, sessions, now),
        state: 'BOOK_SESSION',
      };
    }
    const slots = await this.slots(transaction, conversation, context);
    if (slots.length === 0) {
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response: await this.datePrompt(
          transaction,
          conversation,
          context,
          now,
          false,
          'No appointments are available on that date. Please choose another date.',
        ),
        state: 'BOOK_DATE',
      };
    }
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: this.slotPrompt(conversation, slots, now),
      state: 'BOOK_SLOT',
    };
  }

  private async selectSession(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    payload: DecodedInteraction,
    now: Date,
  ): Promise<BookingFlowResult> {
    const sessions = await this.queueSessions(
      transaction,
      conversation,
      context,
    );
    const selected = sessions.find(
      (session) => session.id === payload.entityId && session.available,
    );
    if (selected === undefined) {
      if (sessions.length === 0) {
        return {
          context: this.touch(context, now),
          requestHandoff: false,
          response: await this.datePrompt(
            transaction,
            conversation,
            context,
            now,
            false,
            'That queue session is no longer available. Please choose another date.',
          ),
          state: 'BOOK_DATE',
        };
      }
      return this.invalidSelection(
        'BOOK_SESSION',
        context,
        this.sessionPrompt(conversation, sessions, now, true),
        now,
      );
    }
    context.bookingDraft.queueSessionId = selected.id;
    context.bookingDraft.slotStart = null;
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: await this.queueConfirmPrompt(
        transaction,
        conversation,
        context,
        selected,
        now,
      ),
      state: 'BOOK_CONFIRM',
    };
  }

  private async selectSlot(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    payload: DecodedInteraction,
    now: Date,
  ): Promise<BookingFlowResult> {
    const unavailable = await this.recoverUnavailableSelection(
      transaction,
      conversation,
      context,
      now,
    );
    if (unavailable !== null) return unavailable;
    const slots = await this.slots(transaction, conversation, context);
    const selected = slots.find(
      (slot) =>
        slot.doctorId === payload.entityId && slot.startAt === payload.value,
    );
    if (selected === undefined) {
      if (slots.length === 0) {
        return {
          context: this.touch(context, now),
          requestHandoff: false,
          response: await this.datePrompt(
            transaction,
            conversation,
            context,
            now,
            false,
            'Those times are no longer available. Please choose another date.',
          ),
          state: 'BOOK_DATE',
        };
      }
      return this.invalidSelection(
        'BOOK_SLOT',
        context,
        this.slotPrompt(conversation, slots, now, true),
        now,
      );
    }
    context.bookingDraft.doctorId = selected.doctorId;
    context.bookingDraft.slotStart = selected.startAt;
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: await this.confirmPrompt(
        transaction,
        conversation,
        context,
        selected,
        now,
      ),
      state: 'BOOK_CONFIRM',
    };
  }

  private async confirm(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<BookingFlowResult> {
    const draft = context.bookingDraft;
    if (draft.doctorId === null || draft.serviceId === null) {
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response: await this.datePrompt(
          transaction,
          conversation,
          context,
          now,
          true,
        ),
        state: 'BOOK_DATE',
      };
    }
    if (
      draft.queueSessionId === null &&
      (draft.quotedCurrency === null ||
        draft.quotedDurationMinutes === null ||
        draft.quotedFeeMinor === null)
    ) {
      return this.refreshChangedQuote(transaction, conversation, context, now);
    }
    try {
      let appointmentId: string;
      if (draft.queueSessionId !== null) {
        const allocation = await this.tokenQueue.allocateInTransaction(
          transaction,
          conversation.clinicId,
          {
            actor: {
              actorType: 'PATIENT',
              patientId: conversation.patientId,
            },
            patientId: conversation.patientId,
            queueSessionId: draft.queueSessionId,
            serviceId: draft.serviceId,
            source: 'WHATSAPP_BOT',
          },
        );
        appointmentId = allocation.appointmentId;
      } else {
        if (
          draft.slotStart === null ||
          draft.quotedCurrency === null ||
          draft.quotedDurationMinutes === null ||
          draft.quotedFeeMinor === null
        ) {
          return await this.refreshChangedQuote(
            transaction,
            conversation,
            context,
            now,
          );
        }
        const appointment =
          await this.appointments.createForPatientInTransaction(
            transaction,
            conversation.clinicId,
            {
              doctorId: draft.doctorId,
              patientId: conversation.patientId,
              serviceId: draft.serviceId,
              startAt: draft.slotStart,
            },
            {
              currency: draft.quotedCurrency,
              durationMinutes: draft.quotedDurationMinutes,
              feeMinor: draft.quotedFeeMinor,
            },
          );
        appointmentId = appointment.id;
      }
      const notification =
        await transaction.appointmentNotification.findFirstOrThrow({
          orderBy: [{ generation: 'desc' }],
          select: { id: true },
          where: {
            appointmentId,
            clinicId: conversation.clinicId,
            purpose: 'APPOINTMENT_CONFIRMATION',
          },
        });
      return {
        context: createConversationContext(now),
        requestHandoff: false,
        response: {
          deliveryMode: 'TEXT',
          notificationId: notification.id,
          type: 'APPOINTMENT_CONFIRMATION',
        },
        state: 'ROOT_MENU',
      };
    } catch (error: unknown) {
      if (domainCode(error) === 'BOOKING_TERMS_CHANGED') {
        return this.refreshChangedQuote(
          transaction,
          conversation,
          context,
          now,
        );
      }
      if (domainCode(error) === 'RESOURCE_NOT_FOUND') {
        const unavailable = await this.recoverUnavailableSelection(
          transaction,
          conversation,
          context,
          now,
        );
        if (unavailable !== null) return unavailable;
        throw error;
      }
      if (
        draft.queueSessionId !== null &&
        [
          'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
          'TOKEN_QUEUE_CLOSED',
          'TOKEN_QUEUE_RESOURCE_NOT_FOUND',
        ].includes(domainCode(error) ?? '')
      ) {
        context.bookingDraft.queueSessionId = null;
        const sessions = await this.queueSessions(
          transaction,
          conversation,
          context,
        );
        return {
          context: this.touch(context, now),
          requestHandoff: false,
          response:
            sessions.length === 0
              ? await this.datePrompt(
                  transaction,
                  conversation,
                  context,
                  now,
                  false,
                  'That queue session just became unavailable. Please choose another date.',
                )
              : this.sessionPrompt(
                  conversation,
                  sessions,
                  now,
                  false,
                  'That queue session just became unavailable. Please choose another session.',
                ),
          state: sessions.length === 0 ? 'BOOK_DATE' : 'BOOK_SESSION',
        };
      }
      if (domainCode(error) !== 'SLOT_UNAVAILABLE') throw error;
      const unavailable = await this.recoverUnavailableSelection(
        transaction,
        conversation,
        context,
        now,
      );
      if (unavailable !== null) return unavailable;
      context.bookingDraft.slotStart = null;
      this.clearQuote(context);
      const slots = await this.slots(transaction, conversation, context);
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response:
          slots.length === 0
            ? await this.datePrompt(
                transaction,
                conversation,
                context,
                now,
                false,
                'That slot was just booked. Please choose another date.',
              )
            : this.slotPrompt(
                conversation,
                slots,
                now,
                false,
                'That slot was just booked. Here are the next available times.',
              ),
        state: slots.length === 0 ? 'BOOK_DATE' : 'BOOK_SLOT',
      };
    }
  }

  private async servicePrompt(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    now: Date,
    invalid = false,
    offset = 0,
  ): Promise<OutboundMessageContent> {
    const clinic = await this.bookingPolicy.loadClinic(
      transaction,
      conversation.clinicId,
    );
    const services =
      clinic === null
        ? []
        : await this.readyServicesThroughOffset(
            transaction,
            clinic,
            now,
            offset + WHATSAPP_LIST_MAX_ROWS,
          );
    if (services.length === 0) {
      return {
        text: invalid
          ? 'That service is no longer available for online booking. Please choose another service or type agent to speak with the receptionist.'
          : 'Online booking is not available yet because the clinic has not finished its service setup. Type agent to speak with the receptionist.',
        type: 'TEXT',
      };
    }
    const page = paginateList(services, offset);
    return this.list(
      invalid
        ? 'That service is no longer available for online booking. Please choose another service.'
        : 'Choose the service you need.',
      'Choose service',
      [
        ...page.items.map((service) => ({
          description: 'Price and details shown before confirmation',
          id: this.token(conversation, now, 'book:service', service.id),
          title: clip(service.name, 24),
        })),
        ...(page.previousOffset === null
          ? []
          : [
              {
                id: this.token(
                  conversation,
                  now,
                  'book:service:page',
                  undefined,
                  String(page.previousOffset),
                ),
                title: 'Previous services',
              },
            ]),
        ...(page.nextOffset !== null
          ? [
              {
                id: this.token(
                  conversation,
                  now,
                  'book:service:page',
                  undefined,
                  String(page.nextOffset),
                ),
                title: 'More services',
              },
            ]
          : []),
      ],
    );
  }

  private async readyServicesThroughOffset(
    transaction: Prisma.TransactionClient,
    clinic: EffectiveClinicBookingSettings,
    now: Date,
    wanted: number,
  ): Promise<{ id: string; name: string }[]> {
    const ready: { id: string; name: string }[] = [];
    for (
      let skip = 0;
      ready.length < wanted;
      skip += SERVICE_CATALOG_BATCH_SIZE
    ) {
      const services = await transaction.service.findMany({
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true },
        skip,
        take: SERVICE_CATALOG_BATCH_SIZE,
        where: { clinicId: clinic.id, isActive: true },
      });
      if (services.length === 0) break;
      const readyIds = new Set(
        this.bookingReadiness
          .filterReady(
            await this.bookingPolicy.resolveServiceCandidatesForServiceIds(
              transaction,
              clinic,
              services.map(({ id }) => id),
            ),
            now,
          )
          .flatMap((candidate) =>
            candidate.service === null ? [] : [candidate.service.id],
          ),
      );
      ready.push(...services.filter(({ id }) => readyIds.has(id)));
      if (services.length < SERVICE_CATALOG_BATCH_SIZE) break;
    }
    return ready;
  }

  private async doctorPrompt(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    now: Date,
    invalid = false,
    body?: string,
    offset = 0,
  ): Promise<OutboundMessageContent> {
    if (context.bookingDraft.serviceId === null) {
      return this.servicePrompt(transaction, conversation, now, true);
    }
    const doctors = await this.eligibleDoctors(
      transaction,
      conversation.clinicId,
      context.bookingDraft.serviceId,
      now,
    );
    const canChooseAny =
      doctors.length > 0 &&
      doctors.every(({ bookingMode }) => bookingMode === 'TIME_SLOT');
    const page = paginateList(
      doctors,
      offset,
      canChooseAny ? WHATSAPP_LIST_MAX_ROWS - 1 : WHATSAPP_LIST_MAX_ROWS,
    );
    return this.list(
      body ??
        (invalid
          ? 'That doctor is no longer available for this service. Please choose another doctor.'
          : canChooseAny
            ? 'Choose a doctor, or let us find any available doctor.'
            : 'Choose a doctor.'),
      'Choose doctor',
      [
        ...(canChooseAny
          ? [
              {
                id: this.token(
                  conversation,
                  now,
                  'book:doctor',
                  undefined,
                  'any',
                ),
                title: 'Any available doctor',
              },
            ]
          : []),
        ...page.items.map((doctor) => ({
          id: this.token(conversation, now, 'book:doctor', doctor.id),
          title: clip(doctor.name, 24),
        })),
        ...(page.previousOffset === null
          ? []
          : [
              {
                id: this.token(
                  conversation,
                  now,
                  'book:doctor:page',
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
                  'book:doctor:page',
                  undefined,
                  String(page.nextOffset),
                ),
                title: 'More doctors',
              },
            ]
          : []),
      ],
    );
  }

  private async datePrompt(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    now: Date,
    invalid = false,
    body?: string,
    offset = 0,
  ): Promise<OutboundMessageContent> {
    if (context.bookingDraft.serviceId === null) {
      return this.servicePrompt(transaction, conversation, now, true);
    }
    const result = await this.availability.availableDates(
      conversation.clinicId,
      {
        ...(context.bookingDraft.doctorId === null
          ? {}
          : { doctorId: context.bookingDraft.doctorId }),
        limit:
          offset > 0 ? WHATSAPP_LIST_MAX_ROWS - 2 : WHATSAPP_LIST_MAX_ROWS - 1,
        offset,
        serviceId: context.bookingDraft.serviceId,
      },
      now,
    );
    if (result.dates.length === 0 && offset > 0) {
      return this.datePrompt(transaction, conversation, context, now, true);
    }
    if (result.dates.length === 0) {
      return {
        text: 'No online appointments are currently available. Please try another service or talk to reception.',
        type: 'TEXT',
      };
    }
    const rows = result.dates.map((localDate) => {
      const date = DateTime.fromISO(localDate, { zone: result.timezone });
      return {
        description: localDate,
        id: this.token(conversation, now, 'book:date', undefined, localDate),
        title: clip(date.toFormat('ccc, dd LLL'), 24),
      };
    });
    if (result.hasMore) {
      rows.push({
        description: 'Show the next available dates',
        id: this.token(
          conversation,
          now,
          'book:date:page',
          undefined,
          String(offset + result.dates.length),
        ),
        title: 'More dates',
      });
    }
    if (offset > 0) {
      rows.splice(result.dates.length, 0, {
        description: 'Show the previous available dates',
        id: this.token(
          conversation,
          now,
          'book:date:page',
          undefined,
          String(previousPageOffset(offset)),
        ),
        title: 'Previous dates',
      });
    }
    return this.list(
      body ??
        (invalid
          ? 'That date cannot be booked. Please choose again.'
          : 'Choose an appointment date.'),
      'Choose date',
      rows,
    );
  }

  private slotPrompt(
    conversation: BookingConversation,
    slots: AvailabilitySlot[],
    now: Date,
    invalid = false,
    body?: string,
    offset = 0,
  ): OutboundMessageContent {
    const page = paginateList(slots, offset);
    return this.list(
      body ??
        (invalid
          ? 'That time is no longer available. Please choose again.'
          : 'Choose an available appointment time.'),
      'Choose time',
      [
        ...page.items.map((slot) => ({
          description: clip(slot.doctorName, 72),
          id: this.token(
            conversation,
            now,
            'book:slot',
            slot.doctorId,
            slot.startAt,
          ),
          title: clip(
            DateTime.fromISO(slot.startAt, { zone: slot.timezone }).toFormat(
              'hh:mm a',
            ),
            24,
          ),
        })),
        ...(page.previousOffset === null
          ? []
          : [
              {
                description: 'Show the previous available times',
                id: this.token(
                  conversation,
                  now,
                  'book:slot:page',
                  undefined,
                  String(page.previousOffset),
                ),
                title: 'Previous times',
              },
            ]),
        ...(page.nextOffset !== null
          ? [
              {
                description: 'Show the next available times',
                id: this.token(
                  conversation,
                  now,
                  'book:slot:page',
                  undefined,
                  String(page.nextOffset),
                ),
                title: 'More times',
              },
            ]
          : []),
      ],
    );
  }

  private async confirmPrompt(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    slot: AvailabilitySlot,
    now: Date,
    changed = false,
  ): Promise<OutboundMessageContent> {
    const clinic = await this.bookingPolicy.loadClinic(
      transaction,
      conversation.clinicId,
    );
    const policy =
      clinic === null || context.bookingDraft.serviceId === null
        ? null
        : await this.bookingPolicy.resolveDoctor(transaction, clinic, {
            doctorId: slot.doctorId,
            serviceId: context.bookingDraft.serviceId,
          });
    const service = policy?.service;
    if (policy !== null && service !== null) {
      context.bookingDraft.quotedCurrency = policy.terms.currency;
      context.bookingDraft.quotedDurationMinutes = policy.terms.durationMinutes;
      context.bookingDraft.quotedFeeMinor = policy.terms.feeMinor;
    } else {
      this.clearQuote(context);
    }
    const local = DateTime.fromISO(slot.startAt, { zone: slot.timezone });
    return {
      action: {
        buttons: [
          {
            id: this.token(conversation, now, 'book:confirm'),
            title: 'Confirm',
          },
        ],
        type: 'BUTTONS',
      },
      body: `${changed ? 'The appointment details have changed.\n\n' : ''}Please confirm your appointment.\n\nService: ${service?.name ?? 'Unavailable'}\nDoctor: ${slot.doctorName}\nDate: ${local.toFormat('ccc, dd LLL yyyy')}\nTime: ${local.toFormat('hh:mm a')}${policy === null || service === null ? '' : `\nDuration: ${String(policy.terms.durationMinutes)} minutes\nFee: ${formatMoney(policy.terms.feeMinor, policy.terms.currency)}`}`,
      type: 'INTERACTIVE',
    };
  }

  private async queueConfirmPrompt(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    session: QueueAvailabilitySession,
    now: Date,
  ): Promise<OutboundMessageContent> {
    const doctor =
      context.bookingDraft.doctorId === null
        ? null
        : await transaction.doctor.findFirst({
            select: { name: true },
            where: {
              clinicId: conversation.clinicId,
              id: context.bookingDraft.doctorId,
              isActive: true,
            },
          });
    const assignment =
      context.bookingDraft.doctorId === null ||
      context.bookingDraft.serviceId === null
        ? null
        : await transaction.doctorService.findUnique({
            include: { service: true },
            where: {
              doctorId_serviceId: {
                doctorId: context.bookingDraft.doctorId,
                serviceId: context.bookingDraft.serviceId,
              },
            },
          });
    const service = assignment?.service;
    const feeMinor = assignment?.feeOverrideMinor ?? service?.feeMinor;
    const starts = DateTime.fromISO(session.startsAt, {
      zone: session.timezone,
    });
    const ends = DateTime.fromISO(session.endsAt, { zone: session.timezone });
    return {
      action: {
        buttons: [
          {
            id: this.token(conversation, now, 'book:confirm'),
            title: 'Confirm',
          },
        ],
        type: 'BUTTONS',
      },
      body: `Please confirm your queue appointment.\n\nService: ${service?.name ?? 'Unavailable'}\nDoctor: ${doctor?.name ?? 'Unavailable'}\nDate: ${starts.toFormat('ccc, dd LLL yyyy')}\nSession: ${starts.toFormat('hh:mm a')}–${ends.toFormat('hh:mm a')}${feeMinor == null || service === undefined ? '' : `\nFee: ${formatMoney(feeMinor, service.currency)}`}\n\nYour token number is assigned after confirmation.`,
      type: 'INTERACTIVE',
    };
  }

  private async queueSessions(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
  ): Promise<QueueAvailabilitySession[]> {
    const draft = context.bookingDraft;
    if (
      draft.date === null ||
      draft.doctorId === null ||
      draft.serviceId === null
    ) {
      return [];
    }
    const availability = await this.tokenQueue.availabilityInTransaction(
      transaction,
      conversation.clinicId,
      {
        doctorId: draft.doctorId,
        localDate: draft.date,
        patientId: conversation.patientId,
        serviceId: draft.serviceId,
      },
    );
    return availability.sessions.filter((session) => session.available);
  }

  private sessionPrompt(
    conversation: BookingConversation,
    sessions: QueueAvailabilitySession[],
    now: Date,
    invalid = false,
    body?: string,
  ): OutboundMessageContent {
    return this.list(
      body ??
        (invalid
          ? 'That queue session is no longer available. Please choose again.'
          : 'Choose a queue session. Your token number is assigned after confirmation.'),
      'Choose session',
      sessions.slice(0, WHATSAPP_LIST_MAX_ROWS).map((session) => {
        const starts = DateTime.fromISO(session.startsAt, {
          zone: session.timezone,
        });
        const ends = DateTime.fromISO(session.endsAt, {
          zone: session.timezone,
        });
        return {
          description: starts.toFormat('ccc, dd LLL yyyy'),
          id: this.token(conversation, now, 'book:session', session.id),
          title: clip(
            `${starts.toFormat('hh:mm a')}–${ends.toFormat('hh:mm a')}`,
            24,
          ),
        };
      }),
    );
  }

  private async slots(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
  ): Promise<AvailabilitySlot[]> {
    const date = context.bookingDraft.date;
    if (date === null || context.bookingDraft.serviceId === null) return [];
    const doctors =
      context.bookingDraft.doctorId === null
        ? await this.eligibleDoctors(
            transaction,
            conversation.clinicId,
            context.bookingDraft.serviceId,
            new Date(),
          )
        : [
            {
              bookingMode: 'TIME_SLOT' as const,
              id: context.bookingDraft.doctorId,
              name: '',
            },
          ];
    const responses = await Promise.all(
      doctors
        .filter((doctor) => doctor.bookingMode === 'TIME_SLOT')
        .map((doctor) =>
          this.availability.get(conversation.clinicId, {
            date,
            doctorId: doctor.id,
            serviceId: context.bookingDraft.serviceId ?? undefined,
          }),
        ),
    );
    return responses
      .flatMap((response) => response.slots)
      .sort((left, right) =>
        left.startAt === right.startAt
          ? left.doctorName.localeCompare(right.doctorName)
          : left.startAt.localeCompare(right.startAt),
      );
  }

  private async eligibleDoctors(
    transaction: Prisma.TransactionClient,
    clinicId: string,
    serviceId: string,
    now: Date,
  ) {
    const clinic = await this.bookingPolicy.loadClinic(transaction, clinicId);
    if (clinic === null) return [];
    const doctors = await this.bookingPolicy.resolveDoctors(
      transaction,
      clinic,
      { serviceId },
    );
    return this.bookingReadiness
      .filterReady(doctors, now)
      .filter((doctor) => doctor.service !== null)
      .map((doctor) => ({
        bookingMode: doctor.bookingMode,
        id: doctor.doctorId,
        name: doctor.doctorName,
      }));
  }

  private async bookingWindow(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
  ) {
    const clinic = await this.bookingPolicy.loadClinic(
      transaction,
      conversation.clinicId,
    );
    if (clinic === null) throw new Error('BOOKING_CLINIC_NOT_FOUND');
    if (context.bookingDraft.doctorId !== null) {
      const doctor = await this.bookingPolicy.resolveDoctor(
        transaction,
        clinic,
        {
          doctorId: context.bookingDraft.doctorId,
          ...(context.bookingDraft.serviceId === null
            ? {}
            : { serviceId: context.bookingDraft.serviceId }),
        },
      );
      if (doctor?.isBookable === true) {
        return {
          bookingHorizonDays: doctor.bookingHorizonDays,
          timezone: clinic.timezone,
        };
      }
    } else if (context.bookingDraft.serviceId !== null) {
      const doctors = await this.bookingPolicy.resolveDoctors(
        transaction,
        clinic,
        { serviceId: context.bookingDraft.serviceId },
      );
      const bookable = doctors.filter(
        (doctor) =>
          doctor.isBookable &&
          doctor.service !== null &&
          this.bookingReadiness.isReady(doctor, new Date()),
      );
      if (bookable.length > 0) {
        return {
          bookingHorizonDays: Math.max(
            ...bookable.map((doctor) => doctor.bookingHorizonDays),
          ),
          timezone: clinic.timezone,
        };
      }
    }
    return {
      bookingHorizonDays: clinic.defaultBookingHorizonDays,
      timezone: clinic.timezone,
    };
  }

  private clearQuote(context: ConversationContext): void {
    context.bookingDraft.quotedCurrency = null;
    context.bookingDraft.quotedDurationMinutes = null;
    context.bookingDraft.quotedFeeMinor = null;
  }

  private async bookingSelectionStatus(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<BookingSelectionStatus> {
    if (context.bookingDraft.serviceId === null) return 'SERVICE_UNAVAILABLE';
    const clinic = await this.bookingPolicy.loadClinic(
      transaction,
      conversation.clinicId,
    );
    if (clinic === null) return 'SERVICE_UNAVAILABLE';
    if (context.bookingDraft.doctorId === null) {
      const doctors = await this.bookingPolicy.resolveDoctors(
        transaction,
        clinic,
        { serviceId: context.bookingDraft.serviceId },
      );
      return doctors.some(
        (doctor) =>
          doctor.service !== null && this.bookingReadiness.isReady(doctor, now),
      )
        ? 'AVAILABLE'
        : 'SERVICE_UNAVAILABLE';
    }
    const doctor = await this.bookingPolicy.resolveDoctor(transaction, clinic, {
      doctorId: context.bookingDraft.doctorId,
      serviceId: context.bookingDraft.serviceId,
    });
    if (doctor?.isBookable !== true || doctor.service === null) {
      return 'DOCTOR_UNAVAILABLE';
    }
    return this.bookingReadiness.isReady(doctor, now)
      ? 'AVAILABLE'
      : 'DOCTOR_SCHEDULE_UNAVAILABLE';
  }

  private async recoverUnavailableSelection(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<BookingFlowResult | null> {
    const status = await this.bookingSelectionStatus(
      transaction,
      conversation,
      context,
      now,
    );
    if (status === 'AVAILABLE') return null;
    if (status === 'SERVICE_UNAVAILABLE') {
      return this.serviceUnavailable(transaction, conversation, context, now);
    }
    return this.doctorUnavailable(
      transaction,
      conversation,
      context,
      now,
      status === 'DOCTOR_SCHEDULE_UNAVAILABLE',
    );
  }

  private async serviceUnavailable(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<BookingFlowResult> {
    context.bookingDraft.date = null;
    context.bookingDraft.doctorId = null;
    context.bookingDraft.serviceId = null;
    context.bookingDraft.slotStart = null;
    this.clearQuote(context);
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: await this.servicePrompt(transaction, conversation, now, true),
      state: 'BOOK_SERVICE',
    };
  }

  private async doctorUnavailable(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    now: Date,
    scheduleUnavailable = false,
  ): Promise<BookingFlowResult> {
    if (context.bookingDraft.serviceId !== null) {
      const alternatives = await this.eligibleDoctors(
        transaction,
        conversation.clinicId,
        context.bookingDraft.serviceId,
        now,
      );
      if (alternatives.length === 0) {
        return this.serviceUnavailable(transaction, conversation, context, now);
      }
    }
    context.bookingDraft.date = null;
    context.bookingDraft.doctorId = null;
    context.bookingDraft.slotStart = null;
    this.clearQuote(context);
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: await this.doctorPrompt(
        transaction,
        conversation,
        context,
        now,
        true,
        scheduleUnavailable
          ? 'That doctor is not currently available for online booking. Please choose another doctor.'
          : undefined,
      ),
      state: 'BOOK_DOCTOR',
    };
  }

  private async refreshChangedQuote(
    transaction: Prisma.TransactionClient,
    conversation: BookingConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<BookingFlowResult> {
    const unavailable = await this.recoverUnavailableSelection(
      transaction,
      conversation,
      context,
      now,
    );
    if (unavailable !== null) return unavailable;
    const draft = context.bookingDraft;
    const slots = await this.slots(transaction, conversation, context);
    const selected = slots.find(
      (slot) =>
        slot.doctorId === draft.doctorId && slot.startAt === draft.slotStart,
    );
    if (selected === undefined) {
      draft.slotStart = null;
      this.clearQuote(context);
      return {
        context: this.touch(context, now),
        requestHandoff: false,
        response:
          slots.length === 0
            ? await this.datePrompt(
                transaction,
                conversation,
                context,
                now,
                false,
                'That slot is no longer available. Please choose another date.',
              )
            : this.slotPrompt(
                conversation,
                slots,
                now,
                false,
                'That slot is no longer available. Here are the next available times.',
              ),
        state: slots.length === 0 ? 'BOOK_DATE' : 'BOOK_SLOT',
      };
    }
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: await this.confirmPrompt(
        transaction,
        conversation,
        context,
        selected,
        now,
        true,
      ),
      state: 'BOOK_CONFIRM',
    };
  }

  private list(
    body: string,
    buttonText: string,
    rows: { description?: string; id: string; title: string }[],
  ): OutboundMessageContent {
    const sections = [{ rows: rows.slice(0, WHATSAPP_LIST_MAX_ROWS) }];
    return {
      action: { buttonText, sections, type: 'LIST' },
      body,
      type: 'INTERACTIVE',
    };
  }

  private interaction(
    content: ProviderInboundContent,
    conversation: BookingConversation,
    now: Date,
  ): DecodedInteraction | null {
    if (content.type !== 'BUTTON_REPLY' && content.type !== 'LIST_REPLY') {
      return null;
    }
    return this.payloadCodec.decode(content.id, {
      clinicId: conversation.clinicId,
      conversationId: conversation.id,
      now,
    });
  }

  private token(
    conversation: BookingConversation,
    now: Date,
    action: string,
    entityId?: string,
    value?: string,
  ): string {
    return this.payloadCodec.encode({
      action,
      clinicId: conversation.clinicId,
      conversationId: conversation.id,
      ...(entityId === undefined ? {} : { entityId }),
      expiresAt: new Date(now.getTime() + 30 * 60_000),
      ...(value === undefined ? {} : { value }),
    });
  }

  private touch(context: ConversationContext, now: Date): ConversationContext {
    context.stateUpdatedAt = now.toISOString();
    return context;
  }

  private invalidSelection(
    state: ConversationState,
    context: ConversationContext,
    response: OutboundMessageContent,
    now: Date,
  ): BookingFlowResult {
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response,
      state,
    };
  }
}

type DecodedInteraction = NonNullable<
  ReturnType<InteractionPayloadCodec['decode']>
>;

type QueueAvailabilitySession = TokenQueueAvailability['sessions'][number];

function clip(value: string, maximum: number): string {
  const trimmed = value.trim();
  return trimmed.length <= maximum
    ? trimmed
    : `${trimmed.slice(0, maximum - 1)}…`;
}

function domainCode(error: unknown): string | null {
  if (!(error instanceof HttpException)) return null;
  const response = error.getResponse();
  return typeof response === 'object' && 'code' in response
    ? String(response.code)
    : null;
}
