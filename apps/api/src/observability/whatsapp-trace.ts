import { createHash } from 'node:crypto';

/** Correlate webhook, conversation and send logs without printing customer text,
 * phone numbers, provider message IDs or credentials. */
export function traceWhatsappSource(source: string | null | undefined): string | null {
  return source
    ? createHash('sha256').update(source).digest('hex').slice(0, 16)
    : null;
}
