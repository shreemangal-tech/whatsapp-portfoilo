import type { Firestore } from 'firebase-admin/firestore';
import type { ConditionalTransaction } from '@clinic/firestore';
import { z } from 'zod';
import {
  createConversationContext,
  businessProfileSchema,
  entitlementDenial,
  type ConversationState,
} from '@clinic/contracts';
import { bookingReady, subtractScheduleBreaks } from '@clinic/scheduling';
import { formatMoney, parseStoredProviderEvent } from '@clinic/whatsapp';
import { nativeClinicProfileSchema } from '../clinic/clinic-settings.service.js';
import { loadNativeCatalog } from '../catalog/catalog-reader.js';
import type { FirebaseEntitlementService } from '../billing/entitlement.service.js';
import { BackendError } from '../errors.js';
import type { WorkflowState } from './workflow-grants.js';
import type {
  WorkflowPrompts,
  WorkflowInput,
  WorkflowPlan,
  WorkflowChoice,
} from './workflow-prompts.js';

export const informationStates = new Set([
  'SHOW_TIMINGS',
  'SHOW_FEES',
  'SHOW_SERVICES',
  'SHOW_ADDRESS',
]);
export const informationTextActions: ReadonlyMap<string, ConversationState> =
  new Map<string, ConversationState>([
    ['doctor timings', 'SHOW_TIMINGS'],
    ['consultation fee', 'SHOW_FEES'],
    ['consultation fees', 'SHOW_FEES'],
    ['services', 'SHOW_SERVICES'],
    ['clinic address', 'SHOW_ADDRESS'],
    ['clinic location', 'SHOW_ADDRESS'],
  ]);
const openActions: ReadonlyMap<string, ConversationState> = new Map<
  string,
  ConversationState
>([
  ['TIMINGS', 'SHOW_TIMINGS'],
  ['FEES', 'SHOW_FEES'],
  ['SERVICES', 'SHOW_SERVICES'],
  ['ADDRESS', 'SHOW_ADDRESS'],
]);
const weekdays = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
function range(values: readonly number[], format: (value: number) => string) {
  const sorted = [...new Set(values)].sort((a, b) => a - b),
    first = sorted[0],
    last = sorted.at(-1);
  if (first === undefined || last === undefined)
    throw new Error('INFORMATION_TERMS_MISSING');
  return first === last ? format(first) : `${format(first)}–${format(last)}`;
}

