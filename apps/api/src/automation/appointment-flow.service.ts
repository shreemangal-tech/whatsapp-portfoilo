import { HttpException, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

import type { AvailabilitySlot } from '@clinic/contracts';
import type { Prisma } from '@clinic/database';

import { AppointmentsService } from '../appointments/appointments.service.js';
import { AvailabilityService } from '../availability/availability.service.js';
import { EffectiveBookingPolicyService } from '../booking-rules/effective-booking-policy.service.js';
import { EffectiveBookingReadinessService } from '../booking-rules/effective-booking-readiness.service.js';
import { AppointmentNotificationStager } from '../patient-portal/appointment-notification-stager.service.js';
import {
  type OutboundMessageContent,
  WHATSAPP_LIST_MAX_ROWS,
} from '../whatsapp/outbound/outbound-message.types.js';
import type { ProviderInboundContent } from '../whatsapp/provider/messaging-provider.js';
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
  paginateWindow,
  previousPageOffset,
} from './paginated-list.js';

interface PatientConversation {
  clinicId: string;
  id: string;
  patientId: string;
}

export interface AppointmentFlowResult extends StateMachineResult {
  response?: OutboundMessageContent;
}

@Injectable()
export class AppointmentFlowService {
  constructor(
    private readonly appointments: AppointmentsService,
    private readonly availability: AvailabilityService,
    private readonly codec: InteractionPayloadCodec,
    private readonly bookingPolicy: EffectiveBookingPolicyService,
    private readonly bookingReadiness: EffectiveBookingReadinessService,
    private readonly notifications: AppointmentNotificationStager,
  ) {}

  async advance(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    content: ProviderInboundContent,
    previousState: ConversationState,
    base: AppointmentFlowResult,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    if (previousState === 'ROOT_MENU' && base.state === 'MY_APPOINTMENTS') {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        base.context,
        now,
      );
    }
    if (!appointmentStates.has(previousState)) return base;
    const payload = this.interaction(content, conversation, now);
    if (payload === null) return base;

