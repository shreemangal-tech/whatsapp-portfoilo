import { defineConfig, devices } from '@playwright/test';

const port = process.env.ADMIN_E2E_PORT ?? '3107';
const workspaceMode = process.env.NEXT_PUBLIC_WORKSPACE_MODE ?? 'clinic';

export default defineConfig({
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
  outputDir: 'test-results/playwright',
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'line',
  retries: process.env.CI ? 2 : 0,
  // UI journeys share a dev server; bound browser memory and cold compilation load.
  workers: 1,
  testDir: './e2e',
  // Static Hosting headers require the dedicated Hosting emulator configuration.
  testIgnore: [
    '**/firebase-hosting.spec.ts',
    ...(workspaceMode === 'clinic' ? ['**/business-profile.spec.ts'] : []),
  ],
  use: {
    baseURL: process.env.ADMIN_BASE_URL ?? `http://localhost:${port}`,
    colorScheme: 'light',
    locale: 'en-IN',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    timezoneId: 'Asia/Kolkata',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `pnpm dev --port ${port}`,
    env: {
      ADMIN_NEXT_DIST_DIR: '.next-playwright',
      DESIGN_SYSTEM_PREVIEW_ENABLED: 'true',
      NEXT_PUBLIC_WORKSPACE_MODE: workspaceMode,
    },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    url: process.env.ADMIN_BASE_URL ?? `http://localhost:${port}`,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { height: 900, width: 1440 },
      },
    },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        viewport: { height: 900, width: 1440 },
      },
    },
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
        viewport: { height: 900, width: 1440 },
      },
    },
    {
      name: 'edge',
      use: {
        ...devices['Desktop Edge'],
        channel: 'msedge',
        viewport: { height: 900, width: 1440 },
      },
    },
  ],
});
