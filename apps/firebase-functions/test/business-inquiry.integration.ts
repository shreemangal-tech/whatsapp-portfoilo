import { describe, expect, it } from 'vitest';
import { FirebaseInboxService } from '../src/inbox/inbox.service.js';
import { FirebaseBusinessInquiryService } from '../src/business/business-inquiry.service.js';
import { configured } from './helpers/workflow-fixture.js';
import { db, access, fixture } from './helpers/whatsapp-fixture.js';

describe('business inquiries with genuine WhatsApp conversations', () => {
  it('uses real inbound chats and persists owner-only follow-up notes', async () => {
    const s = await configured(false, true, true);
    const service = new FirebaseBusinessInquiryService(
      db,
      access,
      new FirebaseInboxService(db, access, s.now),
      s.now,
    );
    const id = s.source.conversationId;
    const first = await service.get(s.c.actor, s.c.clinicId, id);
    expect(first).toMatchObject({
      id,
      businessId: s.c.clinicId,
      status: 'NEW',
      notes: '',
    });
    const changed = await service.update(s.c.actor, s.c.clinicId, id, {
      status: 'FOLLOW_UP',
      notes: 'Call on Tuesday',
    });
    expect(changed).toMatchObject({
      status: 'FOLLOW_UP',
      notes: 'Call on Tuesday',
    });
    expect(await service.get(s.c.actor, s.c.clinicId, id)).toEqual(changed);
    const result = await service.list(s.c.actor, s.c.clinicId, {
      status: 'FOLLOW_UP',
      limit: '10',
    });
    expect(result.some((entry) => entry.inquiry.id === id)).toBe(true);
    expect(
      result.find((entry) => entry.inquiry.id === id)?.conversation.id,
    ).toBe(id);
    await expect(
      service.update(s.c.actor, s.c.clinicId, id, { notes: 'a'.repeat(2001) }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects another owner and foreign conversation identifiers', async () => {
    const s = await configured(false, true, true);
    const secondOwner = await fixture();
    const service = new FirebaseBusinessInquiryService(
      db,
      access,
      new FirebaseInboxService(db, access, s.now),
      s.now,
    );
    const id = s.source.conversationId;
    await expect(
      service.get(secondOwner.actor, s.c.clinicId, id),
    ).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.update(secondOwner.actor, s.c.clinicId, id, { status: 'WON' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.get(secondOwner.actor, secondOwner.clinicId, id),
    ).rejects.toMatchObject({
      status: 404,
    });
  });
});
