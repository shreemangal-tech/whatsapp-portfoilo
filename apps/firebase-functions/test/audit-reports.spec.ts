import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { publicAuditId, sourceAuditId } from '../src/reports/audit-id.js';
import { auditRecord, redactAuditValue } from '../src/reports/audit-record.js';

const id = '12345678-1234-4234-8234-123456789abc';
describe('audit compatibility and credential boundary', () => {
  it.each([
    '00000000000000000000',
    'zzzzzzzzzzzzzzzzzzzz',
    'ABCDEFGHIJKLMNOPQRST',
    'aB2cD3eF4gH5iJ6kL7mN',
  ])(
    'round trips the complete legacy identifier %s in a UUID cursor',
    (source) => {
      const result = publicAuditId(source);
      expect(z.uuid().safeParse(result).success).toBe(true);
      expect(result[14]).toBe('8');
      expect(sourceAuditId(result)).toBe(source);
    },
  );
  it('preserves UUIDs, rejects path injection and bounds the reserved namespace', () => {
    expect(publicAuditId(id.toUpperCase())).toBe(id);
    expect(sourceAuditId(id.toUpperCase())).toBe(id);
    expect(sourceAuditId('../foreign')).toBeNull();
    expect(sourceAuditId('ffffffff-ffff-8fff-bfff-ffffffffffff')).toBeNull();
    expect(() => publicAuditId('invalid')).toThrow('AUDIT_ID_INVALID');
    expect(() => publicAuditId(publicAuditId('00000000000000000000'))).toThrow(
      'AUDIT_ID_NAMESPACE_RESERVED',
    );
  });
  it('redacts nested credential keys without altering operational facts or input', () => {
    const value = {
      access_token: 'credential',
      nested: [
        {
          passwordHash: 'private',
          refreshToken: 'private',
          token: 'private',
          encryptedAccessToken: 'private',
          portalTokenHash: 'private',
          signingKey: 'private',
          key: 'private',
          tokenNumber: 12,
          appointmentId: id,
          status: 'CONFIRMED',
        },
      ],
      _commitFence: 'private',
      notes: 'Received offline',
    };
    const result = redactAuditValue(value);
    expect(JSON.stringify(result)).not.toContain('private');
    expect(result).toMatchObject({
      access_token: '[REDACTED]',
      notes: 'Received offline',
      nested: [{ tokenNumber: 12, appointmentId: id, status: 'CONFIRMED' }],
    });
    expect(value.access_token).toBe('credential');
    expect(value.nested[0]?.passwordHash).toBe('private');
  });
  it('normalizes actual metadata-only history and excludes payloads from summaries', () => {
    const event = auditRecord(id, id, {
      action: 'TEAM_UPDATED',
      actorUserId: id,
      entityType: 'CLINIC_USER',
      entityId: id,
      metadata: { activeSessionsRevoked: true },
      createdAt: '2026-10-22T00:00:00.000Z',
    });
    expect(event.summary).toMatchObject({
      actorType: 'USER',
      actorUserId: id,
      requestId: 'native-audit:' + id,
    });
    expect(event.summary).not.toHaveProperty('after');
    expect(event.details()).toMatchObject({
      before: null,
      after: { activeSessionsRevoked: true },
    });
  });
  it('preserves explicit null changes and opaque source entity facts', () => {
    const row = {
      action: 'DELIVERY_RECOVERED',
      entityType: 'WHATSAPP_WEBHOOK',
      entityId: 'a'.repeat(64),
      createdAt: '2026-10-22T00:00:00.000Z',
      before: null,
      after: { messageId: id },
    };
    const event = auditRecord(id, id, row);
    expect(event.summary).toMatchObject({
      actorType: 'SYSTEM',
      actorUserId: null,
      entityId: null,
    });
    expect(event.details().after).toEqual({
      sourceEntityId: row.entityId,
      changes: { messageId: id },
    });
    expect(
      auditRecord(id, id, {
        ...row,
        entityId: id,
        after: null,
        metadata: { stale: true },
      }).details().after,
    ).toBeNull();
  });
  it('fails closed on conflicting tenant ownership and invalid actor identifiers', () => {
    const row = {
      action: 'PATIENT_CREATED',
      entityType: 'PATIENT',
      entityId: id,
      createdAt: '2026-10-22T00:00:00.000Z',
    };
    expect(() =>
      auditRecord(id, id, {
        ...row,
        clinicId: '22345678-1234-4234-8234-123456789abc',
      }),
    ).toThrow('Clinic audit history is inconsistent.');
    expect(() =>
      auditRecord(id, id, { ...row, actorUserId: 'invalid' }),
    ).toThrow('Clinic audit history is inconsistent.');
  });
});
