import { describe, expect, it } from 'vitest';
import { specializationImportSchema } from '../src/catalog/specialization-directory.service.js';

describe('explicit specialization configuration', () => {
  const item = {
    id: 'configured',
    name: 'Configured name',
    category: 'Configured category',
    aliases: [],
    isActive: true,
  };
  it('accepts an explicit empty directory and validates configured records', () => {
    expect(specializationImportSchema.parse({ items: [] })).toEqual({
      items: [],
    });
    expect(
      specializationImportSchema.parse({ items: [item] }).items,
    ).toHaveLength(1);
  });
  it('rejects duplicate identifiers, blank names and unknown fields', () => {
    expect(
      specializationImportSchema.safeParse({ items: [item, item] }).success,
    ).toBe(false);
    expect(
      specializationImportSchema.safeParse({ items: [{ ...item, name: '' }] })
        .success,
    ).toBe(false);
    expect(
      specializationImportSchema.safeParse({
        items: [item],
        clinicId: 'untrusted',
      }).success,
    ).toBe(false);
  });
});
