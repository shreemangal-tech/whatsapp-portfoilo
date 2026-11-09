'use client';

import type { ReactNode } from 'react';
import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { MaterialButton } from './material-controls';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';

const focusableSelector = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const inertLocks = new WeakMap<
  HTMLElement,
  { count: number; original: boolean }
>();
let bodyLockCount = 0;
let bodyOriginalOverflow = '';
const noop = (): void => undefined;

export function ModalSurface({
  ariaLabel,
  ariaLabelledBy,
  backdropClassName,
  children,
  className,
  onClose,
  onDismiss,
  returnFocusTo,
}: {
  ariaLabel?: string | undefined;
  ariaLabelledBy?: string | undefined;
  backdropClassName?: string | undefined;
  children: ReactNode;
  className: string;
  onClose?: (() => void) | undefined;
  onDismiss?: (() => void) | undefined;
  returnFocusTo?: HTMLElement | null | undefined;
}) {
  const handleClose = onClose ?? onDismiss ?? noop;
  const [expanded, setExpanded] = useState(false);
  const [canResize, setCanResize] = useState(false);
  const isDrawer = className.split(/\s+/).includes('desktop-drawer');
  useEffect(() => {
    if (!isDrawer || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(min-width: 768px)');
    const update = () => {
      setCanResize(query.matches);
    };
    update();
    query.addEventListener('change', update);
    return () => {
      query.removeEventListener('change', update);
    };
  }, [isDrawer]);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(handleClose);
  const previousFocusRef = useRef<HTMLElement | null | undefined>(undefined);
  if (previousFocusRef.current === undefined) {
    previousFocusRef.current =
      returnFocusTo ??
      (typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
  }

  useEffect(() => {
    onCloseRef.current = handleClose;
  }, [handleClose]);

  useEffect(() => {
    const previousFocus = previousFocusRef.current;
    if (bodyLockCount === 0)
      bodyOriginalOverflow = document.body.style.overflow;
    bodyLockCount += 1;
    document.body.style.overflow = 'hidden';

    const surface = surfaceRef.current;
    const backdrop = surface?.parentElement ?? null;
    const inerted: HTMLElement[] = [];
    let current: HTMLElement | null = backdrop;
    while (current !== null && current !== document.body) {
      const parent: HTMLElement | null = current.parentElement;
      if (parent === null) break;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === current || !(sibling instanceof HTMLElement)) continue;
        const existing = inertLocks.get(sibling);
        inertLocks.set(sibling, {
          count: (existing?.count ?? 0) + 1,
          original:
            existing === undefined
              ? sibling.hasAttribute('inert')
              : existing.original,
        });
        inerted.push(sibling);
        sibling.inert = true;
      }
      current = parent;
    }
    const initialFocusable =
      surface?.querySelector<HTMLElement>(focusableSelector);
    (initialFocusable ?? surface)?.focus();

    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      const surfaces = Array.from(
        document.querySelectorAll<HTMLElement>('[data-modal-surface="true"]'),
      );
      if (surfaces.at(-1) !== surface) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = Array.from(
        surface.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter((element) => !element.hasAttribute('aria-hidden'));
      if (focusable.length === 0) {
        event.preventDefault();
        surface.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable.at(-1);
      if (first === undefined || last === undefined) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      bodyLockCount -= 1;
      if (bodyLockCount === 0)
        document.body.style.overflow = bodyOriginalOverflow;
      for (const element of inerted) {
        const lock = inertLocks.get(element);
        if (!lock) continue;
        lock.count -= 1;
        if (lock.count === 0) {
          element.inert = lock.original;
          inertLocks.delete(element);
        }
      }
      previousFocus?.focus();
    };
  }, []);

  return (
    <Box
      className={
        backdropClassName === undefined
          ? 'desktop-drawer-backdrop'
          : `desktop-drawer-backdrop ${backdropClassName}`
      }
      data-modal-backdrop="true"
      role="presentation"
    >
      <Paper
        component="section"
        elevation={0}
        ref={surfaceRef}
        data-modal-surface="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-modal="true"
        className={`${className}${expanded ? ' drawer-expanded' : ''}`}
        role="dialog"
        tabIndex={-1}
      >
        {Children.map(children, (child) => {
          if (
            !canResize ||
            !isValidElement<{ children?: ReactNode; className?: string }>(
              child,
            ) ||
            child.type !== 'header' ||
            !child.props.className
              ?.split(/\s+/)
              .includes('desktop-drawer-header')
          )
            return child;
          return cloneElement(
            child,
            {},
            child.props.children,
            <MaterialButton
              aria-label={expanded ? 'Restore drawer width' : 'Expand drawer'}
              aria-pressed={expanded}
              className="icon-button drawer-size-toggle"
              title={expanded ? 'Restore drawer width' : 'Expand drawer'}
              type="button"
              onClick={() => {
                setExpanded((value) => !value);
              }}
            >
              {expanded ? (
                <Minimize2 aria-hidden="true" size={18} />
              ) : (
                <Maximize2 aria-hidden="true" size={18} />
              )}
            </MaterialButton>,
          );
        })}
      </Paper>
    </Box>
  );
}
