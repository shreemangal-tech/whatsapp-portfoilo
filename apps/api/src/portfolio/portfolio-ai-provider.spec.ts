import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  groqCooldown,
  groqWireSchema,
  groqStructuralContract,
  portfolioAiSetting,
  recordGroqFailure,
  restoreGroqOptionals,
  selectedPortfolioAiProvider,
  portfolioV2DeadlineMs,
} from './portfolio-ai-provider.js';
import { requestStructuredAnswer } from './portfolio-openrouter.service.js';
import { activeVerificationCompletionLimit } from './portfolio-ai-budget.js';
import { z } from 'zod';
import { analysisSchema } from './turns/analysis-contract.js';

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['status'],
  properties: {
    status: { type: 'string' },
    note: { type: 'string' },
  },
};
const format = {
  type: 'json_schema',
  json_schema: { name: 'provider_fixture', strict: true, schema },
} as const;
function groq() {
  vi.stubEnv('AI_PROVIDER', 'groq');
  vi.stubEnv('GROQ_ZDR_CONFIRMED', 'true');
  vi.stubEnv('GROQ_FREE_TIER_CONFIRMED', 'true');
  vi.stubEnv('GROQ_API_KEY', 'fixture-groq-key');
  vi.stubEnv('GROQ_MODEL', 'openai/gpt-oss-120b');
  vi.stubEnv('GROQ_VERIFIER_MODEL', 'openai/gpt-oss-20b');
}
function response(content: object) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: JSON.stringify(content) },
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 30 },
    }),
    { status: 200 },
  );
}
function request(key = 'fixture-groq-key', meter = vi.fn()) {
  return requestStructuredAnswer(
    key,
    'openai/gpt-oss-120b',
    new AbortController().signal,
    format,
    'Synthetic fixture only.',
    { sample: 'fixture' },
    512,
    meter,
  );
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('AI provider selection and privacy', () => {
  function rapidrouter() {
    vi.stubEnv('AI_PROVIDER', 'rapidrouter');
    vi.stubEnv('RAPIDROUTER_API_KEY', 'synthetic-rapidrouter-key');
    vi.stubEnv('RAPIDROUTER_MODEL', 'openai/gpt-oss-120b');
    vi.stubEnv('RAPIDROUTER_BASE_URL', 'https://rapidrouter.ai/api/v1');
    for (const name of [
      'RAPIDROUTER_ZDR_CONFIRMED',
      'RAPIDROUTER_TRAINING_DISABLED_CONFIRMED',
      'RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED',
    ])
      vi.stubEnv(name, 'true');
  }
  it('routes native RapidRouter calls to Together with original schema and no privacy-parameter assumptions', async () => {
    rapidrouter();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            provider: 'together',
            choices: [
              {
                finish_reason: 'stop',
                message: { content: '{"status":"ok"}' },
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 30, cost: 0.0001 },
          }),
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    expect(portfolioAiSetting('key')).toBe('synthetic-rapidrouter-key');
    for (const setting of ['default', 'analyzer', 'verifier', 'lead'] as const)
      expect(portfolioAiSetting(setting)).toBe('openai/gpt-oss-120b');
    expect(portfolioV2DeadlineMs()).toBe(45000);
    expect(activeVerificationCompletionLimit()).toBe(512);
    expect(await request('synthetic-rapidrouter-key')).toEqual({
      status: 'ok',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body: unknown = JSON.parse(init.body as string);
    expect(url).toBe('https://rapidrouter.ai/api/v1/chat/completions');
    expect(body).toMatchObject({
      reasoning: { effort: 'low' },
      response_format: format,
      provider: {
        only: ['together'],
        allow_fallbacks: false,
        require_parameters: true,
        max_price: { prompt: 0.15, completion: 0.6 },
      },
    });
    expect(body).not.toHaveProperty('provider.zdr');
    expect(body).not.toHaveProperty('provider.data_collection');
    expect(init.headers).toMatchObject({
      'X-RR-Cache': 'false',
      'X-OpenRouter-Cache': 'false',
    });
    expect(init.headers).not.toHaveProperty('Idempotency-Key');
  });
  it('rejects an unexpected RapidRouter route without accepting its output', async () => {
    rapidrouter();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({
              provider: 'other',
              choices: [
                {
                  finish_reason: 'stop',
                  message: { content: '{"status":"ok"}' },
                },
              ],
            }),
          ),
        ),
    );
    expect(await request()).toBeNull();
  });
  it.each([
    'RAPIDROUTER_ZDR_CONFIRMED',
    'RAPIDROUTER_TRAINING_DISABLED_CONFIRMED',
    'RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED',
  ])('fails closed without %s and never falls back', async (name) => {
    rapidrouter();
    vi.stubEnv(name, 'false');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(portfolioAiSetting('key')).toBeUndefined();
    expect(await request()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('keeps the original deadline for existing providers', () => {
    vi.stubEnv('AI_PROVIDER', 'openrouter');
    expect(portfolioV2DeadlineMs()).toBe(25000);
    groq();
    expect(portfolioV2DeadlineMs()).toBe(25000);
  });
  it('describes original V2 action unions, literals and optional references without changing the schema', () => {
    const original = z.toJSONSchema(analysisSchema);
    const before = JSON.stringify(original);
    const contract = groqStructuralContract(original);
    expect(contract).toContain('capability:"RECORD_MEMORY",input:{field:');
    expect(contract).toContain('inquiryRef?:string');
    expect(contract).toContain('objectiveSegmentRef?:string');
    expect(contract).toContain('sourceSpanId:string');
    expect(contract).toContain('capability:"NO_ACTION",input:{}');
    expect(JSON.stringify(original)).toBe(before);
  });

  it('grounds V2 memory proposals in the original schema without granting execution authority', async () => {
    vi.stubEnv('AI_PROVIDER', 'openrouter');
    const fetchMock = vi.fn().mockResolvedValue(response({ segments: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const original = {
      ...format,
      json_schema: {
        ...format.json_schema,
        name: 'portfolio_turn_analysis',
        schema: z.toJSONSchema(analysisSchema),
      },
    } as const;
    await requestStructuredAnswer(
      'synthetic-key',
      'openai/gpt-oss-120b',
      new AbortController().signal,
      original,
      'Original instructions.',
      { synthetic: true },
      2500,
    );
    const call = fetchMock.mock.calls[0] as [string, RequestInit];
    const payload = z
      .object({
        response_format: z.unknown(),
        messages: z.tuple([
          z.object({ content: z.string() }),
          z.object({ content: z.string() }),
        ]),
      })
      .parse(JSON.parse(call[1].body as string));
    expect(payload.response_format).toEqual(original);
    expect(payload.messages[1].content).toBe(
      JSON.stringify({ synthetic: true }),
    );
    expect(payload.messages[0].content).toContain('Original instructions.');
    expect(payload.messages[0].content).toContain(
      'even without an explicit request to remember',
    );
    expect(payload.messages[0].content).toContain('capability:"RECORD_MEMORY"');
    expect(payload.messages[0].content).toContain('require exactly one');
    expect(payload.messages[0].content).toContain('customerFacts.factRef');
    expect(payload.messages[0].content).toContain(
      'smallest exact contiguous substring',
    );
    expect(payload.messages[0].content).toContain(
      'never normalize or synthesize',
    );
    expect(payload.messages[0].content).toContain(
      'use CORRECT_MEMORY with its supplied factRef',
    );
    expect(payload.messages[0].content).toContain(
      'separate CREATE_INQUIRY segment',
    );
    expect(payload.messages[0].content).toContain(
      'independent authorization and evidence validation',
    );
  });
  it('defaults to the original OpenRouter configuration', () => {
    vi.stubEnv('AI_PROVIDER', '');
    vi.stubEnv('OPENROUTER_API_KEY', 'fixture-openrouter-key');
    expect(selectedPortfolioAiProvider()).toBe('openrouter');
    expect(portfolioAiSetting('key')).toBe('fixture-openrouter-key');
    expect(activeVerificationCompletionLimit()).toBe(40);
  });

  it('selects Groq without falling back to OpenRouter on missing privacy or key', () => {
    groq();
    vi.stubEnv('OPENROUTER_API_KEY', 'fixture-openrouter-key');
    expect(portfolioAiSetting('key')).toBe('fixture-groq-key');
    expect(portfolioAiSetting('verifier')).toBe('openai/gpt-oss-20b');
    expect(activeVerificationCompletionLimit()).toBe(512);
    vi.stubEnv('GROQ_ZDR_CONFIRMED', 'false');
    expect(portfolioAiSetting('key')).toBeUndefined();
    vi.stubEnv('AI_PROVIDER', 'unknown');
    expect(selectedPortfolioAiProvider()).toBeNull();
    expect(portfolioAiSetting('key')).toBeUndefined();
  });

  it('makes no network request if Groq privacy has not been attested', async () => {
    groq();
    vi.stubEnv('GROQ_ZDR_CONFIRMED', 'false');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(request()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the fixed Groq endpoint and strict schema without OpenRouter-only fields', async () => {
    groq();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(response({ status: 'ok', note: null }));
    vi.stubGlobal('fetch', fetchMock);
    const meter = vi.fn();
    await expect(request('fixture-groq-key', meter)).resolves.toEqual({
      status: 'ok',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const call = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(call[0]).toBe('https://api.groq.com/openai/v1/chat/completions');
    const payload: unknown = JSON.parse(call[1].body as string);
    expect(payload).toMatchObject({
      model: 'openai/gpt-oss-120b',
      max_completion_tokens: 512,
      reasoning_effort: 'low',
      response_format: {
        type: 'json_schema',
        json_schema: {
          strict: true,
          schema: { required: ['status', 'note'] },
        },
      },
    });
    expect(payload).not.toHaveProperty('provider');
    expect(payload).not.toHaveProperty('usage');
    expect(payload).not.toHaveProperty('max_tokens');
    expect(meter).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: 'response_received',
        usage: { prompt_tokens: 20, completion_tokens: 30 },
      }),
    );
  });

  it('preserves OpenRouter request fields and original schema', async () => {
    vi.stubEnv('AI_PROVIDER', 'openrouter');
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(request('fixture-openrouter-key')).resolves.toEqual({
      status: 'ok',
    });
    const call = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(call[0]).toBe('https://openrouter.ai/api/v1/chat/completions');
    const payload: unknown = JSON.parse(call[1].body as string);
    expect(payload).toMatchObject({
      max_tokens: 512,
      provider: {
        data_collection: 'deny',
        require_parameters: true,
        zdr: true,
      },
      response_format: format,
    });
    expect(payload).not.toHaveProperty('max_completion_tokens');
  });

  it('blocks repeated auth failures without switching providers', async () => {
    groq();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const meter = vi.fn();
    await expect(request('auth-failure-fixture', meter)).resolves.toBeNull();
    await expect(request('auth-failure-fixture', meter)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(meter).toHaveBeenLastCalledWith(
      expect.objectContaining({
        dispatched: false,
        outcome: 'provider_rejected',
      }),
    );
  });
});

describe('strict schema adaptation', () => {
  it('requires supplied content-appropriate evidence on reply units without weakening minItems', () => {
    const replySchema = z.strictObject({
      units: z.array(
        z.strictObject({ evidenceIds: z.array(z.string()).min(1) }),
      ),
    });
    const wire = groqWireSchema(z.toJSONSchema(replySchema));
    const contract = groqStructuralContract(wire);
    expect(contract).toContain(
      'Every reply unit must cite at least one valid supplied evidence ID appropriate to its content.',
    );
    expect(contract).toContain(
      'Never invent IDs or attach unrelated evidence.',
    );
    expect(wire).toHaveProperty(
      'properties.units.items.properties.evidenceIds.minItems',
      1,
    );
    expect(
      replySchema.safeParse({ units: [{ evidenceIds: [] }] }).success,
    ).toBe(false);
    expect(groqStructuralContract(groqWireSchema(schema))).not.toContain(
      'Every reply unit',
    );
  });

  it('supplies a compact contract while retaining the exact strict schema and customer data', async () => {
    groq();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(response({ status: 'ok', note: null }));
    vi.stubGlobal('fetch', fetchMock);
    await request();
    const call = fetchMock.mock.calls[0] as [string, RequestInit];
    if (typeof call[1].body !== 'string') throw new Error('Expected JSON body');
    const payload: unknown = JSON.parse(call[1].body);
    const messages = z
      .object({
        messages: z.array(z.object({ role: z.string(), content: z.string() })),
      })
      .parse(payload).messages;
    expect(
      messages.find((message) => message.role === 'system')?.content,
    ).not.toContain(JSON.stringify(groqWireSchema(schema)));
    expect(payload).toMatchObject({
      messages: [
        {
          role: 'system',
          content: expect.stringContaining(
            groqStructuralContract(groqWireSchema(schema)),
          ) as unknown,
        },
        { role: 'user', content: JSON.stringify({ sample: 'fixture' }) },
      ],
      response_format: {
        json_schema: { strict: true, schema: groqWireSchema(schema) },
      },
    });
  });

  it('compacts the V2 schema without losing kinds, mandatory actions or nested memory inputs', () => {
    const wire = groqWireSchema(z.toJSONSchema(analysisSchema));
    const before = JSON.stringify(wire);
    const contract = groqStructuralContract(wire);
    expect(contract).toContain(
      '"QUESTION"|"ACTION"|"CORRECTION"|"CLARIFICATION"|"COURTESY"|"OTHER"',
    );
    expect(contract).toContain('action:(');
    expect(contract).toContain('capability:"NO_ACTION",input:{}');
    expect(contract).toContain('capability:"RECORD_MEMORY",input:{field:');
    for (const field of [
      'inquiryRef:',
      'objectiveSegmentRef:',
      'sourceSpanId:',
      'messageId:',
      'startUtf16:',
      'endUtf16:',
      'quote:',
    ])
      expect(contract).toContain(field);
    expect(contract.length).toBeLessThan(before.length * 0.55);
    expect(JSON.stringify(wire)).toBe(before);
  });

  it('omits redundant required on closed empty action inputs rejected by Groq', () => {
    const input = z.strictObject({});
    const original = z.toJSONSchema(z.strictObject({ input }));
    expect(groqWireSchema(original)).toHaveProperty('properties.input', {
      type: 'object',
      properties: {},
      additionalProperties: false,
    });
    expect(input.safeParse({}).success).toBe(true);
    expect(input.safeParse({ invented: true }).success).toBe(false);
  });

  it('restores only optional nulls; preserves unknown and required null fields', () => {
    const original = {
      type: 'object',
      additionalProperties: false,
      properties: {
        requiredNullable: { type: ['string', 'null'] },
        optional: { type: 'string' },
      },
      required: ['requiredNullable'],
    };
    expect(groqWireSchema(original)).toMatchObject({
      required: ['requiredNullable', 'optional'],
      properties: {
        optional: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      },
    });
    expect(
      restoreGroqOptionals(
        { requiredNullable: null, optional: null, unknown: null },
        original,
      ),
    ).toEqual({ requiredNullable: null, unknown: null });
    expect(original.required).toEqual(['requiredNullable']);
  });

  it('supports the real V2 discriminated action schema and retains original validation', () => {
    const original = z.toJSONSchema(analysisSchema);
    const adapted = groqWireSchema(original);
    expect(JSON.stringify(adapted)).not.toContain('"oneOf"');
    const candidate = {
      segments: [
        {
          id: 'segment',
          spanIds: ['span'],
          topic: 'Customer memory',
          kind: 'ACTION',
          evidenceRefs: [],
          action: {
            capability: 'RECORD_MEMORY',
            input: {
              field: 'businessName',
              sourceSpanId: 'span',
              messageId: 'message',
              startUtf16: 0,
              endUtf16: 4,
              quote: 'Test',
              inquiryRef: null,
              objectiveSegmentRef: null,
            },
          },
        },
      ],
    };
    expect(
      analysisSchema.safeParse(restoreGroqOptionals(candidate, original))
        .success,
    ).toBe(true);
    const segment = candidate.segments[0];
    if (!segment) throw new Error('Missing fixture segment');
    segment.action.input.sourceSpanId = '';
    expect(
      analysisSchema.safeParse(restoreGroqOptionals(candidate, original))
        .success,
    ).toBe(false);
  });

  it('does not convert arbitrary open objects or overlapping oneOf unions', () => {
    expect(() =>
      groqWireSchema({ type: 'object', additionalProperties: true }),
    ).toThrow('GROQ_OPEN_OBJECT_SCHEMA');
    expect(() =>
      groqWireSchema({ oneOf: [{ type: 'string' }, { type: 'string' }] }),
    ).toThrow('GROQ_UNSUPPORTED_SCHEMA_UNION');
  });

  it('honors retry-after and bounds transient cooldowns', () => {
    recordGroqFailure('rate-fixture', 429, '30', 1000);
    expect(groqCooldown('rate-fixture', 30_999)?.outcome).toBe('rate_limited');
    expect(groqCooldown('rate-fixture', 31_000)).toBeUndefined();
    recordGroqFailure('auth-fixture', 401, null, 1000);
    expect(groqCooldown('auth-fixture', 2000)?.outcome).toBe(
      'provider_rejected',
    );
    expect(groqCooldown('other-key', 2000)).toBeUndefined();
  });
});
