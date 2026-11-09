import { createHmac, timingSafeEqual } from 'node:crypto';

/** Verifies the exact received bytes; this helper cannot send provider requests. */
export function verifyMetaWebhookSignature(
  appSecret: string | undefined,
  rawBody: Buffer,
  signature: string,
): boolean {
  if (appSecret === undefined || !/^sha256=[a-f0-9]{64}$/i.test(signature))
    return false;
  const supplied = Buffer.from(signature.slice(7), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}
