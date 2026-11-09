// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api-client';
import { RecordDeletionDialog } from './record-deletion-dialog';
import { DeletedRecordsButton } from './record-deletion-controls';

const id = '11111111-1111-4111-8111-111111111111';
const preview = {
  id,
  resource: 'patients',
  name: 'Test patient',
  archived: true,
  relatedRecords: { appointments: 2 },
  blockers: [],
  permanentAllowed: true,
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('record deletion confirmation', () => {
  it('requires both the current password and exact confirmation, and clears the password after rejection', async () => {
    const calls = vi
      .spyOn(api, 'apiRequest')
      .mockImplementation((path) =>
        path.endsWith('/preview')
          ? Promise.resolve(preview)
          : Promise.reject(new Error('Password verification failed')),
      );
    render(
      <RecordDeletionDialog
        access={{ token: 'test-token', platform: true }}
        resource="patients"
        id={id}
        operation="permanent"
        onClose={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    const password = await screen.findByLabelText('Your current password');
    const confirm = screen.getByLabelText('Type DELETE PERMANENTLY');
    const submit = screen.getByRole('button', { name: 'Delete permanently' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(password, { target: { value: 'current password' } });
    fireEvent.change(confirm, { target: { value: 'delete permanently' } });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(confirm, { target: { value: 'DELETE PERMANENTLY' } });
    fireEvent.click(submit);
    await screen.findByText('Password verification failed');
    expect((password as HTMLInputElement).value).toBe('');
    expect(calls).toHaveBeenLastCalledWith(
      `/platform/record-deletion/patients/${id}/permanent`,
      expect.anything(),
      expect.objectContaining({
        method: 'POST',
        body: {
          password: 'current password',
          confirmation: 'DELETE PERMANENTLY',
        },
      }),
    );
  });

  it('shows blockers without exposing a password form or enabled destructive action', async () => {
    vi.spyOn(api, 'apiRequest').mockResolvedValue({
      ...preview,
      permanentAllowed: false,
      blockers: ['Cancel active appointments first.'],
    });
    render(
      <RecordDeletionDialog
        access={{ token: 'test-token', platform: true }}
        resource="patients"
        id={id}
        operation="permanent"
        onClose={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    await screen.findByText('Cancel active appointments first.');
    expect(screen.queryByLabelText('Your current password')).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Delete permanently',
      }).disabled,
    ).toBe(true);
  });

  it('keeps clinic removal reversible and exposes restore without permanent deletion', async () => {
    vi.spyOn(api, 'apiRequest').mockResolvedValue([
      { id, name: 'Test patient', archived: true },
    ]);
    render(
      <DeletedRecordsButton
        access={{ clinicId: id, token: 'test-token' }}
        resource="patients"
        onChanged={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Deleted records' }));
    await screen.findByText('Test patient');
    expect(screen.getByRole('button', { name: 'Restore' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Delete permanently' }),
    ).toBeNull();
  });

  it('allows closing while a preview fails and offers retry', async () => {
    const close = vi.fn();
    const calls = vi
      .spyOn(api, 'apiRequest')
      .mockRejectedValueOnce(new Error('Preview unavailable'))
      .mockResolvedValue(preview);
    render(
      <RecordDeletionDialog
        access={{ token: 'test-token', platform: true }}
        resource="patients"
        id={id}
        operation="permanent"
        onClose={close}
        onComplete={vi.fn()}
      />,
    );
    await screen.findByText('Preview unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry check' }));
    await waitFor(() => {
      expect(calls).toHaveBeenCalledTimes(2);
    });
    await screen.findByLabelText('Your current password');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(close).toHaveBeenCalledOnce();
  });
});
