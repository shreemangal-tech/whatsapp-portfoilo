import { createHash } from 'node:crypto';

export type PortfolioAiProvider = 'openrouter' | 'groq' | 'rapidrouter';
type Setting = 'key' | 'default' | 'analyzer' | 'verifier' | 'lead';
type ReadEnv = (name: string) => string | undefined;
const readProcessEnv: ReadEnv = (name) => process.env[name];

export function selectedPortfolioAiProvider(): PortfolioAiProvider | null {
  const configured = process.env.AI_PROVIDER?.trim();
  const value = configured?.length ? configured : 'openrouter';
  return value === 'openrouter' || value === 'groq' || value === 'rapidrouter'
    ? value
    : null;
}

// RapidRouter privacy is an account policy, not an OpenRouter request field.

export function rapidrouterPrivacyApproved(): boolean {
  return (
    process.env.RAPIDROUTER_ZDR_CONFIRMED === 'true' &&
    process.env.RAPIDROUTER_TRAINING_DISABLED_CONFIRMED === 'true' &&
    process.env.RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED === 'true' &&
    (!process.env.RAPIDROUTER_BASE_URL ||
      process.env.RAPIDROUTER_BASE_URL === 'https://rapidrouter.ai/api/v1')
  );
}
export function portfolioV2DeadlineMs(): number {
  return selectedPortfolioAiProvider() === 'rapidrouter' ? 45_000 : 40_000;
}

/** Groq ZDR is an organization setting, not an inference request parameter.
 * These operator attestations are not a provider-side proof of the account tier.
 */
export function groqPrivacyApproved(): boolean {
  return (
    process.env.GROQ_ZDR_CONFIRMED === 'true' &&
    process.env.GROQ_FREE_TIER_CONFIRMED === 'true'
  );
}

export function portfolioAiSetting(
  setting: Setting,
  read: ReadEnv = readProcessEnv,
): string | undefined {
  const provider = selectedPortfolioAiProvider();
  if (provider === null) return undefined;
  if (provider === 'rapidrouter') {
    if (!rapidrouterPrivacyApproved()) return undefined;
    const name =
      setting === 'key' ? 'RAPIDROUTER_API_KEY' : 'RAPIDROUTER_MODEL';
    const value = read(name)?.trim();
    return value?.length ? value : undefined;
  }
  if (provider === 'openrouter') {
    const names: Record<Setting, string> = {
      key: 'OPENROUTER_API_KEY',
      default: 'OPENROUTER_MODEL',
      analyzer: 'PORTFOLIO_ANALYZER_MODEL',
      verifier: 'PORTFOLIO_VERIFIER_MODEL',
      lead: 'OPENROUTER_MODEL',
    };
    const value = read(names[setting])?.trim();
    return value?.length ? value : undefined;
  }
  if (!groqPrivacyApproved()) return undefined;
  const names: Record<Setting, string> = {
    key: 'GROQ_API_KEY',
    default: 'GROQ_MODEL',
    analyzer: 'GROQ_ANALYZER_MODEL',
    verifier: 'GROQ_VERIFIER_MODEL',
    lead: 'GROQ_LEAD_MODEL',
  };
  const value = read(names[setting])?.trim();
  if (value) return value;
  const fallback = setting === 'lead' ? read('GROQ_MODEL')?.trim() : undefined;
  return fallback?.length ? fallback : undefined;
}

