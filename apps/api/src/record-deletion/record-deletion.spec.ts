import { describe, expect, it } from 'vitest';
import {
  permanentDeletionSchema,
  deletionResourceSchema,
} from '@clinic/contracts';
import { deletionTransactionError } from './deletion.errors.js';

describe('deletion input and race boundaries', () => {
  it('preserves password whitespace and requires the exact destructive confirmation', () => {
    expect(
      permanentDeletionSchema.parse({
        password: ' password ',
        confirmation: 'DELETE PERMANENTLY',
      }).password,
    ).toBe(' password ');
    expect(
      permanentDeletionSchema.safeParse({
        password: '',
        confirmation: 'DELETE PERMANENTLY',
      }).success,
    ).toBe(false);
    expect(
      permanentDeletionSchema.safeParse({
        password: 'password',
        confirmation: 'delete',
      }).success,
    ).toBe(false);
    expect(deletionResourceSchema.safeParse('messages').success).toBe(false);
  });
  it.each(['P2034', 'P2003'])(
    'turns %s concurrent modifications into a stable retry error',
    (code) => {
      expect(() => deletionTransactionError({ code })).toThrow(
        expect.objectContaining({ status: 409 }),
      );
    },
  );
  it('preserves unrelated failures for the standard exception boundary', () => {
    const original = new Error('test');
    expect(() => deletionTransactionError(original)).toThrow(original);
  });
});
