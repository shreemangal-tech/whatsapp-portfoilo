import { describe, expect, it } from 'vitest';
import { businessProfileSchema } from '@clinic/contracts';
import { configured } from './helpers/workflow-fixture.js';
import { db } from './helpers/whatsapp-fixture.js';

describe('personal business WhatsApp flow', () => {
  it('offers a simple owner menu and skips the internal doctor selector', async () => {
    const fixture = await configured(false, true, true);
    const businessId = fixture.c.clinicId;
    await db.doc(`clinics/${businessId}/settings/business`).set(
      businessProfileSchema.parse({
        id: businessId,
        name: 'Acme Advisory',
        ownerName: 'Alex CEO',
        category: 'EXECUTIVE',
        description: 'Private business consultations.',
        website: null,
        phone: null,
        email: null,
        updatedAt: fixture.now().toISOString(),
      }),
    );

    const menu = await fixture.send({ text: 'menu' });
    expect(fixture.choices(menu.message).map((choice) => choice.title)).toEqual(
      ['Book a meeting', 'My bookings', 'Send an inquiry'],
    );
    expect(
      menu.message.type === 'INTERACTIVE' ? menu.message.body : '',
    ).toContain('Acme Advisory');
    const servicePrompt = await fixture.pick(menu.message, 'Book a meeting');
    expect(
      fixture.choices(servicePrompt.message).map((choice) => choice.title),
    ).toContain(Array.from(fixture.service.name).slice(0, 24).join(''));
    const dates = await fixture.pick(
      servicePrompt.message,
      fixture.service.name,
    );
    const offered = fixture
      .choices(dates.message)
      .map((choice) => choice.title);
    expect(offered).toContain(fixture.day);
    expect(offered).not.toContain(fixture.doctor.name);

    const newMenu = await fixture.send({ text: 'menu' });
    const inquiry = await fixture.pick(newMenu.message, 'Send an inquiry');
    expect(inquiry.message).toEqual({
      type: 'TEXT',
      text: 'Please send your inquiry here. The business owner can review it and reply directly on WhatsApp. Automated replies are now paused.',
    });
    const conversation = await fixture
      .col('conversations')
      .doc(fixture.source.conversationId)
      .get();
    expect(conversation.data()?.mode).toBe('HUMAN');
  });
});
