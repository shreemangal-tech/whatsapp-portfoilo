import { createHash } from 'node:crypto';
import { z } from 'zod';

export const contactFields = ['customerName', 'businessName', 'language', 'role', 'contactPreference'] as const;
export const objectiveFields = ['budget', 'requirement', 'timeline', 'customerClaimedQuote'] as const;
export const memoryProposalSchema = z.strictObject({
  field: z.enum([...contactFields, ...objectiveFields]),
  inquiryId: z.uuid().nullable(),
  messageId: z.uuid(),
  startUtf16: z.number().int().nonnegative(),
  endUtf16: z.number().int().positive(),
  quote: z.string().min(1).max(1000),
});
export type MemoryProposal = z.infer<typeof memoryProposalSchema>;

export function validateMemorySource(
  raw: unknown,
  messages: readonly { id: string; text: string; observedAt: Date }[],
) {
  const proposal = memoryProposalSchema.parse(raw);
  const contactScoped = (contactFields as readonly string[]).includes(proposal.field);
  if (contactScoped !== (proposal.inquiryId === null)) throw new Error('MEMORY_SCOPE_INVALID');
  const message = messages.find(({ id }) => id === proposal.messageId);
  if (!message || !Number.isFinite(message.observedAt.getTime()) ||
      proposal.startUtf16 >= proposal.endUtf16 ||
      proposal.endUtf16 > message.text.length ||
      message.text.slice(proposal.startUtf16, proposal.endUtf16) !== proposal.quote)
    throw new Error('MEMORY_SOURCE_INVALID');
  const value = proposal.quote.trim();
  if (!value || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u.test(value)) throw new Error('MEMORY_VALUE_INVALID');
  // Exact customer text only; semantic evidence still requires independent
  // review. Monetary values are customer claims, never official prices.
  return {
    ...proposal,
    observedAt: message.observedAt,
    value: { kind: 'CUSTOMER_STATED_TEXT', text: value },
    idempotencyKey: createHash('sha256').update(JSON.stringify([
      proposal.field, proposal.inquiryId, proposal.messageId,
      proposal.startUtf16, proposal.endUtf16,
    ])).digest('hex'),
  };
}
