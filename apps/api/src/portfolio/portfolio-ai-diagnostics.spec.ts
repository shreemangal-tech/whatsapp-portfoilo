import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportAiRejection } from './portfolio-ai-diagnostics.js';
import { requestStructuredAnswer } from './portfolio-openrouter.service.js';

describe('AI rejection diagnostics privacy', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['length', 'invalid-json', 'rate-limit'])(
    'reports provider %s without exposing raw output, prompts or API keys',
    async (scenario) => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const sensitive = 'buyer@example.test sk-private-test-key';
      vi.stubGlobal(
        'fetch',
        vi.fn(() =>
          Promise.resolve(
            Response.json(
              {
                choices: [
                  {
                    finish_reason: scenario === 'length' ? 'length' : 'stop',
                    message: { content: sensitive },
                  },
                ],
              },
              { status: scenario === 'rate-limit' ? 429 : 200 },
            ),
          ),
        ),
      );
      const report = vi.fn();
      await expect(
        requestStructuredAnswer(
          'sk-private-test-key',
          'fixture-model',
          new AbortController().signal,
          {
            type: 'json_schema',
            json_schema: {
              name: 'grounded_business_reply',
              strict: true,
              schema: {},
            },
          },
          sensitive,
          { question: sensitive },
          720,
          report,
        ),
      ).resolves.toBeNull();
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome:
            scenario === 'rate-limit' ? 'rate_limited' : 'invalid_response',
        }),
      );
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).toContain('BUSINESS_AI_PROVIDER_FAILURE');
      expect(logged).not.toContain('buyer@example.test');
      expect(logged).not.toContain('sk-private-test-key');
    },
  );

  it('reports the stage and failed schema field without customer text or credentials', () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    reportAiRejection('generation', 'response_schema', [
      {
        code: 'invalid_type',
        path: [
          'requestCoverage',
          0,
          'buyer@example.test',
          'sk-sensitive-value',
        ],
      },
    ]);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('BUSINESS_AI_VALIDATION_REJECTED');
    expect(logged).toContain('requestCoverage');
    expect(logged).not.toContain('buyer@example.test');
    expect(logged).not.toContain('sk-sensitive-value');
  });

  it('bounds error detail even for a large invalid response', () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    reportAiRejection(
      'generation',
      'response_schema',
      Array.from({ length: 100 }, () => ({
        code: 'invalid_type',
        path: Array.from({ length: 100 }, () => 'private-field-value'),
      })),
    );
    expect(JSON.stringify(warn.mock.calls).length).toBeLessThan(1000);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(
      'private-field-value',
    );
  });
});
