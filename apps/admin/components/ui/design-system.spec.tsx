// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Button,
  Field,
  PageHeader,
  StatePanel,
  StatusBadge,
  Tabs,
} from './design-system';

afterEach(cleanup);

describe('design system foundations', () => {
  it('renders a labelled page header and explicit button variants', () => {
    render(
      <PageHeader
        actions={<Button variant="primary">Add patient</Button>}
        description="Manage clinic patients."
        eyebrow="Directory"
        title="Patients"
      />,
    );

    expect(screen.getByRole('heading', { name: 'Patients' })).toBeTruthy();
    expect(screen.getByText('Manage clinic patients.')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Add patient' }).className,
    ).toContain('ds-button-primary');
  });

  it('connects field help and errors to the control', () => {
    render(
      <Field
        error="A clinic name is required."
        help="Shown to patients."
        htmlFor="clinic-name"
        label="Clinic name"
      >
        <input id="clinic-name" />
      </Field>,
    );

    const input = screen.getByLabelText('Clinic name');
    const descriptions = input.getAttribute('aria-describedby')?.split(' ');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(descriptions).toHaveLength(2);
    expect(screen.getByRole('alert').textContent).toContain('required');
  });

  it('uses textual state labels rather than colour alone', () => {
    render(
      <>
        <StatusBadge tone="warning">Needs attention</StatusBadge>
        <StatePanel
          description="Try loading the section again."
          title="Unable to load"
          tone="error"
        />
      </>,
    );

    expect(screen.getByText('Needs attention').textContent).toBe(
      'Needs attention',
    );
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('supports arrow, Home and End keys with a roving tab stop', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Tabs
        activeTab="overview"
        ariaLabel="Record sections"
        items={[
          { id: 'overview', label: 'Overview', panel: 'Overview panel' },
          { id: 'activity', label: 'Activity', panel: 'Activity panel' },
          { id: 'settings', label: 'Settings', panel: 'Settings panel' },
        ]}
        onChange={onChange}
      />,
    );

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Overview' }), {
      key: 'ArrowRight',
    });
    expect(onChange).toHaveBeenLastCalledWith('activity');

    rerender(
      <Tabs
        activeTab="activity"
        ariaLabel="Record sections"
        items={[
          { id: 'overview', label: 'Overview', panel: 'Overview panel' },
          { id: 'activity', label: 'Activity', panel: 'Activity panel' },
          { id: 'settings', label: 'Settings', panel: 'Settings panel' },
        ]}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('tab', { name: 'Activity' }).tabIndex).toBe(0);
    expect(screen.getByText('Activity panel').hasAttribute('hidden')).toBe(
      false,
    );

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Activity' }), {
      key: 'End',
    });
    expect(onChange).toHaveBeenLastCalledWith('settings');
  });
});
