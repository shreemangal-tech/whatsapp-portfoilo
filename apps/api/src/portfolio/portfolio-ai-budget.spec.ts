import { describe, expect, it } from 'vitest';
import { shouldDeferLeadAnalysis } from './portfolio-ai-budget.js';

describe('Customer reply quota protection for opt-in background lead analysis', () => {
  it('reserves plan-aware daily attempt headroom for live WhatsApp replies', () => {
    expect(shouldDeferLeadAnalysis(6, 10, 0, 3, 25)).toBe(false);
    expect(shouldDeferLeadAnalysis(8, 10, 0, 3, 25)).toBe(true);
    expect(shouldDeferLeadAnalysis(75, 100, 0, 3, 25)).toBe(true);
  });

  it('reserves at least one reply attempt on very small plans', () => {
    expect(shouldDeferLeadAnalysis(0, 1, 0, 3, 25)).toBe(true);
    expect(shouldDeferLeadAnalysis(0, 2, 0, 3, 25)).toBe(false);
    expect(shouldDeferLeadAnalysis(1, 2, 0, 3, 25)).toBe(true);
  });

  it('leaves one concurrent slot free for interactive replies', () => {
    expect(shouldDeferLeadAnalysis(0, 100, 1, 3, 25)).toBe(false);
    expect(shouldDeferLeadAnalysis(0, 100, 2, 3, 25)).toBe(true);
    expect(shouldDeferLeadAnalysis(0, 100, 0, 1, 25)).toBe(true);
  });

  it('clamps invalid percent boundaries rather than exceeding the plan limit', () => {
    expect(shouldDeferLeadAnalysis(0, 10, 0, 3, 1000)).toBe(true);
    expect(shouldDeferLeadAnalysis(9, 10, 0, 3, -100)).toBe(true);
  });
});
