import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildBusinessFacts,
  retrieveBusinessFacts,
  selectBusinessAnswer,
} from './portfolio-openrouter.service.js';

const facts = [
  { question: 'How much does the website cost?', answer: 'Starting at ₹15000.' },
  { question: 'How long does the website take?', answer: 'Delivery takes 10 days.' },
  { question: 'What is your website?', answer: 'https://example.com' },
];

function provider(result: unknown, ok = true) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    json: vi.fn().mockResolvedValue({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: JSON.stringify(result) },
        },
      ],
    }),
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('OPENROUTER_API_KEY', 'unit-test-key');
  vi.stubEnv('OPENROUTER_MODEL', 'unit-test-model');
  return fetchMock;
}

describe('Grounded FAQ reply generation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('combines two owner facts into one natural WhatsApp answer', async () => {
    const fetchMock = provider({
      factIds: [1, 2],
      reply: 'Website ₹15000 se start hoti hai aur 10 days lagte hain.',
      complete: true,
    });
    await expect(
      selectBusinessAnswer(
        'Website kitne ki hogi aur kitne din lagenge?',
        facts,
      ),
    ).resolves.toBe(
      'Website ₹15000 se start hoti hai aur 10 days lagte hain.',
    );
    const request = JSON.parse(
      (fetchMock.mock.calls[0]?.[1] as { body: string }).body,
    ) as {
      response_format: { type: string };
      provider: { require_parameters: boolean };
      messages: { content: string }[];
    };
    expect(request.response_format.type).toBe('json_schema');
    expect(request.provider.require_parameters).toBe(true);
    expect(request.messages).toHaveLength(2);
  });

  it('rejects unknown facts rather than hallucinating an answer', async () => {
    provider({ factIds: [], reply: '', complete: false });
    await expect(
      selectBusinessAnswer('Do you offer catering?', facts),
    ).resolves.toBeNull();
  });

  it('rejects an invented price even with a valid source ID', async () => {
    provider({
      factIds: [1],
      reply: 'Website ₹99999 ki hai.',
      complete: true,
    });
    await expect(
      selectBusinessAnswer('How much is a website?', facts),
    ).resolves.toBeNull();
  });

  it('rejects a fabricated link or a source ID not in the supplied facts', async () => {
    provider({
      factIds: [3],
      reply: 'See https://unknown.example.',
      complete: true,
    });
    await expect(
      selectBusinessAnswer('Website link?', facts),
    ).resolves.toBeNull();
    provider({
      factIds: [999],
      reply: 'Your website is https://example.com',
      complete: true,
    });
    await expect(
      selectBusinessAnswer('Website link?', facts),
    ).resolves.toBeNull();
  });

  it('never leaks contact details in the model question', async () => {
    const fetchMock = provider({
      factIds: [1],
      reply: 'Starting at ₹15000.',
      complete: true,
    });
    await selectBusinessAnswer(
      'Email me test@example.com or phone +919999999999, website cost?',
      facts,
    );
    const body = (fetchMock.mock.calls[0]?.[1] as { body: string }).body;
    expect(body).not.toContain('test@example.com');
    expect(body).not.toContain('+919999999999');
  });

  it('bounds retrieval without hardcoded business questions', () => {
    const knowledge = Array.from({ length: 100 }, (_, index) => ({
      question: 'Service category ' + String(index),
      answer: 'Configured details ' + String(index),
    }));
    const selected = retrieveBusinessFacts('Service category 97', knowledge);
    expect(selected[0]?.id).toBe(98);
    expect(JSON.stringify(selected).length).toBeLessThan(18_000);
  });

  it('includes only enabled FAQ items and approved profile information', () => {
    const all = buildBusinessFacts(
      [
        {
          id: 'b4673da9-a756-428d-b385-5bfa36b33a90',
          question: 'Discount?',
          answer: 'No discount',
          keywords: [],
          enabled: false,
          showInMenu: false,
        },
      ],
      { description: 'Published profile' },
    );
    expect(all).toEqual([
      { question: 'What does the business do?', answer: 'Published profile' },
    ]);
  });
});
