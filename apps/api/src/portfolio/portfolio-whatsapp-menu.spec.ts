import { describe, expect, it } from 'vitest';
import { buildPortfolioMenuReply, classifyPortfolioMenuInput } from './portfolio-whatsapp-menu.js';

const profile = {
  name: 'Solo Studio', description: 'Professional consultations',
  website: 'https://example.com', phone: '+919999999999', email: 'owner@example.com',
};
const types = [{ id: 'type-1', name: 'Consultation', durationMinutes: 30, active: true },
  { id: 'type-2', name: 'Hidden', durationMinutes: 60, active: false }];

describe('Phase 4 deterministic WhatsApp menu (tests written, not run)', () => {
  it('recognizes welcome messages and numbered options', () => {
    expect(classifyPortfolioMenuInput(' HI ')).toBe('WELCOME');
    expect(classifyPortfolioMenuInput('1')).toBe('BOOK');
    expect(classifyPortfolioMenuInput('4')).toBe('TALK_TO_OWNER');
  });
  it('recognizes interactive reply identifiers', () => {
    expect(classifyPortfolioMenuInput('portfolio:services')).toBe('SERVICES');
    expect(classifyPortfolioMenuInput('portfolio:info')).toBe('BUSINESS_INFO');
  });
  it('does not interpret arbitrary customer text as a command', () => {
    expect(classifyPortfolioMenuInput('please book me now')).toBe('UNKNOWN');
    expect(classifyPortfolioMenuInput({ text: 'hi' })).toBe('UNKNOWN');
  });
  it('shows only active meeting types', () => {
    const reply = buildPortfolioMenuReply('services', profile, types);
    expect(reply.text).toContain('Consultation');
    expect(reply.text).not.toContain('Hidden');
  });
  it('uses saved business details without AI', () => {
    const reply = buildPortfolioMenuReply('info', profile, types);
    expect(reply.text).toContain('https://example.com');
    expect(reply.text).toContain('Professional consultations');
  });
  it('includes only configured owner and public address in business information', () => {
    const reply = buildPortfolioMenuReply('info', {
      ...profile,
      ownerName: 'Owner Name',
      address: 'Uttam Nagar, Delhi',
    }, types);
    expect(reply.text).toContain('Owner: Owner Name');
    expect(reply.text).toContain('Address: Uttam Nagar, Delhi');
  });
  it('does not offer booking when inquiry-only mode is selected', () => {
    const reply = buildPortfolioMenuReply('book', {
      ...profile,
      bookingMode: 'REQUEST_ONLY',
    }, types);
    expect(reply.text).toContain('accepts inquiries only');
    expect(reply.choices).toEqual([
      { id: 'portfolio:owner', title: 'Talk to Owner' },
    ]);
  });
  it('requests owner handoff and does not offer automation choices', () => {
    const reply = buildPortfolioMenuReply('portfolio:owner', profile, types);
    expect(reply.handoff).toBe(true);
    expect(reply.choices).toEqual([]);
  });
  it('offers a fallback when booking is not configured', () => {
    expect(buildPortfolioMenuReply('book', profile, []).text).toContain('not configured');
  });
  it('limits control characters in displayed business text', () => {
    const reply = buildPortfolioMenuReply('info', { name: 'A\nB' }, []);
    expect(reply.text).toContain('A B');
  });
});
