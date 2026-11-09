import { createHash } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { DateTime } from 'luxon';
import { bookingReady } from '@clinic/scheduling';
import { z } from 'zod';
import {
  createConversationContext,
  canRescheduleAppointment,
  entitlementDenial,
} from '@clinic/contracts';
import { parseStoredProviderEvent } from '@clinic/whatsapp';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebasePatientAppointmentPlans } from '../appointments/patient-appointment-plans.js';
import { AppointmentReader } from '../appointments/appointment-reader.js';
import {
  appointmentMissing,
  type NativeAppointment,
} from '../appointments/appointment-records.js';
import { FirebaseAvailabilityService } from '../scheduling/availability.service.js';
import { loadNativeCatalog } from '../catalog/catalog-reader.js';
import { QueueSessions } from '../token-queue/queue-sessions.js';
import { BackendError } from '../errors.js';
import type { WorkflowState } from './workflow-grants.js';
import type {
  WorkflowPrompts,
  WorkflowInput,
  WorkflowPlan,
  WorkflowChoice,
} from './workflow-prompts.js';

type Presented = Awaited<ReturnType<AppointmentReader['serialize']>>;
const cursorSchema = z.tuple([z.enum(['N', 'P']), z.iso.datetime(), z.uuid()]);
const version = (row: NativeAppointment, shown: Presented) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        row.id,
        row.patientId,
        row.doctorId,
        row.serviceId,
        row.bookingMode,
        row.startAt,
        row.endAt,
        row.timezone,
        row.feeMinor,
        row.currency,
        row.status,
        row.updatedAt,
        shown.tokenQueue,
      ]),
    )
    .digest('hex');

