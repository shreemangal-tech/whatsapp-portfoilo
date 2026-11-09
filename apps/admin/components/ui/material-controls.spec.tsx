// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  MaterialButton,
  MaterialInput,
  MaterialSelect,
  MaterialTextarea,
} from './material-controls';

afterEach(cleanup);

it('preserves labelled input refs, native constraints and form serialization', () => {
  const ref = createRef<HTMLInputElement>();
  const change = vi.fn();
  render(
    <form aria-label="Patient details">
      <label htmlFor="patient-name">Patient name</label>
      <MaterialInput
        id="patient-name"
        className="patient-name-control"
        name="name"
        defaultValue="Asha"
        maxLength={80}
        required
        ref={ref}
        onChange={change}
      />
    </form>,
  );
  const input = screen.getByLabelText<HTMLInputElement>('Patient name');
  expect(ref.current).toBe(input);
  expect(input.required).toBe(true);
  expect(input.maxLength).toBe(80);
  expect(input.classList.contains('clinic-text-control')).toBe(true);
  expect(input.classList.contains('patient-name-control')).toBe(true);
  fireEvent.change(input, { target: { value: 'Maya' } });
  expect(change).toHaveBeenCalledOnce();
  expect(
    new FormData(screen.getByRole<HTMLFormElement>('form')).get('name'),
  ).toBe('Maya');
});

it('preserves checkbox and radio names, values, checked state and change events', () => {
  const change = vi.fn();
  const ref = createRef<HTMLInputElement>();
  render(
    <form aria-label="Schedule">
      <label>
        <MaterialInput
          type="checkbox"
          name="enabled"
          value="yes"
          onChange={change}
          ref={ref}
        />
        Enabled
      </label>
      <label>
        <MaterialInput
          type="radio"
          name="source"
          value="clinic"
          defaultChecked
        />
        Clinic hours
      </label>
      <label>
        <MaterialInput type="radio" name="source" value="custom" />
        Custom hours
      </label>
    </form>,
  );
  const checkbox = screen.getByRole<HTMLInputElement>('checkbox', {
    name: 'Enabled',
  });
  expect(ref.current).toBe(checkbox);
  fireEvent.click(checkbox);
  expect(checkbox.checked).toBe(true);
  expect(checkbox.classList.contains('clinic-text-control')).toBe(false);
  expect(change).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('radio', { name: 'Custom hours' }));
  const data = new FormData(screen.getByRole<HTMLFormElement>('form'));
  expect(data.get('enabled')).toBe('yes');
  expect(data.get('source')).toBe('custom');
});

it('retains native select values, refs and selection events', () => {
  const change = vi.fn();
  const ref = createRef<HTMLSelectElement>();
  render(
    <label>
      Clinic
      <MaterialSelect
        defaultValue="one"
        className="clinic-select-control"
        name="clinic"
        ref={ref}
        onChange={change}
      >
        <option value="one">One</option>
        <option value="two">Two</option>
      </MaterialSelect>
    </label>,
  );
  const select = screen.getByRole<HTMLSelectElement>('combobox', {
    name: 'Clinic',
  });
  expect(ref.current).toBe(select);
  expect(select.value).toBe('one');
  expect(select.classList.contains('clinic-text-control')).toBe(true);
  expect(select.classList.contains('clinic-select-control')).toBe(true);
  fireEvent.change(select, { target: { value: 'two' } });
  expect(change).toHaveBeenCalledOnce();
  expect(select.value).toBe('two');
});

it('retains textarea newlines, rows, constraints and its native ref', () => {
  const ref = createRef<HTMLTextAreaElement>();
  render(
    <label>
      Reply
      <MaterialTextarea
        ref={ref}
        rows={4}
        className="reply-control"
        maxLength={500}
        defaultValue={'Hello\nWelcome'}
      />
    </label>,
  );
  const textarea = screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: 'Reply',
  });
  expect(ref.current).toBe(textarea);
  expect(textarea.rows).toBe(4);
  expect(textarea.classList.contains('clinic-text-control')).toBe(true);
  expect(textarea.classList.contains('reply-control')).toBe(true);
  expect(textarea.maxLength).toBe(500);
  expect(textarea.value).toBe('Hello\nWelcome');
});

it('preserves native implicit submit and prevents button or disabled submission', () => {
  const submit = vi.fn((event: React.SyntheticEvent) => {
    event.preventDefault();
  });
  render(
    <form aria-label="Save" onSubmit={submit}>
      <MaterialButton>Save</MaterialButton>
      <MaterialButton type="button">Preview</MaterialButton>
      <MaterialButton disabled>Disabled</MaterialButton>
    </form>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
  fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(submit).toHaveBeenCalledOnce();
});

it('keeps hidden input values in forms without creating a visible MUI control', () => {
  render(
    <form aria-label="Metadata">
      <MaterialInput type="hidden" name="reference" value="ref-123" />
    </form>,
  );
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(
    new FormData(screen.getByRole<HTMLFormElement>('form')).get('reference'),
  ).toBe('ref-123');
});
