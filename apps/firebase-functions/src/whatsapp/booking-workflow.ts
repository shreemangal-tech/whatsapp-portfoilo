import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { DateTime } from 'luxon';
import {
  businessProfileSchema,
  createConversationContext,
} from '@clinic/contracts';
import { bookingReady } from '@clinic/scheduling';
import { parseStoredProviderEvent, formatMoney } from '@clinic/whatsapp';
import { FirebaseAvailabilityService } from '../scheduling/availability.service.js';
import type { FirebasePatientAppointmentPlans } from '../appointments/patient-appointment-plans.js';
import type { FirebaseAccessService } from '../identity/access.service.js';
import type { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { loadNativeCatalog } from '../catalog/catalog-reader.js';
import { QueueSessions } from '../token-queue/queue-sessions.js';
import { BackendError } from '../errors.js';
import type { WorkflowGrants, WorkflowState } from './workflow-grants.js';
import {
  WorkflowPrompts,
  workflowClip as short,
  type WorkflowInput as Input,
  type WorkflowChoice as Choice,
  type WorkflowPlan as Result,
} from './workflow-prompts.js';

/** Real booking flow; the conversation coordinator handles root/appointment/handoff routing. */
export class FirebaseBookingWorkflow {
  private readonly availability: FirebaseAvailabilityService;
  private readonly sessions: QueueSessions;
  private readonly prompts: WorkflowPrompts;
  constructor(
    readonly db: Firestore,
    access: FirebaseAccessService,
    readonly plans: FirebasePatientAppointmentPlans,
    readonly entitlements: FirebaseEntitlementService,
    readonly grants: WorkflowGrants,
    readonly now = () => new Date(),
  ) {
    this.availability = new FirebaseAvailabilityService(db, access, now);
    this.sessions = new QueueSessions(db, now);
    this.prompts = new WorkflowPrompts(grants, now);
  }
  private prompt(
    state: WorkflowState,
    body: string,
    choices: Choice[],
    apply: () => void = () => undefined,
  ): Result {
    return this.prompts.render(state, body, choices, apply);
  }
  private root(state: WorkflowState, body?: string) {
    return this.prompts.root(state, body);
  }
  private page(choices: Choice[], offset: number, total: number) {
    return this.prompts.page(choices, offset, total);
  }
  async prepare(
    tx: ConditionalTransaction,
    input: Input,
    current: WorkflowState,
  ): Promise<Result> {
    const state = structuredClone(current);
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
    if (
      ['menu', 'hi', 'hello', 'start', 'cancel'].includes(text ?? '') ||
      state.state === 'IDLE'
    )
      return this.root(state);
    const action =
      event.content.type === 'BUTTON_REPLY' ||
      event.content.type === 'LIST_REPLY'
        ? this.grants.decode(state, event.content.id, this.now())
        : null;
    if (action?.action === 'ROOT') return this.root(state);
    if (
      !action &&
      text !== 'back' &&
      !(state.state === 'ROOT_MENU' && text === 'book appointment')
    )
      return {
        state,
        response: {
          type: 'TEXT',
          text: 'Use a choice from the current menu. If it has expired, type menu to start again.',
        },
        apply: () => undefined,
      };
    await this.entitlements.assertFeatures(tx, input.job.clinicId, [
      'appointments',
    ]);
    const { view } = await loadNativeCatalog(
      this.db,
      tx,
      input.job.clinicId,
      this.now(),
    );
    const businessSnapshot = await tx.get(
      this.db.doc(`clinics/${input.job.clinicId}/settings/business`),
    );
    const business = businessSnapshot.exists
      ? businessProfileSchema.parse(businessSnapshot.data())
      : null;
    if (business && business.id !== input.job.clinicId)
      throw new BackendError(
        503,
        'BUSINESS_PROFILE_MISMATCH',
        'Business profile is inconsistent.',
      );
    const offset = action?.action === 'PAGE' ? Number(action.value) : 0;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
      throw new Error('WORKFLOW_PAGE_INVALID');
    const services = () => {
      const rows = [...view.services.values()]
        .filter(
          (row) =>
            row.deletedAt === null &&
            row.isActive &&
            view.service(row.id).bookingReady,
        )
        .sort(
          (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        );
      state.state = 'BOOK_SERVICE';
      state.context = createConversationContext(this.now());
      return this.prompt(
        state,
        rows.length
          ? 'Choose a service.'
          : 'No bookable services are available. Type menu to restart.',
        this.page(
          rows.slice(offset, offset + 8).map((row) => ({
            title: row.name,
            description: row.name,
            action: this.grants.action('SERVICE', row.id),
          })),
          offset,
          rows.length,
        ),
      );
    };
    const draft = state.context.bookingDraft;
    const candidate = () =>
      draft.doctorId && draft.serviceId
        ? view.candidate(draft.doctorId, draft.serviceId)
        : null;
    const doctors = () => {
      const service = draft.serviceId && view.services.get(draft.serviceId);
      if (!service || service.deletedAt !== null || !service.isActive)
        return services();
      const rows = [...view.doctors.values()]
        .filter((row) => {
          const selected = view.candidate(row.id, service.id);
          return (
            selected?.isBookable &&
            bookingReady(
              { ...selected, durationMinutes: selected.terms.durationMinutes },
              this.now(),
            )
          );
        })
        .sort(
          (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        );
      if (business) {
        // A personal portfolio books with exactly one available owner.
        // A migrated multi-doctor catalog must never offer a staff selector.
        if (rows.length !== 1) {
          state.state = 'BOOK_SERVICE';
          return this.prompt(
            state,
            'Online meeting times are not available right now. Please send an inquiry instead.',
            [{ title: 'Start again', action: this.grants.action('ROOT') }],
          );
        }
        const owner = rows[0];
        if (!owner) throw new Error('PORTFOLIO_OWNER_REQUIRED');
        draft.doctorId = owner.id;
        return dates();
      }
      state.state = 'BOOK_DOCTOR';
      return this.prompt(
        state,
        rows.length
          ? 'Choose a doctor.'
          : 'No doctors are currently bookable for this service. Type menu to restart.',
        this.page(
          rows.slice(offset, offset + 8).map((row) => ({
            title: row.name,
            description: row.name,
            action: this.grants.action('DOCTOR', row.id),
          })),
          offset,
          rows.length,
        ),
      );
    };
    const dates = async (notice = 'Choose a date.') => {
      const selected = candidate();
      if (!selected?.isBookable || !draft.serviceId) return services();
      const page = await this.availability.availableDatesWithin(
        tx,
        input.job.clinicId,
        {
          doctorId: selected.doctorId,
          serviceId: draft.serviceId,
          offset: Math.min(offset, 366),
          limit: 8,
        },
      );
      state.state = 'BOOK_DATE';
      draft.slotStart = null;
      draft.queueSessionId = null;
      const rows = page.dates.map((date) => ({
        title: date,
        action: this.grants.action('DATE', date),
      }));
      return this.prompt(
        state,
        page.dates.length
          ? `${notice} Times use ${page.timezone}.`
          : 'No dates are currently available. Type menu to restart.',
        this.page(rows, offset, offset + rows.length + (page.hasMore ? 1 : 0)),
      );
    };
    const slots = async (notice = 'Choose an appointment time.') => {
      const selected = candidate();
      if (!selected?.isBookable || !draft.date || !draft.serviceId)
        return dates();
      const capacity = await this.availability.within(tx, input.job.clinicId, {
        doctorId: selected.doctorId,
        serviceId: draft.serviceId,
        date: draft.date,
      });
      if (business && selected.bookingMode === 'TOKEN_QUEUE')
        return this.prompt(
          state,
          'This meeting type is not available for online booking. Please send an inquiry.',
          [{ title: 'Start again', action: this.grants.action('ROOT') }],
        );
      if (selected.bookingMode === 'TOKEN_QUEUE') {
        await this.entitlements.assertFeatures(tx, input.job.clinicId, [
          'token_queue',
        ]);
        const sessions = await this.sessions.prepare(
          tx,
          input.job.clinicId,
          selected.doctorId,
          draft.date,
        );
        const rows = sessions.rows.filter(
          (row) =>
            row.status === 'OPEN' &&
            capacity.slots.some(
              (slot) =>
                slot.startAt >= row.startsAt && slot.endAt <= row.endsAt,
            ),
        );
        state.state = 'BOOK_SESSION';
        return this.prompt(
          state,
          rows.length
            ? `Choose a queue session. Times use ${capacity.timezone}.`
            : 'No queue sessions have capacity. Type menu to restart.',
          this.page(
            rows.slice(offset, offset + 8).map((row) => ({
              title:
                DateTime.fromISO(row.startsAt)
                  .setZone(row.timezone)
                  .toFormat('HH:mm') +
                '–' +
                DateTime.fromISO(row.endsAt)
                  .setZone(row.timezone)
                  .toFormat('HH:mm'),
              action: this.grants.action('SESSION', row.id),
            })),
            offset,
            rows.length,
          ),
          sessions.apply,
        );
      }
      state.state = 'BOOK_SLOT';
      return this.prompt(
        state,
        capacity.slots.length
          ? `${notice} Times use ${capacity.timezone}.`
          : 'These times are no longer available. Type menu to restart.',
        this.page(
          capacity.slots.slice(offset, offset + 8).map((slot) => ({
            title: DateTime.fromISO(slot.startAt)
              .setZone(capacity.timezone)
              .toFormat('HH:mm'),
            action: this.grants.action('SLOT', slot.startAt),
          })),
          offset,
          capacity.slots.length,
        ),
      );
    };
    const confirm = async (notice = 'Confirm your appointment.') => {
      const selected = candidate();
      if (!selected?.isBookable) return services();
      if (!draft.date || (!draft.slotStart && !draft.queueSessionId))
        return dates();
      const capacity = await this.availability.within(tx, input.job.clinicId, {
        doctorId: selected.doctorId,
        serviceId: draft.serviceId,
        date: draft.date,
      });
      let time: string;
      if (draft.queueSessionId) {
        await this.entitlements.assertFeatures(tx, input.job.clinicId, [
          'token_queue',
        ]);
        const sessions = await this.sessions.prepare(
          tx,
          input.job.clinicId,
          selected.doctorId,
          draft.date,
        );
        const session = sessions.rows.find(
          (row) => row.id === draft.queueSessionId && row.status === 'OPEN',
        );
        if (
          !session ||
          !capacity.slots.some(
            (slot) =>
              slot.startAt >= session.startsAt && slot.endAt <= session.endsAt,
          )
        )
          return slots();
        time =
          DateTime.fromISO(session.startsAt)
            .setZone(session.timezone)
            .toFormat('HH:mm') +
          '–' +
          DateTime.fromISO(session.endsAt)
            .setZone(session.timezone)
            .toFormat('HH:mm');
      } else {
        if (!capacity.slots.some((slot) => slot.startAt === draft.slotStart))
          return slots();
        time = DateTime.fromISO(draft.slotStart ?? '')
          .setZone(capacity.timezone)
          .toFormat('HH:mm');
      }
      draft.quotedCurrency = selected.terms.currency;
      draft.quotedDurationMinutes = selected.terms.durationMinutes;
      draft.quotedFeeMinor = selected.terms.feeMinor;
      state.state = 'BOOK_CONFIRM';
      const fee = formatMoney(selected.terms.feeMinor, selected.terms.currency);
      const service = draft.serviceId
        ? view.services.get(draft.serviceId)
        : null;
      return this.prompt(
        state,
        `${notice}\n${short(service?.name ?? '', 120)}\n${short(business?.ownerName ?? selected.doctorName, 120)}\n${draft.date} ${time} (${capacity.timezone})\n${String(selected.terms.durationMinutes)} minutes · ${fee}${draft.queueSessionId ? '\nThe clinic calls patients by queue token; this is a session window.' : ''}`,
        [
          { title: 'Confirm booking', action: this.grants.action('CONFIRM') },
          { title: 'Start again', action: this.grants.action('ROOT') },
        ],
      );
    };
    if (text === 'back') {
      if (state.state === 'BOOK_DOCTOR') return services();
      if (state.state === 'BOOK_DATE') return business ? services() : doctors();
      if (state.state === 'BOOK_SLOT' || state.state === 'BOOK_SESSION')
        return dates();
      if (state.state === 'BOOK_CONFIRM') return slots();
      return this.root(state);
    }
    if (
      (state.state === 'ROOT_MENU' &&
        (action?.action === 'BOOK' || text === 'book appointment')) ||
      (state.state === 'BOOK_SERVICE' && action?.action === 'PAGE')
    )
      return services();
    if (
      state.state === 'BOOK_SERVICE' &&
      action?.action === 'SERVICE' &&
      action.value
    ) {
      draft.serviceId = action.value;
      return doctors();
    }
    if (state.state === 'BOOK_DOCTOR' && action?.action === 'PAGE')
      return doctors();
    if (
      state.state === 'BOOK_DOCTOR' &&
      action?.action === 'DOCTOR' &&
      action.value
    ) {
      draft.doctorId = action.value;
      return dates();
    }
    if (state.state === 'BOOK_DATE' && action?.action === 'PAGE')
      return dates();
    if (
      state.state === 'BOOK_DATE' &&
      action?.action === 'DATE' &&
      action.value
    ) {
      draft.date = action.value;
      return slots();
    }
    if (
      ['BOOK_SLOT', 'BOOK_SESSION'].includes(state.state) &&
      action?.action === 'PAGE'
    )
      return slots();
    if (
      state.state === 'BOOK_SLOT' &&
      action?.action === 'SLOT' &&
      action.value
    ) {
      draft.slotStart = action.value;
      draft.queueSessionId = null;
      return confirm();
    }
    if (
      state.state === 'BOOK_SESSION' &&
      action?.action === 'SESSION' &&
      action.value
    ) {
      draft.queueSessionId = action.value;
      draft.slotStart = null;
      return confirm();
    }
    if (state.state === 'BOOK_CONFIRM' && action?.action === 'CONFIRM') {
      const expectedTerms = {
        currency: draft.quotedCurrency,
        durationMinutes: draft.quotedDurationMinutes,
        feeMinor: draft.quotedFeeMinor,
      };
      try {
        const plan = draft.queueSessionId
          ? await this.plans.prepareQueueBook(
              tx,
              input.job.clinicId,
              input.job.id,
              {
                queueSessionId: draft.queueSessionId,
                serviceId: draft.serviceId,
                expectedTerms,
              },
            )
          : await this.plans.prepareBook(tx, input.job.clinicId, input.job.id, {
              doctorId: draft.doctorId,
              serviceId: draft.serviceId,
              startAt: draft.slotStart,
              expectedTerms,
            });
        const result = this.root(
          state,
          `Appointment confirmed. Reference: ${plan.appointment.bookingReference}${plan.appointment.tokenQueue ? `\nQueue token: ${String(plan.appointment.tokenQueue.tokenNumber)}` : ''}`,
        );
        return { ...result, apply: plan.apply };
      } catch (error) {
        if (!(error instanceof BackendError)) throw error;
        if (error.code === 'BOOKING_TERMS_CHANGED')
          return confirm(
            'The appointment details changed. Please confirm the updated details.',
          );
        if (
          [
            'SLOT_UNAVAILABLE',
            'TOKEN_QUEUE_CAPACITY_UNAVAILABLE',
            'TOKEN_QUEUE_CLOSED',
          ].includes(error.code)
        )
          return slots(
            'That time is no longer available. Choose another time.',
          );
        if (error.code === 'RESOURCE_NOT_FOUND') return services();
        if (
          [
            'TOKEN_QUEUE_ACTION_REQUIRED',
            'TOKEN_QUEUE_RESOURCE_NOT_FOUND',
          ].includes(error.code)
        )
          return dates(
            'The booking mode changed. Choose the current details again.',
          );
        throw error;
      }
    }
    return {
      state,
      response: {
        type: 'TEXT',
        text: 'This choice is no longer current. Type menu to start again.',
      },
      apply: () => undefined,
    };
  }
}