/** Patient appointment decisions remain inside the verified executor's conditional transaction. */
export class FirebaseAppointmentWorkflow {
  private readonly availability: FirebaseAvailabilityService;
  private readonly sessions: QueueSessions;
  constructor(
    readonly db: Firestore,
    access: FirebaseAccessService,
    readonly plans: FirebasePatientAppointmentPlans,
    readonly prompts: WorkflowPrompts,
    readonly now = () => new Date(),
  ) {
    this.availability = new FirebaseAvailabilityService(db, access, now);
    this.sessions = new QueueSessions(db, now);
  }
  private root(state: WorkflowState, body?: string) {
    return this.prompts.root(state, body, [
      {
        title: 'My appointments',
        action: this.prompts.grants.action('MY_APPOINTMENTS'),
      },
    ]);
  }
  async prepare(
    tx: ConditionalTransaction,
    input: WorkflowInput,
    current: WorkflowState,
  ): Promise<WorkflowPlan> {
    await this.plans.entitlements.assertFeatures(tx, input.job.clinicId, [
      'appointments',
    ]);
    const state = structuredClone(current),
      cid = input.job.clinicId;
    const event = parseStoredProviderEvent(input.inbound.providerPayloadJson);
    if (event.type !== 'INBOUND_MESSAGE')
      throw new Error('WORKFLOW_INPUT_INCONSISTENT');
    const text =
      event.content.type === 'TEXT'
        ? event.content.text
            .trim()
            .toLocaleLowerCase('en-US')
            .replace(/\s+/g, ' ')
        : null;
    const action =
      event.content.type === 'LIST_REPLY' ||
      event.content.type === 'BUTTON_REPLY'
        ? this.prompts.grants.decode(state, event.content.id, this.now())
        : null;
    const invalid = (): WorkflowPlan => ({
      state,
      response: {
        type: 'TEXT',
        text: 'Use a choice from the current menu, or type menu to start again.',
      },
      apply: () => undefined,
    });
    if (
      !action &&
      text !== 'back' &&
      !(
        state.state === 'ROOT_MENU' &&
        ['my appointment', 'my appointments'].includes(text ?? '')
      )
    )
      return invalid();
    const gate = this.db.doc('clinics/' + cid);
    await tx.get(gate);
    const reader = new AppointmentReader(this.db, tx, cid);
    const owned = async (id: string) => {
      const row = await reader.load(z.uuid().parse(id));
      if (row.patientId !== input.patient.id) throw appointmentMissing();
      return row;
    };
    const eligible = (row: NativeAppointment) =>
      canRescheduleAppointment(row.status) &&
      row.startAt > this.now().toISOString();
    const list = async (notice = 'Choose an upcoming appointment.') => {
      const base = this.db
        .collection(`${gate.path}/appointments`)
        .where('patientId', '==', input.patient.id)
        .where('status', 'in', ['HELD', 'CONFIRMED'])
        .where('startAt', '>', this.now().toISOString())
        .orderBy('startAt')
        .orderBy(FieldPath.documentId());
      let query = base.limit(8);
      if (action?.action === 'PAGE' && action.value) {
        const cursor = cursorSchema.parse(action.value.split('|'));
        query =
          cursor[0] === 'N'
            ? base.startAfter(cursor[1], cursor[2]).limit(8)
            : base.endBefore(cursor[1], cursor[2]).limitToLast(8);
      }
      const page = await tx.query(query, gate);
      if (page.empty)
        return this.root(
          state,
          'You do not have any upcoming appointments on this page.',
        );
      const rows: { row: NativeAppointment; shown: Presented }[] = [];
      for (const doc of page.docs) {
        const row = reader.parse(doc.id, doc.data());
        if (row.patientId !== input.patient.id) throw appointmentMissing();
        rows.push({ row, shown: await reader.serialize(row) });
      }
      const first = rows[0],
        last = rows.at(-1);
      if (!first || !last) throw new Error('WORKFLOW_APPOINTMENT_PAGE_EMPTY');
      const before = await tx.count(
        base.endBefore(first.row.startAt, first.row.id),
        gate,
      );
      const after = await tx.count(
        base.startAfter(last.row.startAt, last.row.id),
        gate,
      );
      const choices: WorkflowChoice[] = rows.map(({ row, shown }) => ({
        title:
          row.bookingMode === 'TOKEN_QUEUE' && shown.tokenQueue
            ? DateTime.fromISO(shown.tokenQueue.session.startsAt)
                .setZone(shown.tokenQueue.session.timezone)
                .toFormat('dd LLL') +
              ', token ' +
              String(shown.tokenQueue.tokenNumber)
            : DateTime.fromISO(row.startAt)
                .setZone(row.timezone)
                .toFormat('dd LLL, HH:mm'),
        description: shown.doctor.name,
        action: this.prompts.grants.action('APPOINTMENT', row.id),
      }));
      if (before)
        choices.push({
          title: 'Previous',
          action: this.prompts.grants.action(
            'PAGE',
            ['P', first.row.startAt, first.row.id].join('|'),
          ),
        });
      if (after)
        choices.push({
          title: 'More',
          action: this.prompts.grants.action(
            'PAGE',
            ['N', last.row.startAt, last.row.id].join('|'),
          ),
        });
      state.state = 'MY_APPOINTMENTS';
      state.context = createConversationContext(this.now());
      state.selectedAppointmentVersion = null;
      return this.prompts.render(state, notice, choices);
    };
    if (
      (state.state === 'ROOT_MENU' &&
        (action?.action === 'MY_APPOINTMENTS' ||
          text === 'my appointment' ||
          text === 'my appointments')) ||
      (state.state === 'MY_APPOINTMENTS' && action?.action === 'PAGE')
    )
      return list();
    if (state.state === 'MY_APPOINTMENTS' && text === 'back')
      return this.root(state);
    if (state.state === 'APPOINTMENT_ACTION' && text === 'back') return list();
    const id =
      state.state === 'MY_APPOINTMENTS' && action?.action === 'APPOINTMENT'
        ? action.value
        : state.context.selectedAppointmentId;
    if (!id) return invalid();
    let row: NativeAppointment;
    try {
      row = await owned(id);
    } catch (error) {
      if (
        error instanceof BackendError &&
        error.code === 'APPOINTMENT_NOT_FOUND'
      )
        return list('That appointment is no longer available. Choose again.');
      throw error;
    }
    if (!eligible(row))
      return list(
        'That appointment can no longer be changed online. Choose an upcoming appointment.',
      );
    const shown = await reader.serialize(row);
    const { view } = await loadNativeCatalog(this.db, tx, cid, this.now());
    const candidate = row.serviceId
      ? view.candidate(row.doctorId, row.serviceId)
      : null;
    const entitlement = await this.plans.entitlements.get(tx, cid);
    const canMove =
      candidate?.isBookable === true &&
      bookingReady(
        { ...candidate, durationMinutes: candidate.terms.durationMinutes },
        this.now(),
      ) &&
      candidate.bookingMode === row.bookingMode &&
      (row.bookingMode !== 'TOKEN_QUEUE' ||
        (shown.tokenQueue?.status === 'WAITING' &&
          entitlementDenial(
            entitlement,
            ['token_queue'],
            this.now().getTime(),
          ) === null));
    const draft = state.context.bookingDraft;
    const details = () => {
      const token = shown.tokenQueue;
      const date = DateTime.fromISO(
        token?.session.startsAt ?? row.startAt,
      ).setZone(token?.session.timezone ?? row.timezone);
      return `Reference: ${row.bookingReference}\nDoctor: ${shown.doctor.name}\n${date.toFormat('yyyy-MM-dd HH:mm')} (${token?.session.timezone ?? row.timezone})${token ? '–' + DateTime.fromISO(token.session.endsAt).setZone(token.session.timezone).toFormat('HH:mm') + '\nQueue token: ' + String(token.tokenNumber) : ''}`;
    };
    const actions = (notice = 'What would you like to do?') => {
      state.state = 'APPOINTMENT_ACTION';
      state.context = createConversationContext(this.now());
      state.context.selectedAppointmentId = row.id;
      state.context.bookingDraft.doctorId = row.doctorId;
      state.context.bookingDraft.serviceId = row.serviceId;
      state.selectedAppointmentVersion = version(row, shown);
      const choices: WorkflowChoice[] = [
        {
          title: 'Cancel appointment',
          action: this.prompts.grants.action('CANCEL'),
        },
        {
          title: 'Talk to Reception',
          action: this.prompts.grants.action('HANDOFF'),
        },
      ];
      if (canMove)
        choices.unshift({
          title: 'Reschedule',
          action: this.prompts.grants.action('MOVE'),
        });
      choices.push({
        title: 'Main menu',
        action: this.prompts.grants.action('ROOT'),
      });
      return this.prompts.render(state, `${notice}\n${details()}`, choices);
    };
    if (state.state === 'MY_APPOINTMENTS' && action?.action === 'APPOINTMENT')
      return actions();
    if (state.selectedAppointmentVersion !== version(row, shown))
      return actions(
        'The appointment details changed. Review them before choosing again.',
      );
    const offset =
      action?.action === 'PAGE'
        ? z.coerce.number().int().min(0).max(366).parse(action.value)
        : 0;
    const dates = async (notice = 'Choose a new appointment date.') => {
      if (!canMove || !row.serviceId)
        return actions(
          'Rescheduling is currently unavailable. Contact the clinic for help.',
        );
      const page = await this.availability.availableDatesWithin(tx, cid, {
        doctorId: row.doctorId,
        serviceId: row.serviceId,
        excludeAppointmentId: row.id,
        offset,
        limit: 8,
      });
      if (!page.dates.length)
        return actions('No online dates are currently available.');
      state.state = 'RESCHEDULE_DATE';
      draft.slotStart = null;
      draft.queueSessionId = null;
      return this.prompts.render(
        state,
        `${notice} Times use ${page.timezone}.`,
        this.prompts.page(
          page.dates.map((date) => ({
            title: date,
            action: this.prompts.grants.action('DATE', date),
          })),
          offset,
          offset + page.dates.length + (page.hasMore ? 1 : 0),
        ),
      );
    };
    const destinations = async () => {
      if (!canMove || !row.serviceId || !draft.date) return null;
      const capacity = await this.availability.within(
        tx,
        cid,
        { doctorId: row.doctorId, serviceId: row.serviceId, date: draft.date },
        { excludeAppointmentId: row.id },
      );
      const sessions =
        row.bookingMode === 'TOKEN_QUEUE'
          ? await this.sessions.prepare(tx, cid, row.doctorId, draft.date)
          : null;
      return {
        capacity,
        sessions,
        queue:
          sessions?.rows.filter(
            (session) =>
              session.id !== row.tokenQueueSessionId &&
              session.status === 'OPEN' &&
              capacity.slots.some(
                (slot) =>
                  slot.startAt >= session.startsAt &&
                  slot.endAt <= session.endsAt,
              ),
          ) ?? [],
      };
    };
    const slots = async (notice = 'Choose the new time or queue session.') => {
      const available = await destinations();
      if (!available) return dates();
      const choices: WorkflowChoice[] =
        row.bookingMode === 'TOKEN_QUEUE'
          ? available.queue.map((session) => ({
              title:
                DateTime.fromISO(session.startsAt)
                  .setZone(session.timezone)
                  .toFormat('HH:mm') +
                '–' +
                DateTime.fromISO(session.endsAt)
                  .setZone(session.timezone)
                  .toFormat('HH:mm'),
              action: this.prompts.grants.action('SESSION', session.id),
            }))
          : available.capacity.slots.map((slot) => ({
              title: DateTime.fromISO(slot.startAt)
                .setZone(available.capacity.timezone)
                .toFormat('HH:mm'),
              action: this.prompts.grants.action('SLOT', slot.startAt),
            }));
      if (!choices.length)
        return dates(
          'No destinations are available on that date. Choose another date.',
        );
      state.state = 'RESCHEDULE_SLOT';
      return this.prompts.render(
        state,
        `${notice} Times use ${available.capacity.timezone}.`,
        this.prompts.page(
          choices.slice(offset, offset + 8),
          offset,
          choices.length,
        ),
        available.sessions?.apply,
      );
    };
    const moveConfirmation = async (
      notice = 'Confirm the appointment change.',
    ) => {
      const available = await destinations();
      if (!available || !candidate) return dates();
      const session = draft.queueSessionId
        ? available.queue.find((item) => item.id === draft.queueSessionId)
        : null;
      const slot = draft.slotStart
        ? available.capacity.slots.find(
            (item) => item.startAt === draft.slotStart,
          )
        : null;
      if (row.bookingMode === 'TOKEN_QUEUE' ? !session : !slot)
        return slots(
          'That destination is no longer available. Choose another.',
        );
      draft.quotedCurrency = row.currency;
      draft.quotedFeeMinor = row.feeMinor;
      draft.quotedDurationMinutes = candidate.terms.durationMinutes;
      const local = DateTime.fromISO(
        session?.startsAt ?? slot?.startAt ?? '',
      ).setZone(available.capacity.timezone);
      state.state = 'RESCHEDULE_CONFIRM';
      return this.prompts.render(
        state,
        `${notice}\n${details()}\nNew: ${local.toFormat('yyyy-MM-dd HH:mm')} (${available.capacity.timezone})${session ? '–' + DateTime.fromISO(session.endsAt).setZone(session.timezone).toFormat('HH:mm') + '\nA new target queue token is allocated only on confirmation.' : ''}\nDuration: ${String(candidate.terms.durationMinutes)} minutes\nYour existing appointment fee will not change.`,
        [
          {
            title: 'Confirm change',
            action: this.prompts.grants.action('CONFIRM'),
          },
          { title: 'Main menu', action: this.prompts.grants.action('ROOT') },
        ],
      );
    };
    if (text === 'back') {
      if (state.state === 'RESCHEDULE_CONFIRM') return slots();
      if (state.state === 'RESCHEDULE_SLOT') return dates();
      return actions();
    }
    if (state.state === 'APPOINTMENT_ACTION' && action?.action === 'CANCEL') {
      state.state = 'CANCEL_CONFIRM';
      return this.prompts.render(
        state,
        `Cancel this appointment?\n${details()}`,
        [
          {
            title: 'Confirm cancellation',
            action: this.prompts.grants.action('CONFIRM'),
          },
          {
            title: 'Keep appointment',
            action: this.prompts.grants.action('APPOINTMENT', row.id),
          },
        ],
      );
    }
    if (state.state === 'CANCEL_CONFIRM' && action?.action === 'APPOINTMENT')
      return actions();
    if (state.state === 'APPOINTMENT_ACTION' && action?.action === 'MOVE')
      return dates();
    if (state.state === 'RESCHEDULE_DATE' && action?.action === 'PAGE')
      return dates();
    if (
      state.state === 'RESCHEDULE_DATE' &&
      action?.action === 'DATE' &&
      action.value
    ) {
      draft.date = action.value;
      return slots();
    }
    if (state.state === 'RESCHEDULE_SLOT' && action?.action === 'PAGE')
      return slots();
    if (
      state.state === 'RESCHEDULE_SLOT' &&
      action?.action === 'SLOT' &&
      action.value
    ) {
      draft.slotStart = action.value;
      draft.queueSessionId = null;
      return moveConfirmation();
    }
    if (
      state.state === 'RESCHEDULE_SLOT' &&
      action?.action === 'SESSION' &&
      action.value
    ) {
      draft.queueSessionId = action.value;
      draft.slotStart = null;
      return moveConfirmation();
    }
    try {
      if (state.state === 'CANCEL_CONFIRM' && action?.action === 'CONFIRM') {
        const plan = await this.plans.prepareCancel(tx, cid, input.job.id, {
          appointmentId: row.id,
        });
        return {
          ...this.root(
            state,
            `Your appointment has been cancelled. Reference: ${row.bookingReference}`,
          ),
          apply: plan.apply,
        };
      }
      if (
        state.state === 'RESCHEDULE_CONFIRM' &&
        action?.action === 'CONFIRM'
      ) {
        if (!canMove) return actions('Rescheduling is currently unavailable.');
        if (
          draft.quotedDurationMinutes !== candidate.terms.durationMinutes ||
          draft.quotedFeeMinor !== row.feeMinor ||
          draft.quotedCurrency !== row.currency
        )
          return await moveConfirmation(
            'The appointment details changed. Confirm the updated details.',
          );
        const plan =
          row.bookingMode === 'TOKEN_QUEUE'
            ? await this.plans.prepareQueueMove(tx, cid, input.job.id, {
                appointmentId: row.id,
                queueSessionId: draft.queueSessionId,
              })
            : await this.plans.prepareMove(tx, cid, input.job.id, {
                appointmentId: row.id,
                startAt: draft.slotStart,
              });
        const updated = plan.appointment;
        const local = DateTime.fromISO(
          updated.tokenQueue?.session.startsAt ?? updated.startAt,
        ).setZone(updated.tokenQueue?.session.timezone ?? updated.timezone);
        return {
          ...this.root(
            state,
            `Your appointment has been rescheduled. Reference: ${row.bookingReference}\nNew: ${local.toFormat('yyyy-MM-dd HH:mm')} (${updated.tokenQueue?.session.timezone ?? updated.timezone})${updated.tokenQueue ? '\nNew queue token: ' + String(updated.tokenQueue.tokenNumber) : ''}`,
          ),
          apply: plan.apply,
        };
      }
    } catch (error) {
      if (!(error instanceof BackendError)) throw error;
      if (
        [
          'SLOT_UNAVAILABLE',
          'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
          'TOKEN_QUEUE_CLOSED',
        ].includes(error.code)
      )
        return slots('That destination is no longer available. Choose again.');
      if (
        [
          'APPOINTMENT_NOT_FOUND',
          'APPOINTMENT_SELF_SERVICE_WINDOW_CLOSED',
          'INVALID_APPOINTMENT_TRANSITION',
          'INVALID_TOKEN_QUEUE_TRANSITION',
        ].includes(error.code)
      )
        return list('This appointment can no longer be changed online.');
      if (
        [
          'RESOURCE_NOT_FOUND',
          'TOKEN_QUEUE_ACTION_REQUIRED',
          'TOKEN_QUEUE_RESOURCE_NOT_FOUND',
        ].includes(error.code)
      )
        return actions('Rescheduling is currently unavailable.');
      throw error;
    }
    return invalid();
  }
}
