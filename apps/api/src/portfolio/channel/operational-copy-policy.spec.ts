import { describe, expect, it } from 'vitest';
import {
  selectApprovedOperationalCopy,
  type ApprovedOperationalCopy,
  type OperationalRequest,
} from './operational-copy-policy.js';

const copy: ApprovedOperationalCopy = {
  clinicId: 'fixture',
  purpose: 'RECOVERY',
  locale: 'hi-IN',
  revision: '2',
  text: 'Owner fixture',
  approvedBy: 'owner',
  approvedAt: '2026-11-24T10:00:00Z',
  state: 'APPROVED',
};
const request: OperationalRequest = {
  clinicId: copy.clinicId,
  purpose: copy.purpose,
  locale: copy.locale,
  revision: copy.revision,
  now: new Date('2026-11-24T11:00:00Z'),
  serviceWindowOpen: true,
  humanActive: false,
  outcomeCommitted: true,
};
describe('P2 owner-approved operational copy policy', () => {
  it('selects only the exact current approved copy', () => {
    expect(selectApprovedOperationalCopy([copy], request)).toEqual({
      kind: 'APPROVED',
      text: copy.text,
      revision: '2',
    });
    for (const changed of [
      { ...request, locale: 'en' },
      { ...request, revision: '3' },
      { ...request, clinicId: 'other' },
    ]) {
      expect(selectApprovedOperationalCopy([copy], changed).kind).toBe(
        'BLOCKED',
      );
    }
  });
  it('rejects draft, revoked, duplicate, future approval and missing copy', () => {
    for (const entries of [
      [],
      [copy, copy],
      [{ ...copy, state: 'DRAFT' as const }],
      [{ ...copy, state: 'REVOKED' as const }],
      [{ ...copy, approvedAt: '2026-11-25T00:00:00Z' }],
    ]) {
      expect(selectApprovedOperationalCopy(entries, request).kind).toBe(
        'BLOCKED',
      );
    }
  });
  it('requires a committed outcome, open window and no human takeover', () => {
    expect(
      selectApprovedOperationalCopy([copy], {
        ...request,
        serviceWindowOpen: false,
      }),
    ).toEqual({ kind: 'BLOCKED', reason: 'TEMPLATE_REQUIRED' });
    expect(
      selectApprovedOperationalCopy([copy], { ...request, humanActive: true })
        .kind,
    ).toBe('BLOCKED');
    expect(
      selectApprovedOperationalCopy([copy], {
        ...request,
        outcomeCommitted: false,
      }).kind,
    ).toBe('BLOCKED');
  });
});
