import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  conditionalTransaction,
  type ConditionalTransaction,
} from '@clinic/firestore';
import {
  businessInquirySchema,
  listBusinessInquiriesQuerySchema,
  updateBusinessInquirySchema,
  type BusinessInquiry,
} from '@clinic/contracts';
import type {
  FirebaseAccessService,
  FirebaseActor,
} from '../identity/access.service.js';
import { BackendError, forbidden } from '../errors.js';
import { nativeConversationSchema } from '../whatsapp/message-records.js';
import type { FirebaseInboxService } from '../inbox/inbox.service.js';

/**
 * A business inquiry is a real WhatsApp conversation plus owner-managed notes.
 * The message stream remains in the existing durable inbox. No AI service runs.
 */
export class FirebaseBusinessInquiryService {
  constructor(
    private readonly db: Firestore,
    private readonly access: FirebaseAccessService,
    private readonly inbox: FirebaseInboxService,
    private readonly now = () => new Date(),
  ) {}

  async list(actor: FirebaseActor, businessId: string, rawQuery: unknown) {
    const parsed = listBusinessInquiriesQuerySchema.safeParse(rawQuery);
    if (!parsed.success) throw this.invalid();
    // Read membership before requesting patient details from the shared inbox.
    await conditionalTransaction(this.db, (tx) =>
      this.authorize(tx, actor, businessId, false),
    );
    const conversations = await this.inbox.list(actor, businessId, {
      limit: 100,
    });
    return conditionalTransaction(this.db, async (tx) => {
      await this.authorize(tx, actor, businessId, false);
      const refs = conversations.map((row) =>
        this.db.doc(`clinics/${businessId}/inquiries/${row.id}`),
      );
      const docs = refs.length ? await tx.getAll(...refs) : [];
      const inquiries = conversations.map((conversation, index) => ({
        conversation,
        inquiry: this.parseInquiry(
          businessId,
          conversation.id,
          conversation.lastMessageAt ?? this.now().toISOString(),
          docs[index]?.data(),
        ),
      }));
      return inquiries
        .filter(
          ({ inquiry }) =>
            !parsed.data.status || inquiry.status === parsed.data.status,
        )
        .slice(0, parsed.data.limit);
    });
  }

  async get(actor: FirebaseActor, businessId: string, rawId: unknown) {
    const id = this.id(rawId);
    return conditionalTransaction(this.db, async (tx) => {
      await this.authorize(tx, actor, businessId, false);
      const conversation = await this.conversation(tx, businessId, id);
      const record = await tx.get(
        this.db.doc(`clinics/${businessId}/inquiries/${id}`),
      );
      return this.parseInquiry(
        businessId,
        id,
        conversation.createdAt,
        record.data(),
      );
    });
  }

  async update(
    actor: FirebaseActor,
    businessId: string,
    rawId: unknown,
    rawInput: unknown,
  ): Promise<BusinessInquiry> {
    const id = this.id(rawId);
    const input = updateBusinessInquirySchema.safeParse(rawInput);
    if (!input.success) throw this.invalid();
    return conditionalTransaction(this.db, async (tx) => {
      await this.authorize(tx, actor, businessId, true);
      const conversation = await this.conversation(tx, businessId, id);
      const ref = this.db.doc(`clinics/${businessId}/inquiries/${id}`);
      const before = this.parseInquiry(
        businessId,
        id,
        conversation.createdAt,
        (await tx.get(ref)).data(),
      );
      const after = businessInquirySchema.parse({
        ...before,
        ...input.data,
        updatedAt: this.now().toISOString(),
      });
      tx.set(ref, after);
      tx.create(
        this.db.doc(`clinics/${businessId}/auditLogs/${randomUUID()}`),
        {
          clinicId: businessId,
          actorUserId: actor.user.id,
          action: 'BUSINESS_INQUIRY_UPDATED',
          entityType: 'BusinessInquiry',
          entityId: id,
          before,
          after,
          createdAt: after.updatedAt,
        },
      );
      return after;
    });
  }

  private async authorize(
    tx: ConditionalTransaction,
    actor: FirebaseActor,
    businessId: string,
    write: boolean,
  ) {
    const membership = await this.access.clinic(tx, actor, businessId, [
      write ? 'CONVERSATION_WRITE' : 'CONVERSATION_READ',
    ]);
    if (membership.role !== 'OWNER') throw forbidden();
  }

  private async conversation(
    tx: ConditionalTransaction,
    businessId: string,
    conversationId: string,
  ) {
    const doc = await tx.get(
      this.db.doc(`clinics/${businessId}/conversations/${conversationId}`),
    );
    if (!doc.exists)
      throw new BackendError(404, 'INQUIRY_NOT_FOUND', 'Inquiry not found.');
    const parsed = nativeConversationSchema.safeParse(doc.data());
    if (
      !parsed.success ||
      parsed.data.id !== conversationId ||
      parsed.data.clinicId !== businessId
    )
      throw new BackendError(
        503,
        'INQUIRY_DATA_INCONSISTENT',
        'The conversation cannot be verified.',
      );
    return parsed.data;
  }

  private parseInquiry(
    businessId: string,
    id: string,
    createdAt: string,
    stored: unknown,
  ): BusinessInquiry {
    const parsed = businessInquirySchema.safeParse(
      stored ?? {
        id,
        businessId,
        status: 'NEW',
        notes: '',
        createdAt,
        updatedAt: createdAt,
      },
    );
    if (
      !parsed.success ||
      parsed.data.id !== id ||
      parsed.data.businessId !== businessId
    )
      throw new BackendError(
        503,
        'INQUIRY_DATA_INCONSISTENT',
        'The inquiry cannot be verified.',
      );
    return parsed.data;
  }

  private id(raw: unknown) {
    const parsed = businessInquirySchema.shape.id.safeParse(raw);
    if (!parsed.success) throw this.invalid();
    return parsed.data;
  }

  private invalid() {
    return new BackendError(
      400,
      'INVALID_BUSINESS_INQUIRY',
      'Please check the inquiry details.',
    );
  }
}
