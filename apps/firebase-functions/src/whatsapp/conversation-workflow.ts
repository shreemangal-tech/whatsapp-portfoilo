import type { ConditionalTransaction } from '@clinic/firestore';
import { parseStoredProviderEvent } from '@clinic/whatsapp';
import type { FirebaseBookingWorkflow } from './booking-workflow.js';
import type { FirebaseAppointmentWorkflow } from './appointment-workflow.js';
import type { WorkflowState } from './workflow-grants.js';
import {
  businessProfileSchema,
  createConversationContext,
} from '@clinic/contracts';
import { handoffAcknowledgement, receptionIntents } from './handoff.js';
import {
  informationStates,
  informationTextActions,
  type FirebaseInformationWorkflow,
} from './information-workflow.js';
import type {
  WorkflowPrompts,
  WorkflowInput,
  WorkflowPlan,
} from './workflow-prompts.js';

const appointmentStates = new Set([
  'MY_APPOINTMENTS',
  'APPOINTMENT_ACTION',
  'RESCHEDULE_DATE',
  'RESCHEDULE_SLOT',
  'RESCHEDULE_CONFIRM',
  'CANCEL_CONFIRM',
]);
/** Complete deterministic coordinator shared by direct tests and the durable worker. */
export class FirebaseConversationWorkflow {
  constructor(
    readonly booking: FirebaseBookingWorkflow,
    readonly appointments: FirebaseAppointmentWorkflow,
    readonly prompts: WorkflowPrompts,
    readonly information?: FirebaseInformationWorkflow,
  ) {}
  async prepare(
    tx: ConditionalTransaction,
    input: WorkflowInput,
    state: WorkflowState,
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
      event.content.type === 'BUTTON_REPLY' ||
      event.content.type === 'LIST_REPLY'
        ? this.prompts.grants.decode(
            state,
            event.content.id,
            this.prompts.now(),
          )
        : null;
    const reset =
      ['hi', 'hello', 'menu', 'start', 'cancel'].includes(text ?? '') ||
      action?.action === 'ROOT' ||
      state.state === 'IDLE';
    if (receptionIntents.has(text ?? '') || action?.action === 'HANDOFF') {
      const businessRecord = this.information
        ? await tx.get(
            this.information.db.doc(
              `clinics/${input.job.clinicId}/settings/business`,
            ),
          )
        : null;
      const business = businessRecord?.exists
        ? businessProfileSchema.parse(businessRecord.data())
        : null;
      if (business && business.id !== input.job.clinicId)
        throw new Error('BUSINESS_PROFILE_MISMATCH');
      return this.prompts.render(
        {
          ...state,
          state: 'HANDOFF',
          context: createConversationContext(this.prompts.now()),
          selectedAppointmentVersion: null,
        },
        business
          ? 'Please send your inquiry here. The business owner can review it and reply directly on WhatsApp. Automated replies are now paused.'
          : handoffAcknowledgement,
        [],
      );
    }
    const appointment =
      !reset &&
      (appointmentStates.has(state.state) ||
        (state.state === 'ROOT_MENU' &&
          (action?.action === 'MY_APPOINTMENTS' ||
            text === 'my appointment' ||
            text === 'my appointments')));
    const information =
      this.information &&
      !reset &&
      (informationStates.has(state.state) ||
        (state.state === 'ROOT_MENU' &&
          (['TIMINGS', 'FEES', 'SERVICES', 'ADDRESS'].includes(
            action?.action ?? '',
          ) ||
            informationTextActions.has(text ?? ''))));
    const plan = information
      ? await this.information.prepare(tx, input, state)
      : appointment
        ? await this.appointments.prepare(tx, input, state)
        : await this.booking.prepare(tx, input, state);
    if (
      plan.state.state !== 'ROOT_MENU' ||
      plan.response.type !== 'INTERACTIVE'
    )
      return plan;
    if (this.information)
      return {
        ...(await this.information.root(
          tx,
          input,
          plan.state,
          reset ? undefined : plan.response.body,
        )),
        apply: plan.apply,
      };
    return {
      ...this.prompts.root(plan.state, plan.response.body, [
        {
          title: 'My appointments',
          action: this.prompts.grants.action('MY_APPOINTMENTS'),
        },
        {
          title: 'Talk to Reception',
          action: this.prompts.grants.action('HANDOFF'),
        },
      ]),
      apply: plan.apply,
    };
  }
}
