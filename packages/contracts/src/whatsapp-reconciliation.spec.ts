import { describe, expect, it } from 'vitest';
import { reconcileWhatsappOperationSchema } from './whatsapp-reconciliation.js';

const valid = {
  outcome: 'APPLIED',
  evidenceReference: 'INC-2026-0001',
  requestsSettled: true,
  expectedConnectionRevision: '10000000-0000-4000-8000-000000000001',
  expectedLeaseId: '10000000-0000-4000-8000-000000000002',
  password: 'synthetic password',
};
describe('explicit provider reconciliation contract', () => {
  it('requires affirmative settlement, original dispatch fences and password confirmation', () => {
    expect(reconcileWhatsappOperationSchema.safeParse(valid).success).toBe(
      true,
    );
    for (const patch of [
      { requestsSettled: false },
      { requestsSettled: undefined },
      { expectedLeaseId: null },
      { expectedConnectionRevision: undefined },
      { password: '' },
      { outcome: 'RETRY' },
    ])
      expect(
        reconcileWhatsappOperationSchema.safeParse({ ...valid, ...patch })
          .success,
      ).toBe(false);
  });
  it('rejects arbitrary readiness fields and evidence containing URL queries or free-form notes', () => {
    for (const patch of [
      { ready: true },
      { clinicId: valid.expectedConnectionRevision },
      { evidenceReference: 'https://provider.invalid/?access_token=secret' },
      { evidenceReference: 'patient free text' },
    ])
      expect(
        reconcileWhatsappOperationSchema.safeParse({ ...valid, ...patch })
          .success,
      ).toBe(false);
  });
});
