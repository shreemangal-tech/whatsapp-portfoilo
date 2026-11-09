import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export const createPortalVerificationCode = () =>
  randomInt(0, 1_000_000).toString().padStart(6, '0');
export const portalVerificationDigest = (
  pepper: Uint8Array,
  id: string,
  code: string,
) => createHmac('sha256', pepper).update(`${id}:${code}`, 'utf8').digest('hex');
export function matchesPortalVerificationDigest(
  actual: string,
  expected: string,
) {
  const left = Buffer.from(actual, 'hex'),
    right = Buffer.from(expected, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}
