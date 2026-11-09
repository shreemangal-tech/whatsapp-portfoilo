'use client';

import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter';
import { ThemeProvider } from '@mui/material/styles';
import type { ReactNode } from 'react';

import { materialTheme } from './material-theme';

export function MaterialProvider({ children }: { children: ReactNode }) {
  return (
    <AppRouterCacheProvider options={{ key: 'clinic', enableCssLayer: true }}>
      <ThemeProvider theme={materialTheme}>{children}</ThemeProvider>
    </AppRouterCacheProvider>
  );
}
