'use client';

import { createTheme } from '@mui/material/styles';

declare module '@mui/material/styles' {
  interface CssThemeVariables {
    enabled: true;
  }
}

export const materialTheme = createTheme({
  cssVariables: { cssVarPrefix: 'clinic' },
  breakpoints: { values: { xs: 0, sm: 640, md: 768, lg: 1100, xl: 1440 } },
  palette: {
    primary: { main: '#0f766e', dark: '#115e59', contrastText: '#ffffff' },
    secondary: { main: '#475569' },
    success: { main: '#166534' },
    error: { main: '#b42318' },
    warning: { main: '#92400e' },
    info: { main: '#1d4ed8' },
    background: { default: '#f6f8fa', paper: '#ffffff' },
    text: { primary: '#172532', secondary: '#475569' },
    divider: '#d6e0e5',
  },
  typography: {
    fontFamily: 'var(--font-sans)',
    button: { textTransform: 'none', fontWeight: 700 },
    body1: { fontSize: '1rem', lineHeight: 1.5 },
    body2: { fontSize: '0.875rem', lineHeight: 1.5 },
    h1: { fontSize: '2rem', fontWeight: 700, lineHeight: 1.2 },
    h2: { fontSize: '1.5rem', fontWeight: 650, lineHeight: 1.3 },
    h3: { fontSize: '1.25rem', fontWeight: 650, lineHeight: 1.3 },
    subtitle1: { fontSize: '1rem', fontWeight: 600, lineHeight: 1.5 },
    caption: { fontSize: '0.8125rem', lineHeight: 1.5 },
  },
  shape: { borderRadius: 8 },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true, disableRipple: true },
      styleOverrides: {
        root: {
          minWidth: 'auto',
          gap: '0.5rem',
          lineHeight: 1.35,
          fontSize: '0.875rem',
          minHeight: 44,
          padding: '10px 14px',
          '&.Mui-focusVisible': {
            outline: '3px solid #0f766e',
            outlineOffset: 3,
          },
        },
        outlined: ({ ownerState }) => ({
          borderColor:
            ownerState.color === 'error'
              ? 'var(--color-danger)'
              : 'var(--color-control-border)',
          '&:hover': { backgroundColor: 'var(--color-surface-subtle)' },
        }),
        sizeSmall: { minHeight: 36, padding: '6px 10px' },
      },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: { root: { borderRadius: 12 } },
    },
    MuiInputBase: {
      styleOverrides: {
        input: { fontSize: '1rem', boxSizing: 'border-box' },
      },
    },
    MuiNativeSelect: {
      styleOverrides: {
        select: { appearance: 'auto', paddingRight: '0.75rem' },
      },
    },
    MuiCheckbox: {
      styleOverrides: {
        root: {
          '&.Mui-focusVisible': {
            outline: '3px solid #0f766e',
            outlineOffset: 3,
          },
        },
      },
    },
    MuiRadio: {
      styleOverrides: {
        root: {
          '&.Mui-focusVisible': {
            outline: '3px solid #0f766e',
            outlineOffset: 3,
          },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { height: 'auto', font: 'inherit' },
        label: { padding: 0, whiteSpace: 'inherit' },
      },
    },
    MuiAlert: { styleOverrides: { message: { display: 'contents' } } },
  },
});
