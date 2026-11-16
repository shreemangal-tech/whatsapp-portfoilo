import { afterEach, describe, expect, it, vi } from 'vitest';
import { organizePortfolioDay } from './portfolio-day-organizer.js';
import { requestStructuredAnswer } from './portfolio-openrouter.service.js';

vi.mock('./portfolio-openrouter.service.js', () => ({
  requestStructuredAnswer: vi.fn(),
}));

describe('organizing owner day notes', () => {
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