type JsonRecord = Record<string, unknown>;
function record(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

/** Instruction outline only; response_format retains the complete wire schema. */
export function groqStructuralContract(schema: object): string {
  function describe(raw: unknown): string {
    const node = record(raw);
    if (!node) throw new Error('GROQ_INVALID_STRUCTURAL_CONTRACT');
    if (Array.isArray(node.oneOf))
      return `(${node.oneOf.map(describe).join('|')})`;
    if (Array.isArray(node.anyOf))
      return `(${node.anyOf.map(describe).join('|')})`;
    if (node.const !== undefined) return JSON.stringify(node.const);
    if (Array.isArray(node.enum))
      return node.enum.map((value: unknown) => JSON.stringify(value)).join('|');
    const properties = record(node.properties);
    if (node.type === 'object' || properties)
      return `{${Object.entries(properties ?? {})
        .map(
          ([name, value]) =>
            `${name}${Array.isArray(node.required) && node.required.includes(name) ? '' : '?'}:${describe(value)}`,
        )
        .join(',')}}`;
    if (node.type === 'array') return `[${describe(node.items)}]`;
    if (
      Array.isArray(node.type) &&
      node.type.every((type) => typeof type === 'string')
    )
      return node.type.join('|');
    if (typeof node.type === 'string') return node.type;
    throw new Error('GROQ_INVALID_STRUCTURAL_CONTRACT');
  }
  const properties = record(record(schema)?.properties);
  const unitProperties = record(
    record(record(properties?.units)?.items)?.properties,
  );
  const evidenceInstruction =
    unitProperties && Object.hasOwn(unitProperties, 'evidenceIds')
      ? ' Every reply unit must cite at least one valid supplied evidence ID appropriate to its content. Never invent IDs or attach unrelated evidence. If no supplied evidence supports a unit, omit it and leave its request unresolved; never emit empty evidenceIds.'
      : '';
  return describe(schema) + evidenceInstruction;
}

/** Preserve the original domain validators. Only adapt the wire schema:
 * Groq strict mode requires every property and closed objects. Optional
 * properties use null on the wire and are restored to omission below.
 * Existing required nullable fields keep their original meaning.
 */
export function groqWireSchema(schema: object): object {
  function visit(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(visit);
    const node = record(value);
    if (!node) return value;
    if (node.$ref !== undefined) {
      // Domain schemas currently inline their objects; do not silently
      // normalize optional fields through an unhandled reference.
      throw new Error('GROQ_UNSUPPORTED_SCHEMA_REF');
    }
    const result: JsonRecord = { ...node };
    // Zod emits a dialect marker and discriminated oneOf branches. The
    // current action union is mutually exclusive by its capability literal.
    delete result.$schema;
    if (Array.isArray(node.oneOf)) {
      if (!disjointCapabilityUnion(node.oneOf))
        throw new Error('GROQ_UNSUPPORTED_SCHEMA_UNION');
      delete result.oneOf;
      result.anyOf = node.oneOf.map(visit);
    } else if (Array.isArray(node.anyOf)) {
      result.anyOf = node.anyOf.map(visit);
    }
    if (Object.hasOwn(node, 'const')) {
      result.enum = [node.const];
      delete result.const;
    }
    const properties = record(node.properties);
    if (node.type === 'object' || properties) {
      if (node.additionalProperties !== false)
        throw new Error('GROQ_OPEN_OBJECT_SCHEMA');
      const required = new Set(
        Array.isArray(node.required) ? node.required : [],
      );
      result.properties = Object.fromEntries(
        Object.entries(properties ?? {}).map(([name, property]) => [
          name,
          required.has(name)
            ? visit(property)
            : { anyOf: [visit(property), { type: 'null' }] },
        ]),
      );
      const propertyNames = Object.keys(properties ?? {});
      // Groq treats an empty properties map as missing when required is present.
      // A closed empty object needs no required keyword: no keys are permitted.
      if (propertyNames.length) result.required = propertyNames;
      else delete result.required;
    }
    if (node.items !== undefined) result.items = visit(node.items);
    if (node.$defs !== undefined) {
      const definitions = record(node.$defs);
      if (!definitions) throw new Error('GROQ_INVALID_SCHEMA_DEFS');
      result.$defs = Object.fromEntries(
        Object.entries(definitions).map(([name, definition]) => [
          name,
          visit(definition),
        ]),
      );
    }
    return result;
  }
  return visit(schema) as object;
}

function capabilityLiteral(value: unknown): string | undefined {
  const properties = record(record(value)?.properties);
  const capability = record(properties?.capability);
  if (typeof capability?.const === 'string') return capability.const;
  const values = capability?.enum;
  return Array.isArray(values) &&
    values.length === 1 &&
    typeof values[0] === 'string'
    ? values[0]
    : undefined;
}

function disjointCapabilityUnion(branches: unknown[]): boolean {
  const literals = branches.map(capabilityLiteral);
  return (
    literals.length > 0 &&
    literals.every((literal) => literal !== undefined) &&
    new Set(literals).size === literals.length
  );
}

/** Normalize only the optional fields represented as null by the strict
 * transport schema. Unknown fields and required nulls are not discarded;
 * the existing application validators still reject malformed proposals.
 */
export function restoreGroqOptionals(value: unknown, schema: object): unknown {
  function visit(input: unknown, raw: unknown): unknown {
    const node = record(raw);
    if (!node) return input;
    const branches = Array.isArray(node.oneOf) ? node.oneOf : node.anyOf;
    if (Array.isArray(branches)) {
      const inputRecord = record(input);
      if (inputRecord && disjointCapabilityUnion(branches)) {
        const branch: unknown = branches.find(
          (candidate) =>
            capabilityLiteral(candidate) === inputRecord.capability,
        );
        return branch === undefined ? input : visit(input, branch);
      }
      // Only descend into an unambiguous object/array branch of a nullable
      // union. Otherwise leave it to the existing domain validator.
      const kind = Array.isArray(input) ? 'array' : inputRecord ? 'object' : '';
      const matching = branches.filter(
        (branch) => record(branch)?.type === kind,
      );
      return matching.length === 1 ? visit(input, matching[0]) : input;
    }
    if (Array.isArray(input)) {
      return input.map((item) => visit(item, node.items));
    }
    const inputRecord = record(input);
    const properties = record(node.properties);
    if (!inputRecord || !properties) return input;
    const required = new Set(Array.isArray(node.required) ? node.required : []);
    return Object.fromEntries(
      Object.entries(inputRecord).flatMap(([name, item]) => {
        if (
          Object.hasOwn(properties, name) &&
          !required.has(name) &&
          item === null
        )
          return [];
        return [[name, visit(item, properties[name])]];
      }),
    );
  }
  return visit(value, schema);
}

interface Cooldown {
  until: number;
  outcome: 'rate_limited' | 'provider_rejected' | 'transport_error';
}
const cooldowns = new Map<string, Cooldown>();
function credentialId(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Per-process circuit guard; Groq still enforces organization-wide quotas.
 * No background retry loop, provider fallback or blocking sleep.
 */
export function groqCooldown(
  key: string,
  now = Date.now(),
): Cooldown | undefined {
  const id = credentialId(key);
  const entry = cooldowns.get(id);
  if (entry && entry.until > now) return entry;
  cooldowns.delete(id);
  return undefined;
}

export function recordGroqFailure(
  key: string,
  status: number,
  retryAfter: string | null,
  now = Date.now(),
): void {
  let outcome: Cooldown['outcome'];
  let delay: number;
  if (status === 401 || status === 402 || status === 403) {
    outcome = 'provider_rejected';
    delay = 15 * 60_000;
  } else if (status === 429) {
    outcome = 'rate_limited';
    const seconds = retryAfter === null ? NaN : Number(retryAfter);
    const requested = Number.isFinite(seconds)
      ? seconds * 1000
      : retryAfter === null
        ? NaN
        : Date.parse(retryAfter) - now;
    delay = Number.isFinite(requested)
      ? Math.max(1000, Math.min(24 * 60 * 60_000, requested))
      : 60_000;
  } else if (status >= 500) {
    outcome = 'transport_error';
    delay = 5000;
  } else {
    return;
  }
  const id = credentialId(key);
  const previous = cooldowns.get(id);
  if (previous && previous.until >= now + delay) return;
  if (cooldowns.size >= 128 && !cooldowns.has(id)) {
    const oldest = cooldowns.keys().next().value;
    if (oldest !== undefined) cooldowns.delete(oldest);
  }
  cooldowns.set(id, { until: now + delay, outcome });
}
