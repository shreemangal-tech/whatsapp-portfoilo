import { describe, expect, it } from 'vitest';
import { updateBusinessAssistantConfigSchema } from './business-assistant.js';

const base = {
  welcomeText: 'Welcome to our business.',
  fallbackText: 'We received your question; our team can help.',
  items: [{
    id: 'b4673da9-a756-428d-b385-5bfa36b33a90',
    question: 'When do you open?',
    answer: 'Every weekday at 9 AM.',
    keywords: ['opening hours', 'business timing'],
    enabled: true,
    showInMenu: true,
  }],
};

describe('Business assistant configuration (code-only tests)', () => {
  it('accepts owner-authored free-text answers and custom options', () => {
    expect(updateBusinessAssistantConfigSchema.safeParse(base).success).toBe(true);
  });
  it('rejects the same trigger phrase across enabled answers', () => {
    const duplicate = { ...base, items: [...base.items, {
      ...base.items[0]!,
      id: 'cab5be62-49a5-46c8-91fb-4276dabf10d3',
      question: 'Do you open on weekends?',
      keywords: ['opening hours'],
    }] };
    expect(updateBusinessAssistantConfigSchema.safeParse(duplicate).success).toBe(false);
  });
  it('blocks reserved menu words and excessive published menu options', () => {
    expect(updateBusinessAssistantConfigSchema.safeParse({
      ...base, items: [{ ...base.items[0], keywords: ['menu'] }],
    }).success).toBe(false);
    expect(updateBusinessAssistantConfigSchema.safeParse({
      ...base, items: Array.from({ length: 9 }, (_, index) => ({
        ...base.items[0],
        id: `b4673da9-a756-428d-b385-${String(index).padStart(12, '0')}`,
        question: `Business question ${index + 1}?`,
        keywords: [`example phrase ${index + 1}`],
      })),
    }).success).toBe(false);
  });
});
