import { afterEach, describe, expect, it, vi } from 'vitest';
import { organizePortfolioDay } from './portfolio-day-organizer.js';
import { requestStructuredAnswer } from './portfolio-openrouter.service.js';

vi.mock('./portfolio-openrouter.service.js', () => ({
  requestStructuredAnswer: vi.fn(),
}));

describe('organizing owner day notes', () => {
  it.each([true, false])(
    'uses the selected Groq settings (OpenRouter configured: %s)',
    async (otherConfigured) => {
      vi.stubEnv('AI_PROVIDER', 'groq');
      vi.stubEnv('GROQ_ZDR_CONFIRMED', 'true');
      vi.stubEnv('GROQ_FREE_TIER_CONFIRMED', 'true');
      vi.stubEnv('GROQ_API_KEY', 'fixture-groq-key');
      vi.stubEnv('GROQ_MODEL', 'openai/gpt-oss-120b');
      vi.stubEnv(
        'OPENROUTER_API_KEY',
        otherConfigured ? 'fixture-other-provider-key' : '',
      );
      vi.stubEnv('OPENROUTER_MODEL', otherConfigured ? 'other/model' : '');
      vi.mocked(requestStructuredAnswer).mockResolvedValue({
        tasks: ['Call supplier'],
      });
      expect((await organizePortfolioDay('Call supplier', true)).usedAi).toBe(
        true,
      );
      expect(requestStructuredAnswer).toHaveBeenCalledWith(
        'fixture-groq-key',
        'openai/gpt-oss-120b',
        expect.any(AbortSignal),
        expect.any(Object),
        expect.any(String),
        { notes: 'Call supplier' },
        1200,
      );
    },
  );

  it('does not use OpenRouter credentials when selected Groq is unavailable', async () => {
    vi.stubEnv('AI_PROVIDER', 'groq');
    vi.stubEnv('GROQ_ZDR_CONFIRMED', 'false');
    vi.stubEnv('OPENROUTER_API_KEY', 'fixture-other-provider-key');
    vi.stubEnv('OPENROUTER_MODEL', 'other/model');
    const result = await organizePortfolioDay('Call supplier', true);
    expect(result.usedAi).toBe(false);
    expect(requestStructuredAnswer).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it('uses model segmentation and preserves explicit local times', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.mocked(requestStructuredAnswer).mockResolvedValue({
      tasks: ['9 am Prepare the quote', '14:30 Call the supplier'],
    });
    await expect(
      organizePortfolioDay(
        '9 am Prepare the quote 14:30 Call the supplier',
        true,
      ),
    ).resolves.toEqual({
      usedAi: true,
      tasks: [
        { title: 'Prepare the quote', localTime: '09:00' },
        { title: 'Call the supplier', localTime: '14:30' },
      ],
    });
  });

  it('retains the owner notes when a model adds a fabricated task', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    vi.mocked(requestStructuredAnswer).mockResolvedValue({
      tasks: ['Prepare the quote', 'Send a discount'],
    });
    await expect(
      organizePortfolioDay('Prepare the quote; Call the supplier', true),
    ).resolves.toEqual({
      usedAi: false,
      tasks: [
        { title: 'Prepare the quote', localTime: null },
        { title: 'Call the supplier', localTime: null },
      ],
    });
  });

  it('never contacts the model when the owner disables AI', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    vi.stubEnv('OPENROUTER_MODEL', 'test/model');
    const result = await organizePortfolioDay('Call the supplier', false);
    expect(result.usedAi).toBe(false);
    expect(requestStructuredAnswer).not.toHaveBeenCalled();
  });
});
