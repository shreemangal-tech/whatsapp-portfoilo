// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ModalSurface } from './modal-surface';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

describe('ModalSurface', () => {
  it('releases overlapping inert and scroll locks when nested dialogs close together', () => {
    const { rerender } = render(
      <div>
        <button>Workspace action</button>
        <ModalSurface ariaLabel="Parent" className="desktop-drawer">
          <header className="desktop-drawer-header">
            <h2>Parent</h2>
          </header>
          <ModalSurface ariaLabel="Child" className="confirm-dialog">
            <button>Confirm</button>
          </ModalSurface>
        </ModalSurface>
      </div>,
    );
    const button = screen.getByText('Workspace action');
    expect(button.inert).toBe(true);
    rerender(
      <div>
        <button>Workspace action</button>
      </div>,
    );
    expect(button.inert).toBe(false);
    expect(document.body.style.overflow).toBe('');
  });
  it('resizes a drawer without losing entered values or closing it', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const onClose = vi.fn();
    render(
      <ModalSurface
        ariaLabel="Edit record"
        className="desktop-drawer"
        onClose={onClose}
      >
        <header className="desktop-drawer-header">
          <h2>Edit record</h2>
          <button type="button">Close</button>
        </header>
        <input aria-label="Record name" defaultValue="Original" />
      </ModalSurface>,
    );
    const input = screen.getByRole('textbox', { name: 'Record name' });
    fireEvent.change(input, { target: { value: 'Unsaved edit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Expand drawer' }));
    expect(
      screen.getByRole('dialog').classList.contains('drawer-expanded'),
    ).toBe(true);
    expect((input as HTMLInputElement).value).toBe('Unsaved edit');
    fireEvent.click(
      screen.getByRole('button', { name: 'Restore drawer width' }),
    );
    expect(
      screen.getByRole('dialog').classList.contains('drawer-expanded'),
    ).toBe(false);
    expect(screen.getByRole('textbox', { name: 'Record name' })).toBe(input);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('omits the resize action on phones', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    render(
      <ModalSurface ariaLabel="Phone drawer" className="desktop-drawer">
        <header className="desktop-drawer-header">
          <button type="button">Close</button>
        </header>
      </ModalSurface>,
    );
    expect(screen.queryByRole('button', { name: 'Expand drawer' })).toBeNull();
  });
  it('exposes modal semantics, closes on Escape and restores focus', () => {
    const onClose = vi.fn();
    const opener = document.createElement('button');
    opener.textContent = 'Open record';
    document.body.append(opener);
    opener.focus();

    const { unmount } = render(
      <div>
        <button type="button">Background action</button>
        <ModalSurface
          ariaLabelledBy="dialog-title"
          className="test-dialog"
          onClose={onClose}
        >
          <h2 id="dialog-title">Patient details</h2>
          <button type="button">First action</button>
          <button type="button">Last action</button>
        </ModalSurface>
      </div>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Patient details' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement?.textContent).toBe('First action');
    expect(
      screen.getByRole('button', { name: 'Background action' }).inert,
    ).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('traps forward and reverse Tab movement', () => {
    render(
      <ModalSurface ariaLabel="Actions" className="test-dialog">
        <button type="button">First action</button>
        <button type="button">Last action</button>
      </ModalSurface>,
    );

    const first = screen.getByRole('button', { name: 'First action' });
    const last = screen.getByRole('button', { name: 'Last action' });
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('restores focus to an explicit opener when the browser does not focus clicked buttons', () => {
    const opener = document.createElement('button');
    opener.textContent = 'Safari opener';
    document.body.append(opener);

    const { unmount } = render(
      <ModalSurface
        ariaLabel="Explicit focus target"
        className="test-dialog"
        returnFocusTo={opener}
      >
        <button type="button">Dialog action</button>
      </ModalSurface>,
    );

    expect(document.activeElement?.textContent).toBe('Dialog action');
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
