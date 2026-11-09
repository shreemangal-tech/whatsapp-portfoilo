import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPortalCredential } from '@clinic/security';
import { WhatsAppCredentialVault } from '../src/whatsapp/credential-vault.js';
import {
  notificationDescriptorSchema,
  outboundJobSchema,
} from '../src/whatsapp/outbound-records.js';

describe('notification token isolation', () => {
  it('encrypts canonical credentials with tenant/notification/purpose AAD and supports key rotation', () => {
    const cid = randomUUID(),
      id = randomUUID(),
      token = createPortalCredential(),
      key = randomBytes(32).toString('hex');
    const one = new WhatsAppCredentialVault(1, key),
      two = new WhatsAppCredentialVault(2, randomBytes(32).toString('hex'), {
        '1': key,
      });
    const sealed = one.sealPortalToken(cid, id, token);
    expect(sealed.encryptedToken).not.toContain(token);
    expect(two.openPortalToken(cid, id, sealed)).toBe(token);
    expect(() => two.openPortalToken(randomUUID(), id, sealed)).toThrow();
    expect(() => two.openPortalToken(cid, randomUUID(), sealed)).toThrow();
    expect(() =>
      new WhatsAppCredentialVault(
        2,
        randomBytes(32).toString('hex'),
      ).openPortalToken(cid, id, sealed),
    ).toThrow();
    const code = one.sealPortalCode(cid, id, '123456');
    expect(() =>
      one.openPortalToken(cid, id, {
        encryptedToken: code.encryptedCode,
        keyVersion: code.keyVersion,
      }),
    ).toThrow();
    expect(() => one.sealPortalToken(cid, id, 'invalid')).toThrow(
      'PORTAL_TOKEN_INVALID',
    );
  });
  it('requires a matching SYSTEM notification origin/content and no fabricated staff actor', () => {
    const id = randomUUID(),
      notificationId = randomUUID();
    const descriptor = notificationDescriptorSchema.parse({
      type: 'APPOINTMENT_NOTIFICATION',
      notificationId,
      deliveryMode: 'TEXT',
      template: null,
    });
    const job = {
      id,
      clinicId: randomUUID(),
      conversationId: randomUUID(),
      connectionId: randomUUID(),
      connectionRevision: randomUUID(),
      providerAppId: '123',
      phoneNumberId: '456',
      peerE164: '+14155550101',
      automationEpoch: null,
      actor: null,
      origin: { type: 'APPOINTMENT_NOTIFICATION', notificationId },
      content: descriptor,
      status: 'PENDING',
      attempts: 0,
      failureCode: null,
      reviewRequired: false,
      workPending: true,
      nextAttemptAt: new Date().toISOString(),
      leaseId: null,
      leaseUntil: null,
      providerMessageId: null,
      confirmedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    expect(outboundJobSchema.safeParse(job).success).toBe(true);
    expect(
      outboundJobSchema.safeParse({
        ...job,
        origin: {
          type: 'APPOINTMENT_NOTIFICATION',
          notificationId: randomUUID(),
        },
      }).success,
    ).toBe(false);
    expect(
      outboundJobSchema.safeParse({ ...job, origin: { type: 'STAFF' } })
        .success,
    ).toBe(false);
    expect(
      outboundJobSchema.safeParse({
        ...job,
        content: { ...descriptor, deliveryMode: 'TEMPLATE' },
      }).success,
    ).toBe(false);
  });
});