    if (
      previousState === 'MY_APPOINTMENTS' &&
      payload.action === 'apt:select:page'
    ) {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        base.context,
        now,
        false,
        pageOffset(payload.value),
      );
    }
    if (
      previousState === 'RESCHEDULE_DATE' &&
      payload.action === 'apt:date:page'
    ) {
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
    if (
      previousState === 'RESCHEDULE_SLOT' &&
      payload.action === 'apt:slot:page'
    ) {
      const appointment = await this.selectedAppointment(
        transaction,
        conversation,
        base.context,
        now,
      );
      if (appointment === null) {
        return this.appointmentsPrompt(
          transaction,
          conversation,
          base.context,
          now,
          true,
        );
      }
      return {
        ...base,
        response: this.slotPrompt(
          conversation,
          await this.slots(conversation, appointment, base.context),
          now,
          false,
          undefined,
          pageOffset(payload.value),
        ),
      };
    }

    if (
      previousState === 'MY_APPOINTMENTS' &&
      payload.action === 'apt:select'
    ) {
      return this.selectAppointment(
        transaction,
        conversation,
        base.context,
        payload,
        now,
      );
    }
    if (previousState === 'APPOINTMENT_ACTION') {
      if (payload.action === 'apt:portal') {
        return this.sendPortalLink(
          transaction,
          conversation,
          base.context,
          now,
        );
      }
      if (payload.action === 'apt:reschedule') {
        return {
          context: this.touch(base.context, now),
          requestHandoff: false,
          response: await this.datePrompt(
            transaction,
            conversation,
            base.context,
            now,
          ),
          state: 'RESCHEDULE_DATE',
        };
      }
      if (payload.action === 'apt:cancel') {
        return this.cancelPrompt(transaction, conversation, base.context, now);
      }
    }
    if (previousState === 'RESCHEDULE_DATE' && payload.action === 'apt:date') {
      return this.selectDate(
        transaction,
        conversation,
        base.context,
        payload,
        now,
      );
    }
    if (previousState === 'RESCHEDULE_SLOT' && payload.action === 'apt:slot') {
      return this.selectSlot(
        transaction,
        conversation,
        base.context,
        payload,
        now,
      );
    }
    if (
      previousState === 'RESCHEDULE_CONFIRM' &&
      payload.action === 'apt:reschedule:confirm'
    ) {
      return this.confirmReschedule(
        transaction,
        conversation,
        base.context,
        now,
      );
    }
    if (
      previousState === 'CANCEL_CONFIRM' &&
      payload.action === 'apt:cancel:confirm'
    ) {
      return this.confirmCancel(transaction, conversation, base.context, now);
    }
    return base;
  }

  private async appointmentsPrompt(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    now: Date,
    invalid = false,
    offset = 0,
  ): Promise<AppointmentFlowResult> {
    const where: Prisma.AppointmentWhereInput = {
      clinicId: conversation.clinicId,
      patientId: conversation.patientId,
      startAt: { gt: now },
      status: { in: ['CONFIRMED', 'HELD'] },
    };
    const total = await transaction.appointment.count({ where });
    if (total === 0) {
      return {
        context: createConversationContext(now),
        requestHandoff: false,
        response: {
          text: 'You do not have any upcoming appointments with this clinic.',
          type: 'TEXT',
        },
        state: 'ROOT_MENU',
      };
    }
    const safeOffset = offset < total ? offset : 0;
    const appointments = await transaction.appointment.findMany({
      include: { doctor: true, service: true },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      skip: safeOffset,
      take: WHATSAPP_LIST_MAX_ROWS,
      where,
    });
    const page = paginateWindow(appointments, safeOffset, total);
    context.selectedAppointmentId = null;
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: this.list(
        invalid
          ? 'That appointment is no longer available. Please choose again.'
          : 'Choose an upcoming appointment.',
        'My appointments',
        [
          ...page.items.map((appointment) => {
            const local = DateTime.fromJSDate(appointment.startAt, {
              zone: appointment.timezone,
            });
            return {
              description: clip(appointment.doctor.name, 72),
              id: this.token(conversation, now, 'apt:select', appointment.id),
              title: clip(local.toFormat('dd LLL, hh:mm a'), 24),
            };
          }),
          ...(page.previousOffset === null
            ? []
            : [
                {
                  description: 'Show earlier appointments',
                  id: this.token(
                    conversation,
                    now,
                    'apt:select:page',
                    undefined,
                    String(page.previousOffset),
                  ),
                  title: 'Previous appointments',
                },
              ]),
          ...(page.nextOffset !== null
            ? [
                {
                  description: 'Show later appointments',
                  id: this.token(
                    conversation,
                    now,
                    'apt:select:page',
                    undefined,
                    String(page.nextOffset),
                  ),
                  title: 'More appointments',
                },
              ]
            : []),
        ],
      ),
      state: 'MY_APPOINTMENTS',
    };
  }

  private async selectAppointment(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    payload: DecodedInteraction,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const appointment = await this.ownedAppointment(
      transaction,
      conversation,
      payload.entityId,
      now,
    );
    if (appointment === null) {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        context,
        now,
        true,
      );
    }
    context.selectedAppointmentId = appointment.id;
    context.bookingDraft = {
      date: null,
      doctorId: appointment.doctorId,
      quotedCurrency: null,
      quotedDurationMinutes: null,
      quotedFeeMinor: null,
      queueSessionId: null,
      serviceId: appointment.serviceId,
      slotStart: null,
    };
    const presentation = this.appointmentPresentation(appointment);
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: {
        action: {
          buttons: [
            {
              id: this.token(conversation, now, 'apt:portal'),
              title: 'Appointment link',
            },
            ...(appointment.bookingMode === 'TIME_SLOT'
              ? [
                  {
                    id: this.token(conversation, now, 'apt:reschedule'),
                    title: 'Reschedule',
                  },
                ]
              : []),
            {
              id: this.token(conversation, now, 'apt:cancel'),
              title: 'Cancel appointment',
            },
          ],
          type: 'BUTTONS',
        },
        body: `Reference: ${appointment.bookingReference}\nDoctor: ${appointment.doctor.name}\n${presentation.detail}\n\nWhat would you like to do?`,
        type: 'INTERACTIVE',
      },
      state: 'APPOINTMENT_ACTION',
    };
  }

  private async sendPortalLink(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const appointment = await this.selectedAppointment(
      transaction,
      conversation,
      context,
      now,
    );
    if (appointment === null) {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        context,
        now,
        true,
      );
    }
    const notificationId = await this.notifications.stageInTransaction(
      transaction,
      conversation.clinicId,
      appointment.id,
      { actorType: 'SYSTEM' },
    );
    return {
      context: createConversationContext(now),
      requestHandoff: false,
      response: {
        deliveryMode: 'TEXT',
        notificationId,
        type: 'APPOINTMENT_CONFIRMATION',
      },
      state: 'ROOT_MENU',
    };
  }

  private async selectDate(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    payload: DecodedInteraction,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const appointment = await this.selectedAppointment(
      transaction,
      conversation,
      context,
      now,
    );
    if (appointment === null) {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        context,
        now,
        true,
      );
    }
    const window = await this.bookingWindow(transaction, conversation, context);
    const date = DateTime.fromISO(payload.value ?? '', {
      zone: window.timezone,
    }).startOf('day');
    const today = DateTime.fromJSDate(now, { zone: window.timezone }).startOf(
      'day',
    );
    if (
      !date.isValid ||
      date < today ||
      date > today.plus({ days: window.bookingHorizonDays })
    ) {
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
        state: 'RESCHEDULE_DATE',
      };
    }
    context.bookingDraft.date = date.toISODate();
    context.bookingDraft.slotStart = null;
    const slots = await this.slots(conversation, appointment, context);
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
          'No times are available on that date. Please choose another date.',
        ),
        state: 'RESCHEDULE_DATE',
      };
    }
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: this.slotPrompt(conversation, slots, now),
      state: 'RESCHEDULE_SLOT',
    };
  }

  private async selectSlot(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    payload: DecodedInteraction,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const appointment = await this.selectedAppointment(
      transaction,
      conversation,
      context,
      now,
    );
    if (appointment === null) {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        context,
        now,
        true,
      );
    }
    const slots = await this.slots(conversation, appointment, context);
    const selected = slots.find(
      (slot) =>
        slot.doctorId === payload.entityId && slot.startAt === payload.value,
    );
    if (selected === undefined) {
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
                'Those times are no longer available. Please choose another date.',
              )
            : this.slotPrompt(conversation, slots, now, true),
        state: slots.length === 0 ? 'RESCHEDULE_DATE' : 'RESCHEDULE_SLOT',
      };
    }
    context.bookingDraft.slotStart = selected.startAt;
    const local = DateTime.fromISO(selected.startAt, {
      zone: selected.timezone,
    });
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: {
        action: {
          buttons: [
            {
              id: this.token(conversation, now, 'apt:reschedule:confirm'),
              title: 'Confirm change',
            },
          ],
          type: 'BUTTONS',
        },
        body: `Confirm the new appointment time:\n\n${local.toFormat('ccc, dd LLL yyyy')} at ${local.toFormat('hh:mm a')}\nDuration: ${String(selected.durationMinutes)} minutes\n\nYour existing appointment fee will not change.`,
        type: 'INTERACTIVE',
      },
      state: 'RESCHEDULE_CONFIRM',
    };
  }

  private async confirmReschedule(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const appointmentId = context.selectedAppointmentId;
    const slotStart = context.bookingDraft.slotStart;
    if (appointmentId === null || slotStart === null) {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        context,
        now,
        true,
      );
    }
    try {
      const appointment =
        await this.appointments.rescheduleForPatientInTransaction(
          transaction,
          conversation.clinicId,
          conversation.patientId,
          appointmentId,
          { startAt: slotStart },
        );
      const local = DateTime.fromISO(appointment.startAt, {
        zone: appointment.timezone,
      });
      return {
        context: createConversationContext(now),
        requestHandoff: false,
        response: {
          text: `Your appointment has been rescheduled.\n\nReference: ${appointment.bookingReference}\nNew date: ${local.toFormat('ccc, dd LLL yyyy')}\nNew time: ${local.toFormat('hh:mm a')}`,
          type: 'TEXT',
        },
        state: 'ROOT_MENU',
      };
    } catch (error: unknown) {
      const code = domainCode(error);
      if (selfServiceDomainCodes.has(code ?? '')) {
        return {
          context: createConversationContext(now),
          requestHandoff: false,
          response: this.selfServiceUnavailable(),
          state: 'ROOT_MENU',
        };
      }
      if (code !== 'SLOT_UNAVAILABLE') throw error;
      context.bookingDraft.slotStart = null;
      const appointment = await this.selectedAppointment(
        transaction,
        conversation,
        context,
        now,
      );
      if (appointment === null) {
        return this.appointmentsPrompt(
          transaction,
          conversation,
          context,
          now,
          true,
        );
      }
      const slots = await this.slots(conversation, appointment, context);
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
                'That time was just booked. Please choose another date.',
              )
            : this.slotPrompt(
                conversation,
                slots,
                now,
                false,
                'That time was just booked. Choose another available time.',
              ),
        state: slots.length === 0 ? 'RESCHEDULE_DATE' : 'RESCHEDULE_SLOT',
      };
    }
  }

  private async cancelPrompt(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    const appointment = await this.selectedAppointment(
      transaction,
      conversation,
      context,
      now,
    );
    if (appointment === null) {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        context,
        now,
        true,
      );
    }
    return {
      context: this.touch(context, now),
      requestHandoff: false,
      response: {
        action: {
          buttons: [
            {
              id: this.token(conversation, now, 'apt:cancel:confirm'),
              title: 'Confirm cancel',
            },
          ],
          type: 'BUTTONS',
        },
        body: `Cancel appointment ${appointment.bookingReference}? This action cannot be undone.`,
        type: 'INTERACTIVE',
      },
      state: 'CANCEL_CONFIRM',
    };
  }

  private async confirmCancel(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    now: Date,
  ): Promise<AppointmentFlowResult> {
    if (context.selectedAppointmentId === null) {
      return this.appointmentsPrompt(
        transaction,
        conversation,
        context,
        now,
        true,
      );
    }
    let appointment;
    try {
      appointment = await this.appointments.cancelForPatientInTransaction(
        transaction,
        conversation.clinicId,
        conversation.patientId,
        context.selectedAppointmentId,
        { reason: 'Cancelled by patient via WhatsApp' },
      );
    } catch (error: unknown) {
      if (!selfServiceDomainCodes.has(domainCode(error) ?? '')) throw error;
      return {
        context: createConversationContext(now),
        requestHandoff: false,
        response: this.selfServiceUnavailable(),
        state: 'ROOT_MENU',
      };
    }
    return {
      context: createConversationContext(now),
      requestHandoff: false,
      response: {
        text: `Appointment ${appointment.bookingReference} has been cancelled.`,
        type: 'TEXT',
      },
      state: 'ROOT_MENU',
    };
  }

  private async bookingWindow(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
  ) {
    const clinic = await this.bookingPolicy.loadClinic(
      transaction,
      conversation.clinicId,
    );
    if (clinic === null) throw new Error('APPOINTMENT_CLINIC_NOT_FOUND');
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
      if (doctor !== null) {
        return {
          bookingHorizonDays: doctor.bookingHorizonDays,
          timezone: clinic.timezone,
        };
      }
    }
    return {
      bookingHorizonDays: clinic.defaultBookingHorizonDays,
      timezone: clinic.timezone,
    };
  }

  private async datePrompt(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    now: Date,
    invalid = false,
    body?: string,
    offset = 0,
  ): Promise<OutboundMessageContent> {
    const appointment = await this.selectedAppointment(
      transaction,
      conversation,
      context,
      now,
    );
    if (appointment === null) {
      return this.selfServiceUnavailable();
    }
    if (
      appointment.serviceId === null ||
      !(await this.canReschedule(transaction, conversation, appointment, now))
    ) {
      return this.selfServiceUnavailable();
    }
    const result = await this.availability.availableDates(
      conversation.clinicId,
      {
        doctorId: appointment.doctorId,
        excludeAppointmentId: appointment.id,
        limit:
          offset > 0 ? WHATSAPP_LIST_MAX_ROWS - 2 : WHATSAPP_LIST_MAX_ROWS - 1,
        offset,
        serviceId: appointment.serviceId,
      },
      now,
    );
    if (result.dates.length === 0 && offset > 0) {
      return this.datePrompt(transaction, conversation, context, now, true);
    }
    if (result.dates.length === 0) {
      return {
        text: 'No online appointments are currently available. Please talk to reception.',
        type: 'TEXT',
      };
    }
    const rows = result.dates.map((value) => {
      const date = DateTime.fromISO(value, { zone: result.timezone });
      return {
        description: value,
        id: this.token(conversation, now, 'apt:date', undefined, value),
        title: clip(date.toFormat('ccc, dd LLL'), 24),
      };
    });
    if (result.hasMore) {
      rows.push({
        description: 'Show the next available dates',
        id: this.token(
          conversation,
          now,
          'apt:date:page',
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
          'apt:date:page',
          undefined,
          String(previousPageOffset(offset)),
        ),
        title: 'Previous dates',
      });
    }
    return this.list(
      body ??
        (invalid
          ? 'That date cannot be used. Please choose again.'
          : 'Choose a new appointment date.'),
      'Choose new date',
      rows,
    );
  }

  private slotPrompt(
    conversation: PatientConversation,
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
          : 'Choose a new appointment time.'),
      'Choose new time',
      [
        ...page.items.map((slot) => ({
          description: `${String(slot.durationMinutes)} minutes`,
          id: this.token(
            conversation,
            now,
            'apt:slot',
            slot.doctorId,
            slot.startAt,
          ),
          title: DateTime.fromISO(slot.startAt, {
            zone: slot.timezone,
          }).toFormat('hh:mm a'),
        })),
        ...(page.previousOffset === null
          ? []
          : [
              {
                description: 'Show the previous available times',
                id: this.token(
                  conversation,
                  now,
                  'apt:slot:page',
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
                  'apt:slot:page',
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

  private async slots(
    conversation: PatientConversation,
    appointment: OwnedAppointment,
    context: ConversationContext,
  ): Promise<AvailabilitySlot[]> {
    if (context.bookingDraft.date === null) return [];
    const result = await this.availability.get(
      conversation.clinicId,
      {
        date: context.bookingDraft.date,
        doctorId: appointment.doctorId,
        ...(appointment.serviceId === null
          ? {}
          : { serviceId: appointment.serviceId }),
      },
      { excludeAppointmentId: appointment.id },
    );
    return result.slots.filter(
      (slot) => slot.startAt !== appointment.startAt.toISOString(),
    );
  }

  private selectedAppointment(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    context: ConversationContext,
    now: Date,
  ) {
    return this.ownedAppointment(
      transaction,
      conversation,
      context.selectedAppointmentId ?? undefined,
      now,
    );
  }

  private async canReschedule(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    appointment: OwnedAppointment,
    now: Date,
  ): Promise<boolean> {
    if (appointment.serviceId === null) return false;
    const clinic = await this.bookingPolicy.loadClinic(
      transaction,
      conversation.clinicId,
    );
    if (clinic === null) return false;
    const candidate = await this.bookingPolicy.resolveDoctor(
      transaction,
      clinic,
      { doctorId: appointment.doctorId, serviceId: appointment.serviceId },
    );
    return candidate !== null && this.bookingReadiness.isReady(candidate, now);
  }

  private selfServiceUnavailable(): OutboundMessageContent {
    return {
      text: 'This appointment can no longer be changed online. Please talk to reception.',
      type: 'TEXT',
    };
  }

  private ownedAppointment(
    transaction: Prisma.TransactionClient,
    conversation: PatientConversation,
    appointmentId: string | undefined,
    now: Date,
  ) {
    if (appointmentId === undefined) return Promise.resolve(null);
    return transaction.appointment.findFirst({
      include: {
        doctor: true,
        service: true,
        tokenQueueEntry: { include: { queueSession: true } },
      },
      where: {
        clinicId: conversation.clinicId,
        id: appointmentId,
        patientId: conversation.patientId,
        OR: [
          { bookingMode: 'TIME_SLOT', startAt: { gt: now } },
          {
            bookingMode: 'TOKEN_QUEUE',
            tokenQueueEntry: {
              is: { queueSession: { endsAt: { gt: now } } },
            },
          },
        ],
        status: { in: ['CONFIRMED', 'HELD'] },
      },
    });
  }

  private appointmentPresentation(appointment: {
    bookingMode: 'TIME_SLOT' | 'TOKEN_QUEUE';
    startAt: Date;
    timezone: string;
    tokenQueueEntry: {
      tokenNumber: number;
      queueSession: { endsAt: Date; startsAt: Date; timezone: string };
    } | null;
  }): { detail: string; listTitle: string } {
    if (
      appointment.bookingMode === 'TOKEN_QUEUE' &&
      appointment.tokenQueueEntry !== null
    ) {
      const session = appointment.tokenQueueEntry.queueSession;
      const start = DateTime.fromJSDate(session.startsAt, {
        zone: session.timezone,
      });
      const end = DateTime.fromJSDate(session.endsAt, {
        zone: session.timezone,
      });
      return {
        detail: `Date: ${start.toFormat('ccc, dd LLL yyyy')}\nQueue session: ${start.toFormat('hh:mm a')}–${end.toFormat('hh:mm a')}\nToken: #${String(appointment.tokenQueueEntry.tokenNumber)}`,
        listTitle: `${start.toFormat('dd LLL')}, token ${String(appointment.tokenQueueEntry.tokenNumber)}`,
      };
    }
    const local = DateTime.fromJSDate(appointment.startAt, {
      zone: appointment.timezone,
    });
    return {
      detail: `Date: ${local.toFormat('ccc, dd LLL yyyy')}\nTime: ${local.toFormat('hh:mm a')}`,
      listTitle: local.toFormat('dd LLL, hh:mm a'),
    };
  }

  private interaction(
    content: ProviderInboundContent,
    conversation: PatientConversation,
    now: Date,
  ): DecodedInteraction | null {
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
    conversation: PatientConversation,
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

  private touch(context: ConversationContext, now: Date) {
    context.stateUpdatedAt = now.toISOString();
    return context;
  }
}

const appointmentStates = new Set<ConversationState>([
  'MY_APPOINTMENTS',
  'APPOINTMENT_ACTION',
  'RESCHEDULE_DATE',
  'RESCHEDULE_SLOT',
  'RESCHEDULE_CONFIRM',
  'CANCEL_CONFIRM',
]);

const selfServiceDomainCodes = new Set([
  'APPOINTMENT_SELF_SERVICE_WINDOW_CLOSED',
  'INVALID_APPOINTMENT_TRANSITION',
  'RESOURCE_NOT_FOUND',
]);

type DecodedInteraction = NonNullable<
  ReturnType<InteractionPayloadCodec['decode']>
>;

type OwnedAppointment = Prisma.AppointmentGetPayload<{
  include: { doctor: true; service: true };
}>;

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
