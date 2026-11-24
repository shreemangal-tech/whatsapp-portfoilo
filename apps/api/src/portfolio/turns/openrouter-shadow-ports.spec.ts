import { describe, expect, it, vi } from 'vitest';

import { createOpenRouterShadowPorts } from './openrouter-shadow-ports.js';
import type { ShadowInput } from './shadow-plan.js';

const configuration = {
  apiKey: 'test-key',
  analyzerModel: 'fixture/analyzer',
  verifierModel: 'fixture/verifier',
  maxCompletionTokens: 100,
  maxInputBytes: 1024,
  maxTotalMs: 5000,
  fixturePrivacyApproved: true,
};
const input: ShadowInput = {
  turnId: 'fixture',
  revisions: {
    automationRevision: 0,
    memoryEpoch: 0,
    memoryRevision: 0,
    knowledgeHash: 'knowledge',
    configRevision: 'configuration',
    workflowRevision: 'workflow',
    entityRevisions: {},
    leaseFence: '1',
  },
  spans: [],
  evidence: [],
  locale: 'en',
};

describe('P1 isolated provider adapter', () => {
  it('requires distinct configured models and privacy-approved fixtures', () => {
    expect(() =>
      createOpenRouterShadowPorts(
        {
          ...configuration,
          verifierModel: configuration.analyzerModel,
        },
        vi.fn(),
      ),
    ).toThrow('SHADOW_MODELS_MUST_DIFFER');
    expect(() =>
      createOpenRouterShadowPorts(
        {
          ...configuration,
          fixturePrivacyApproved: false,
        },
        vi.fn(),
      ),
    ).toThrow();
  });

  it('uses configured models and one metered call per stage', async () => {
    const request = vi.fn().mockResolvedValue({ units: [] });
    const meter = vi.fn();
    const ports = createOpenRouterShadowPorts(configuration, meter, request);
    const signal = new AbortController().signal;
    await ports.analyze(input, signal);
    await ports.verify(input, { units: [] }, signal);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[1]).toBe(configuration.analyzerModel);
    expect(request.mock.calls[1]?.[1]).toBe(configuration.verifierModel);
    expect(request.mock.calls[0]?.[7]).toBe(meter);
    expect(request.mock.calls[1]?.[7]).toBe(meter);
    await expect(ports.analyze(input, signal)).rejects.toThrow(
      'SHADOW_ANALYSIS_BUDGET_EXHAUSTED',
    );
    await expect(ports.verify(input, {}, signal)).rejects.toThrow(
      'SHADOW_VERIFICATION_BUDGET_EXHAUSTED',
    );
  });

  it('rejects oversize or aborted input without a provider call', async () => {
    const request = vi.fn();
    const ports = createOpenRouterShadowPorts(configuration, vi.fn(), request);
    await expect(
      ports.analyze(
        {
          ...input,
          evidence: [
            { id: 'fact', scope: 'PUBLISHED_BUSINESS', text: 'x'.repeat(2000) },
          ],
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow('SHADOW_FIXTURE_TOO_LARGE');
    const next = createOpenRouterShadowPorts(configuration, vi.fn(), request);
    const controller = new AbortController();
    controller.abort();
    await expect(next.analyze(input, controller.signal)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});
