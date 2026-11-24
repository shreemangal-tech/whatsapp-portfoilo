/** Operational wording is owner content, never an application default.
 * These structural checks cannot prove semantic truth or customer consent.
 * An authorization must be rechecked at the final send boundary.
 */
export interface ApprovedOperationalCopy {
  clinicId: string;
  purpose: string;
  locale: string;
  revision: string;
  text: string;
  approvedBy: string;
  approvedAt: string;
  state: 'APPROVED' | 'DRAFT' | 'REVOKED';
}
export interface OperationalRequest {
  clinicId: string;
  purpose: string;
  locale: string;
  revision: string;
  now: Date;
  serviceWindowOpen: boolean;
  humanActive: boolean;
  // Trusted code supplies the durable outcome. No model-produced boolean.
  outcomeCommitted: boolean;
}

/** No default text, no locale fallback and no proof-by-presence. */
export function selectApprovedOperationalCopy(
  entries: readonly ApprovedOperationalCopy[],
  request: OperationalRequest,
):
  | { kind: 'APPROVED'; text: string; revision: string }
  | { kind: 'BLOCKED'; reason: string } {
  if (!request.serviceWindowOpen)
    return { kind: 'BLOCKED', reason: 'TEMPLATE_REQUIRED' };
  if (request.humanActive) return { kind: 'BLOCKED', reason: 'HUMAN_ACTIVE' };
  if (!request.outcomeCommitted)
    return { kind: 'BLOCKED', reason: 'OUTCOME_NOT_COMMITTED' };
  const candidates = entries.filter(
    (item) =>
      item.clinicId === request.clinicId &&
      item.purpose === request.purpose &&
      item.locale === request.locale &&
      item.revision === request.revision,
  );
  const copy = candidates[0];
  if (
    candidates.length !== 1 ||
    copy?.state !== 'APPROVED' ||
    !copy.approvedBy.trim() ||
    !Number.isFinite(Date.parse(copy.approvedAt)) ||
    !Number.isFinite(request.now.getTime()) ||
    Date.parse(copy.approvedAt) > request.now.getTime() ||
    !copy.text.trim() ||
    copy.text.length > 4096
  )
    return { kind: 'BLOCKED', reason: 'OWNER_COPY_UNAVAILABLE' };
  return { kind: 'APPROVED', text: copy.text, revision: copy.revision };
}
