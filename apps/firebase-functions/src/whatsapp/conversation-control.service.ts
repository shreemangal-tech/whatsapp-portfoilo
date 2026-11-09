import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import {
  conversationActionResultSchema,
  createConversationContext,
} from '@clinic/contracts';
import { z } from 'zod';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import { nativeConversationSchema } from './message-records.js';

/** Changes ownership of replies, atomically with the audit and inbox event. */
export class FirebaseConversationControlService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly now = () => new Date(),
  ) {}

  async changeMode(
    actor: FirebaseActor,
    clinicId: string,
    rawId: unknown,
    mode: 'BOT' | 'HUMAN',
    raw: unknown,
  ) {
    const id = z.uuid().safeParse(rawId);
    if (
      !id.success ||
      !z
        .object({})
        .strict()
        .safeParse(raw === undefined ? {} : raw).success
    )
      throw new BackendError(
        400,
        'INVALID_CONVERSATION_INPUT',
        'Conversation action is invalid.',
      );
    return conditionalTransaction(this.db, async (tx) => {
      await this.access.clinic(tx, actor, clinicId, ['CONVERSATION_WRITE']);
      const ref = this.db.doc(`clinics/${clinicId}/conversations/${id.data}`);
      const snapshot = await tx.get(ref);
      if (!snapshot.exists)
        throw new BackendError(
          404,
          'CONVERSATION_NOT_FOUND',
          'Conversation was not found in this clinic.',
        );
      const parsed = nativeConversationSchema.safeParse(snapshot.data());
      if (
        !parsed.success ||
        parsed.data.id !== id.data ||
        parsed.data.clinicId !== clinicId
      )
        throw new BackendError(
          503,
          'CONVERSATION_DATA_INCONSISTENT',
          'Conversation data is inconsistent.',
        );
      const before = parsed.data;
      const at = this.now();
      const after = nativeConversationSchema.parse({
        ...before,
        mode,
        botState: mode === 'HUMAN' ? 'HANDOFF' : 'ROOT_MENU',
        botContextJson:
          mode === 'BOT'
            ? createConversationContext(at)
            : before.botContextJson,
        handoffRequestedAt:
          mode === 'HUMAN'
            ? (before.handoffRequestedAt ?? at.toISOString())
            : null,
        takenOverAt: mode === 'HUMAN' ? at.toISOString() : null,
        takenOverByUserId: mode === 'HUMAN' ? actor.user.id : null,
        // Every explicit action invalidates work approved before it, including
        // HUMAN -> BOT -> HUMAN transitions and a repeated takeover.
        automationEpoch: randomUUID(),
        revision: randomUUID(),
        updatedAt: at.toISOString(),
      });
      tx.set(ref, after);
      tx.update(this.db.doc(`clinics/${clinicId}`), {
        _conversationFence: randomUUID(),
      });
      tx.create(this.db.doc(`clinics/${clinicId}/auditLogs/${randomUUID()}`), {
        clinicId,
        actorType: 'USER',
        actorUserId: actor.user.id,
        action:
          mode === 'HUMAN'
            ? 'CONVERSATION_HANDOFF'
            : 'CONVERSATION_BOT_RESUMED',
        entityType: 'CONVERSATION',
        entityId: before.id,
        before: {
          mode: before.mode,
          takenOverByUserId: before.takenOverByUserId,
        },
        after: { mode: after.mode, takenOverByUserId: after.takenOverByUserId },
        createdAt: at.toISOString(),
      });
      const eventId = randomUUID();
      tx.create(
        this.db.doc(`clinics/${clinicId}/conversationEvents/${eventId}`),
        {
          id: eventId,
          clinicId,
          conversationId: before.id,
          type: 'CONVERSATION_UPDATED',
          occurredAt: at.toISOString(),
        },
      );
      return conversationActionResultSchema.parse(after);
    });
  }
}