/** Read-only information from the verified source clinic; never a sample catalog or booking guarantee. */
export class FirebaseInformationWorkflow {
  constructor(
    readonly db: Firestore,
    readonly entitlements: FirebaseEntitlementService,
    readonly prompts: WorkflowPrompts,
    readonly now = () => new Date(),
  ) {}
  private async clinic(tx: ConditionalTransaction, cid: string) {
    const clinic = nativeClinicProfileSchema.parse(
      (await tx.get(this.db.doc('clinics/' + cid))).data(),
    );
    if (clinic.id !== cid)
      throw new BackendError(
        403,
        'TENANT_MISMATCH',
        'The clinic does not match the conversation.',
      );
    return clinic;
  }
  async root(
    tx: ConditionalTransaction,
    input: WorkflowInput,
    state: WorkflowState,
    body?: string,
  ) {
    const clinic = await this.clinic(tx, input.job.clinicId);
    const businessRecord = await tx.get(
      this.db.doc(`clinics/${clinic.id}/settings/business`),
    );
    const business = businessRecord.exists
      ? businessProfileSchema.parse(businessRecord.data())
      : null;
    if (business && business.id !== clinic.id)
      throw new BackendError(
        503,
        'BUSINESS_PROFILE_MISMATCH',
        'Business profile is inconsistent.',
      );
    const plan = await this.entitlements.get(tx, clinic.id);
    const allowed = (features: Parameters<typeof entitlementDenial>[1]) =>
      entitlementDenial(plan, features, this.now().getTime()) === null;
    if (business) {
      const choices: WorkflowChoice[] = [];
      if (allowed(['appointments'])) {
        choices.push(
          {
            title: 'Book a meeting',
            action: this.prompts.grants.action('BOOK'),
          },
          {
            title: 'My bookings',
            action: this.prompts.grants.action('MY_APPOINTMENTS'),
          },
        );
      }
      choices.push({
        title: 'Send an inquiry',
        action: this.prompts.grants.action('HANDOFF'),
      });
      const intro = business.description
        ? `\n${business.description.slice(0, 320)}`
        : '';
      return this.prompts.render(
        {
          ...state,
          state: 'ROOT_MENU',
          context: createConversationContext(this.now()),
          selectedAppointmentVersion: null,
        },
        body
          ? `${business.name}\n\n${body}`
          : `Hello 👋 Welcome to ${business.name}.${intro}\n\nHow can we help you?`,
        choices,
      );
    }
    const choices: WorkflowChoice[] = [];
    if (allowed(['appointments']))
      choices.push(
        {
          title: 'Book Appointment',
          action: this.prompts.grants.action('BOOK'),
        },
        {
          title: 'My appointments',
          action: this.prompts.grants.action('MY_APPOINTMENTS'),
        },
      );
    if (allowed(['doctor_availability']))
      choices.push({
        title: 'Doctor Timings',
        action: this.prompts.grants.action('TIMINGS'),
      });
    if (allowed(['services', 'doctor_availability']))
      choices.push(
        {
          title: 'Consultation Fee',
          action: this.prompts.grants.action('FEES'),
        },
        { title: 'Services', action: this.prompts.grants.action('SERVICES') },
      );
    choices.push({
      title: 'Clinic Address',
      action: this.prompts.grants.action('ADDRESS'),
    });
    choices.push({
      title: 'Talk to Reception',
      action: this.prompts.grants.action('HANDOFF'),
    });
    return this.prompts.render(
      {
        ...state,
        state: 'ROOT_MENU',
        context: createConversationContext(this.now()),
        selectedAppointmentVersion: null,
      },
      body
        ? `${clinic.name}\n\n${body}`
        : `Hello 👋 Welcome to ${clinic.name}.\n\nHow can we help you?`,
      choices,
    );
  }
  async prepare(
    tx: ConditionalTransaction,
    input: WorkflowInput,
    current: WorkflowState,
  ): Promise<WorkflowPlan> {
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
        ? this.prompts.grants.decode(current, event.content.id, this.now())
        : null;
    if (text === 'back') return this.prompts.root(current);
    const mode = informationStates.has(current.state)
      ? current.state
      : action
        ? openActions.get(action.action)
        : informationTextActions.get(text ?? '');
    const isOpen = current.state === 'ROOT_MENU' && mode !== undefined;
    const selection =
      (mode === 'SHOW_TIMINGS' &&
        (action?.action === 'INFO_DOCTOR' || action?.action === 'PAGE')) ||
      ((mode === 'SHOW_FEES' || mode === 'SHOW_SERVICES') &&
        (action?.action === 'INFO_SERVICE' || action?.action === 'PAGE'));
    if (!mode || (!isOpen && !selection))
      return {
        state: current,
        response: {
          type: 'TEXT',
          text: 'Use a current choice, or type menu to start again.',
        },
        apply: () => undefined,
      };
    const state: WorkflowState = {
      ...structuredClone(current),
      state: mode,
      context: createConversationContext(this.now()),
      selectedAppointmentVersion: null,
    };
    const details = (body: string) =>
      this.prompts.render(
        { ...state, state: 'ROOT_MENU' },
        `${body}\n\nType menu for more options.`,
        [],
      );
    if (mode === 'SHOW_ADDRESS') {
      const clinic = await this.clinic(tx, input.job.clinicId);
      const address = [
        clinic.addressLine1,
        clinic.addressLine2,
        [clinic.city, clinic.state, clinic.postalCode]
          .filter(Boolean)
          .join(', '),
        clinic.country,
      ].filter(
        (value): value is string =>
          typeof value === 'string' && value.length > 0,
      );
      return details(
        `${clinic.name}\n\n${address.length ? address.join('\n') : 'The clinic address is not configured. Please contact the clinic.'}${clinic.phone ? '\nPhone: ' + clinic.phone : ''}`,
      );
    }
    await this.entitlements.assertFeatures(
      tx,
      input.job.clinicId,
      mode === 'SHOW_TIMINGS'
        ? ['doctor_availability']
        : ['services', 'doctor_availability'],
    );
    const { view } = await loadNativeCatalog(
      this.db,
      tx,
      input.job.clinicId,
      this.now(),
    );
    const offset =
      action?.action === 'PAGE'
        ? z.coerce.number().int().min(0).max(100000).parse(action.value)
        : 0;
    if (mode === 'SHOW_TIMINGS') {
      const doctors = [...view.doctors.values()]
        .filter((row) => row.deletedAt === null && row.isActive)
        .sort(
          (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        );
      if (action?.action === 'INFO_DOCTOR' && action.value) {
        const candidate = view.candidate(action.value);
        if (candidate?.isBookable) {
          const lines = weekdays.map((day, weekday) => {
            const breaks = candidate.breaks.filter(
              (item) => item.weekday === weekday,
            );
            const ranges = candidate.weeklySchedules
              .filter((item) => item.weekday === weekday && item.isActive)
              .sort((a, b) => a.startLocalTime.localeCompare(b.startLocalTime))
              .flatMap((item) => subtractScheduleBreaks(item, breaks))
              .map((item) => `${item.startLocalTime}–${item.endLocalTime}`);
            return `${day}: ${ranges.length ? ranges.join(', ') : 'Closed'}`;
          });
          return details(
            `${candidate.doctorName}\n\n${lines.join('\n')}\n\nTimes use ${candidate.timezone}. These are recurring hours; leave and special-date hours may change availability.`,
          );
        }
      }
      if (!doctors.length)
        return details('No active doctor schedules are currently configured.');
      const start = offset < doctors.length ? offset : 0;
      return this.prompts.render(
        state,
        action?.action === 'INFO_DOCTOR'
          ? 'That doctor is no longer available. Choose again.'
          : 'Choose a doctor to view recurring timings.',
        this.prompts.page(
          doctors.slice(start, start + 8).map((row) => ({
            title: row.name,
            description: row.name,
            action: this.prompts.grants.action('INFO_DOCTOR', row.id),
          })),
          start,
          doctors.length,
        ),
      );
    }
    const services = [...view.services.values()]
      .filter((row) => row.deletedAt === null && row.isActive)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .flatMap((service) => {
        const terms = [...view.doctors.values()].flatMap((doctor) => {
          const candidate = view.candidate(doctor.id, service.id);
          return candidate?.isBookable &&
            bookingReady(
              {
                ...candidate,
                durationMinutes: candidate.terms.durationMinutes,
              },
              this.now(),
            )
            ? [candidate.terms]
            : [];
        });
        return terms.length
          ? [
              {
                service,
                fee: range(
                  terms.map((term) => term.feeMinor),
                  (amount) => formatMoney(amount, view.clinic.currency),
                ),
                duration:
                  range(
                    terms.map((term) => term.durationMinutes),
                    String,
                  ) + ' min',
              },
            ]
          : [];
      });
    if (!services.length)
      return details(
        mode === 'SHOW_FEES'
          ? 'No consultation fees are currently available.'
          : 'No services are currently available for online booking.',
      );
    if (action?.action === 'INFO_SERVICE') {
      const selected = services.find((row) => row.service.id === action.value);
      if (selected)
        return details(
          mode === 'SHOW_FEES'
            ? `${selected.service.name}\nFee: ${selected.fee}\nDuration: ${selected.duration}\n\nExact price is shown before confirmation.`
            : `${selected.service.name} (${selected.duration})${selected.service.description ? '\n' + selected.service.description : ''}`,
        );
    }
    const summary = services
      .map((row) =>
        mode === 'SHOW_FEES'
          ? `• ${row.service.name}: ${row.fee}`
          : `• ${row.service.name} (${row.duration})${row.service.description ? '\n  ' + row.service.description : ''}`,
      )
      .join('\n');
    const footer =
      mode === 'SHOW_FEES'
        ? '\n\nExact price is shown before confirmation.'
        : '';
    if (
      services.length <= 10 &&
      summary.length + footer.length + 35 <= 4096 &&
      action?.action !== 'INFO_SERVICE'
    )
      return details(summary + footer);
    const start = offset < services.length ? offset : 0;
    return this.prompts.render(
      state,
      action?.action === 'INFO_SERVICE'
        ? 'That service is no longer available. Choose again.'
        : mode === 'SHOW_FEES'
          ? 'Choose a service to view its current fee.'
          : 'Choose a service to view its details.',
      this.prompts.page(
        services.slice(start, start + 8).map((row) => ({
          title: row.service.name,
          description:
            mode === 'SHOW_FEES'
              ? `${row.fee} · ${row.duration}`
              : row.duration,
          action: this.prompts.grants.action('INFO_SERVICE', row.service.id),
        })),
        start,
        services.length,
      ),
    );
  }
}
