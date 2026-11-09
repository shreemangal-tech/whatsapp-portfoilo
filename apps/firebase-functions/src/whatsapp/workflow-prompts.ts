import { randomUUID } from 'node:crypto';
import { createConversationContext } from '@clinic/contracts';
import type { SessionMessageContent } from '@clinic/whatsapp';
import type { FirebaseBotReplyService } from './bot-reply.service.js';
import type {
  WorkflowGrants,
  WorkflowState,
  WorkflowAction,
} from './workflow-grants.js';

export type WorkflowInput = Awaited<
  ReturnType<FirebaseBotReplyService['inputWithin']>
>;
export interface WorkflowChoice {
  title: string;
  action: WorkflowAction;
  description?: string;
}
export interface WorkflowPlan {
  state: WorkflowState;
  response: SessionMessageContent;
  apply: () => void;
}
export const workflowClip = (value: string, limit: number) => {
  let result = '';
  for (const character of value) {
    if (result.length + character.length > limit) break;
    result += character;
  }
  return result;
};
/** One source of menu nonce, signature binding, Unicode bounds and provider row pagination. */
export class WorkflowPrompts {
  constructor(
    readonly grants: WorkflowGrants,
    readonly now = () => new Date(),
  ) {}
  render(
    state: WorkflowState,
    body: string,
    choices: WorkflowChoice[],
    apply: () => void = () => undefined,
  ): WorkflowPlan {
    const next = {
      ...structuredClone(state),
      menuRevision: randomUUID(),
      expiresAt: new Date(this.now().getTime() + 30 * 60000).toISOString(),
      actions: choices.map((row) => row.action),
    };
    next.context.stateUpdatedAt = this.now().toISOString();
    const response: SessionMessageContent = choices.length
      ? {
          type: 'INTERACTIVE',
          body: workflowClip(body, 1024),
          action: {
            type: 'LIST',
            buttonText: 'Choose',
            sections: [
              {
                rows: choices.map((row) => ({
                  id: this.grants.encode(next, row.action.id),
                  title: workflowClip(row.title, 24),
                  ...(row.description
                    ? { description: workflowClip(row.description, 72) }
                    : {}),
                })),
              },
            ],
          },
        }
      : { type: 'TEXT', text: workflowClip(body, 4096) };
    return { state: next, response, apply };
  }
  root(
    state: WorkflowState,
    body = 'Choose an action. You can type menu at any time to start again.',
    extras: WorkflowChoice[] = [],
  ) {
    return this.render(
      {
        ...state,
        state: 'ROOT_MENU',
        context: createConversationContext(this.now()),
        selectedAppointmentVersion: null,
      },
      body,
      [
        { title: 'Book Appointment', action: this.grants.action('BOOK') },
        ...extras,
      ],
    );
  }
  page(choices: WorkflowChoice[], offset: number, total: number) {
    if (offset > 0)
      choices.push({
        title: 'Previous',
        action: this.grants.action('PAGE', String(Math.max(0, offset - 8))),
      });
    if (offset + 8 < total)
      choices.push({
        title: 'More',
        action: this.grants.action('PAGE', String(offset + 8)),
      });
    return choices;
  }
}
