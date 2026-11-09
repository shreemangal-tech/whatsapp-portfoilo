import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  conversationContextSchema,
  conversationStateSchema,
} from '@clinic/contracts';

export const workflowActionSchema = z.strictObject({
  id: z.uuid(),
  action: z.enum([
    'BOOK',
    'SERVICE',
    'DOCTOR',
    'DATE',
    'SLOT',
    'SESSION',
    'CONFIRM',
    'PAGE',
    'ROOT',
    'MY_APPOINTMENTS',
    'APPOINTMENT',
    'CANCEL',
    'MOVE',
    'TIMINGS',
    'FEES',
    'SERVICES',
    'ADDRESS',
    'INFO_DOCTOR',
    'INFO_SERVICE',
    'HANDOFF',
  ]),
  value: z.string().max(100).nullable(),
});
export type WorkflowAction = z.infer<typeof workflowActionSchema>;
export const workflowStateSchema = z.object({
  clinicId: z.uuid(),
  conversationId: z.uuid(),
  patientId: z.uuid(),
  automationEpoch: z.uuid().nullable(),
  menuRevision: z.uuid(),
  expiresAt: z.iso.datetime(),
  state: conversationStateSchema,
  context: conversationContextSchema,
  actions: z.array(workflowActionSchema).max(10),
  lastProcessedInboundAt: z.iso.datetime().nullable(),
  selectedAppointmentVersion: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable()
    .default(null),
});
export type WorkflowState = z.infer<typeof workflowStateSchema>;

/** Tokens identify only actions in the current persisted prompt, never arbitrary domain input. */
export class WorkflowGrants {
  private readonly key: Buffer;
  constructor(key: Uint8Array) {
    if (key.byteLength < 32) throw new Error('WORKFLOW_SIGNING_KEY_TOO_SHORT');
    this.key = Buffer.from(key);
  }
  action(
    action: WorkflowAction['action'],
    value: string | null = null,
  ): WorkflowAction {
    return workflowActionSchema.parse({ id: randomUUID(), action, value });
  }
  private tag(state: WorkflowState, id: string) {
    const action = state.actions.find((row) => row.id === id);
    return createHmac('sha256', this.key)
      .update(
        JSON.stringify([
          'native-workflow-v1',
          state.clinicId,
          state.conversationId,
          state.patientId,
          state.automationEpoch,
          state.menuRevision,
          state.expiresAt,
          id,
          state.state,
          state.context,
          state.selectedAppointmentVersion,
          action?.action ?? null,
          action?.value ?? null,
        ]),
      )
      .digest()
      .subarray(0, 16);
  }
  encode(state: WorkflowState, id: string) {
    if (!state.actions.some((action) => action.id === id))
      throw new Error('WORKFLOW_ACTION_NOT_CURRENT');
    return `w1.${id}.${this.tag(state, id).toString('base64url')}`;
  }
  decode(
    state: WorkflowState,
    token: string,
    now: Date,
  ): WorkflowAction | null {
    if (now.getTime() >= Date.parse(state.expiresAt)) return null;
    const match = /^w1\.([a-f0-9-]{36})\.([A-Za-z0-9_-]{22})$/.exec(token);
    if (!match) return null;
    const id = z.uuid().safeParse(match[1]);
    if (!id.success) return null;
    const tag = Buffer.from(z.string().parse(match[2]), 'base64url');
    if (tag.toString('base64url') !== match[2]) return null;
    const expected = this.tag(state, id.data);
    if (tag.length !== expected.length || !timingSafeEqual(tag, expected))
      return null;
    return state.actions.find((action) => action.id === id.data) ?? null;
  }
}
