// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SpecializationCombobox } from './specialization-combobox';

afterEach(cleanup);

it('announces an unavailable option for no matches and consumes Enter without submitting', () => {
  const change = vi.fn();
  render(<SpecializationCombobox items={[]} onChange={change} value="" />);
  const input = screen.getByRole('combobox', { name: 'Specialization' });
  fireEvent.focus(input);
  expect(
    screen
      .getByRole('option', { name: 'No matches' })
      .getAttribute('aria-disabled'),
  ).toBe('true');
  expect(fireEvent.keyDown(input, { key: 'Enter', cancelable: true })).toBe(
    false,
  );
  expect(change).not.toHaveBeenCalled();
});

it('closes only the open search popup on Escape, then lets the containing drawer handle Escape', () => {
  const parentKeyDown = vi.fn();
  render(
    <div onKeyDown={parentKeyDown}>
      <SpecializationCombobox items={[]} onChange={vi.fn()} value="" />
    </div>,
  );
  const input = screen.getByRole('combobox', { name: 'Specialization' });
  fireEvent.focus(input);
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(parentKeyDown).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(parentKeyDown).toHaveBeenCalledOnce();
});

it('starts ArrowDown at the first result rather than skipping it', () => {
  const change = vi.fn();
  const first = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Cardiology',
    aliases: [],
    category: 'Medical',
    isActive: true,
  };
  const second = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Dermatology',
    aliases: [],
    category: 'Medical',
    isActive: true,
  };
  render(
    <SpecializationCombobox
      items={[first, second]}
      onChange={change}
      value=""
    />,
  );
  const input = screen.getByRole('combobox', { name: 'Specialization' });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(change).toHaveBeenCalledWith(first.id);
  expect(screen.queryByRole('listbox')).toBeNull();
});
