import { describe, expect, it } from 'vitest';
import { parseContactName } from './portfolio-contact-introduction.js';

describe('Contact name collection', () => {
  it.each(['Priya Sharma', 'José Pérez', 'आरव शर्मा', 'Anne-Marie O’Neill'])(
    'accepts a customer-provided name: %s',
    (name) => {
      expect(parseContactName(name)).toEqual({ name });
    },
  );
  it('separates the self-introduction from the request', () => {
    expect(parseContactName('My name is Rahul and I need appointment')).toEqual(
      {
        name: 'Rahul',
        request: 'I need appointment',
      },
    );
  });
  it.each([
    'hi',
    'skip',
    'I need appointment',
    'Tell me about your business',
    '12345',
    'What is your name?',
    'owner',
    'I want a meeting',
    'pricing please',
    'I am looking for a website',
    "I'm interested in a project",
    'I am searching for help',
    'looking for a consultation',
    'I am planning to discuss a project',
  ])('never saves a command or question as a name: %s', (input) => {
    expect(parseContactName(input)).toBeNull();
  });
});
