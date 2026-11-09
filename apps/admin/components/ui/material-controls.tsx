'use client';

import MuiButton from '@mui/material/Button';
import type { ButtonProps as MuiButtonProps } from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import InputBase from '@mui/material/InputBase';
import NativeSelect from '@mui/material/NativeSelect';
import Paper from '@mui/material/Paper';
import Radio from '@mui/material/Radio';
import Link from '@mui/material/Link';
import NextLink from 'next/link';
import { styled } from '@mui/material/styles';
import { forwardRef } from 'react';
import type {
  ButtonHTMLAttributes,
  AnchorHTMLAttributes,
  ComponentProps,
  HTMLAttributes,
  InputHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export { default as MaterialTable } from '@mui/material/Table';
export { default as MaterialTableHead } from '@mui/material/TableHead';
export { default as MaterialTableBody } from '@mui/material/TableBody';
export { default as MaterialTableFooter } from '@mui/material/TableFooter';
export { default as MaterialTableRow } from '@mui/material/TableRow';
export { default as MaterialTableCell } from '@mui/material/TableCell';

// A phrasing-content root keeps implicit <label> associations valid. Contents
// layout also preserves existing flex/grid placement of the native control.
const ControlRoot = styled('span')({ display: 'contents' });

// Keep the native element contracts at the feature boundary: form libraries,
// labels, refs and event handlers still receive the original DOM elements.
export const MaterialButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'> &
    Pick<MuiButtonProps, 'color' | 'variant' | 'size' | 'loading'>
>(function MaterialButton({ type = 'submit', ...props }, ref) {
  return <MuiButton disableRipple ref={ref} type={type} {...props} />;
});

export const MaterialInput = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function MaterialInput(props, ref) {
  const {
    checked,
    defaultChecked,
    disabled,
    type = 'text',
    ...inputProps
  } = props;
  if (type === 'hidden') {
    return (
      <input disabled={disabled} ref={ref} type="hidden" {...inputProps} />
    );
  }
  if (type === 'checkbox' || type === 'radio') {
    const Control = type === 'checkbox' ? Checkbox : Radio;
    return (
      <Control
        checked={checked}
        defaultChecked={defaultChecked}
        disabled={disabled}
        disableRipple
        slotProps={{ input: { ...inputProps, ref } }}
        className="clinic-choice-control"
        sx={{ padding: 0, width: 20, height: 20, flex: '0 0 auto' }}
      />
    );
  }
  return (
    <InputBase
      slots={{ root: ControlRoot }}
      disabled={disabled}
      inputProps={{
        ...inputProps,
        className: `clinic-text-control ${inputProps.className ?? ''}`,
      }}
      inputRef={ref}
      sx={{ display: 'contents' }}
      type={type}
    />
  );
});

function NoSelectIcon() {
  return null;
}

export const MaterialSelect = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement>
>(function MaterialSelect({ children, disabled, ...props }, ref) {
  return (
    <NativeSelect
      disabled={disabled}
      IconComponent={NoSelectIcon}
      input={<InputBase slots={{ root: ControlRoot }} />}
      inputProps={{
        ...props,
        className: `clinic-text-control ${props.className ?? ''}`,
      }}
      inputRef={ref}
    >
      {children}
    </NativeSelect>
  );
});

export const MaterialTextarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function MaterialTextarea({ disabled, rows, ...props }, ref) {
  return (
    <InputBase
      slots={{ root: ControlRoot }}
      disabled={disabled}
      inputComponent="textarea"
      inputProps={{
        ...props,
        className: `clinic-text-control ${props.className ?? ''}`,
      }}
      inputRef={ref}
      multiline
      rows={rows}
      sx={{ display: 'contents' }}
    />
  );
});

export const MaterialCard = forwardRef<
  HTMLElement,
  HTMLAttributes<HTMLElement>
>(function MaterialCard(props, ref) {
  return <Paper component="article" elevation={0} ref={ref} {...props} />;
});

export const MaterialAnchor = forwardRef<
  HTMLAnchorElement,
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'color'>
>(function MaterialAnchor(props, ref) {
  return <Link ref={ref} underline="none" {...props} />;
});

export function MaterialRouteLink(props: ComponentProps<typeof NextLink>) {
  return <Link component={NextLink} underline="none" {...props} />;
}

export const MaterialPanel = forwardRef<
  HTMLElement,
  HTMLAttributes<HTMLElement>
>(function MaterialPanel(props, ref) {
  return <Paper component="section" elevation={0} ref={ref} {...props} />;
});
