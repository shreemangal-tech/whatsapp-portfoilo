import { describe, expect, it } from 'vitest';

import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginInputSchema,
  ownerActivationConfirmSchema,
  resetPasswordSchema,
} from './auth.js';

describe('authentication contracts', () => {
  it('accepts a non-email login identifier and rejects the legacy email field', () => {
    expect(
      loginInputSchema.safeParse({
        identifier: 'reception@clinic12',
        password: 'correct horse battery staple',
      }).success,
    ).toBe(true);
    expect(
      loginInputSchema.safeParse({
        email: 'owner@example.test',
        password: 'correct horse battery staple',
      }).success,
    ).toBe(false);
  });

  it('requires a strong owner password and a bounded activation token', () => {
    expect(
      ownerActivationConfirmSchema.safeParse({
        password: 'at-least-twelve',
        token: 'x'.repeat(43),
      }).success,
    ).toBe(true);
    expect(
      ownerActivationConfirmSchema.safeParse({
        password: 'too-short',
        token: 'x'.repeat(43),
      }).success,
    ).toBe(false);
  });

  it('accepts only a real email for recovery and a strong replacement password', () => {
    expect(
      forgotPasswordSchema.safeParse({ email: 'owner@example.test' }).success,
    ).toBe(true);
    expect(
      forgotPasswordSchema.safeParse({ email: 'reception@clinic12' }).success,
    ).toBe(false);
    expect(
      resetPasswordSchema.safeParse({
        password: 'a-secure-new-password',
        token: 'x'.repeat(43),
      }).success,
    ).toBe(true);
    expect(
      resetPasswordSchema.safeParse({
        password: 'too-short',
        token: 'x'.repeat(43),
      }).success,
    ).toBe(false);
  });

  it('requires a strong replacement for a temporary staff password', () => {
    expect(
      changePasswordSchema.safeParse({ password: 'staff-private-password' })
        .success,
    ).toBe(true);
    expect(
      changePasswordSchema.safeParse({ password: 'too-short' }).success,
    ).toBe(false);
  });
});
