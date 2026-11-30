/** Short-lived transport aliases. Raw identifiers remain authoritative in PostgreSQL. */
const digestReference =
  /^(?:[a-f0-9]{32,64}|(?:slot|action|availability|memact):[a-f0-9]{32,64}|customer-memory:[a-f0-9-]+:\d+)$/iu;

const referenceFields = new Set([
  'spanIds',
  'sourceSpanId',
  'spanId',
  'sourceSpans',
  'confirmationSpanId',
  'unresolvedSpanIds',
  'nonResolvingSpanIds',
  'omittedSpanIds',
  'evidenceIds',
  'evidenceRefs',
  'evidenceId',
  'readEvidenceId',
  'allowedEvidenceIds',
  'requiredEvidenceBySpan',
  'slotRef',
  'offeredSlotRefs',
  'factRef',
  'objectiveRef',
]);

/** Exact field-level translation only: never rewrite natural-language source or reply text. */
export class TurnModelAliases {
  private readonly aliases = new Map<string, string>();
  private readonly originals = new Map<string, string>();

  private alias(raw: string): string {
    const existing = this.aliases.get(raw);
    if (existing) return existing;
    const value = 'ref_' + String(this.aliases.size + 1);
    this.aliases.set(raw, value);
    this.originals.set(value, raw);
    return value;
  }

  private translate(
    value: unknown,
    field: string,
    encode: boolean,
    parent = '',
  ): unknown {
    if (typeof value === 'string') {
      const reference =
        referenceFields.has(field) ||
        (encode && field === 'id' && parent === 'spans');
      if (!reference) return value;
      return encode
        ? digestReference.test(value)
          ? this.alias(value)
          : value
        : (this.originals.get(value) ?? value);
    }
    if (Array.isArray(value))
      return (value as unknown[]).map((item) =>
        this.translate(item, field, encode, parent),
      );
    if (value === null || typeof value !== 'object' || value instanceof Date)
      return value;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, child]) => {
        const spanMap = field === 'requiredEvidenceBySpan';
        const outputKey =
          spanMap && encode && digestReference.test(key)
            ? this.alias(key)
            : key;
        return [
          outputKey,
          this.translate(child, spanMap ? field : key, encode, field),
        ];
      }),
    );
  }

  encode(value: object): object {
    return this.translate(value, '', true) as object;
  }

  decode(value: unknown): unknown {
    return this.translate(value, '', false);
  }
}
