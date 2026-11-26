import { createHash } from 'node:crypto';
import { z } from 'zod';

export const contactFields = [
  'customerName',
  'businessName',
  'language',
  'role',
  'contactPreference',
] as const;
export const objectiveFields = [
  'budget',
  'requirement',
  'timeline',
  'customerClaimedQuote',
] as const;
export const memoryProposalSchema = z.strictObject({
  field: z.enum([...contactFields, ...objectiveFields]),
  inquiryId: z.uuid().nullable(),
  messageId: z.uuid(),
  startUtf16: z.number().int().nonnegative(),
  endUtf16: z.number().int().positive(),
  quote: z.string().min(1).max(1000),
});
export type MemoryProposal = z.infer<typeof memoryProposalSchema>;

export function assertSafeMemoryText(raw: string): string {
  const value = raw.trim();
  const containsUnsafeControl = Array.from(value).some((character) => {
    const point = character.codePointAt(0) ?? 0;
    return (
      point <= 8 ||
      point === 11 ||
      point === 12 ||
      (point >= 14 && point <= 31) ||
      (point >= 127 && point <= 159) ||
      (point >= 0x202a && point <= 0x202e) ||
      (point >= 0x2066 && point <= 0x2069)
    );
  });
  if (!value || containsUnsafeControl) throw new Error('MEMORY_VALUE_INVALID');
  return value;
}

export function validateMemorySource(
  raw: unknown,
  messages: readonly { id: string; text: string; observedAt: Date }[],
) {
  const proposal = memoryProposalSchema.parse(raw);
  const contactScoped = (contactFields as readonly string[]).includes(
    proposal.field,
  );
  if (contactScoped !== (proposal.inquiryId === null))
    throw new Error('MEMORY_SCOPE_INVALID');
  const message = messages.find(({ id }) => id === proposal.messageId);
  if (
    !message ||
    !Number.isFinite(message.observedAt.getTime()) ||
    proposal.startUtf16 >= proposal.endUtf16 ||
    proposal.endUtf16 > message.text.length ||
    message.text.slice(proposal.startUtf16, proposal.endUtf16) !==
      proposal.quote
  )
    throw new Error('MEMORY_SOURCE_INVALID');
  const value = assertSafeMemoryText(proposal.quote);
  // Exact customer text only; semantic evidence still requires independent
  // review. Monetary values are customer claims, never official prices.
  return {
    ...proposal,
    observedAt: message.observedAt,
    value: { kind: 'CUSTOMER_STATED_TEXT', text: value },
    idempotencyKey: createHash('sha256')
      .update(
        JSON.stringify([
          proposal.field,
          proposal.inquiryId,
          proposal.messageId,
          proposal.startUtf16,
          proposal.endUtf16,
        ]),
      )
      .digest('hex'),
  };
}
