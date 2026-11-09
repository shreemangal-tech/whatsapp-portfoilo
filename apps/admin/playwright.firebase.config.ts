import { defineConfig } from '@playwright/test';
import baseline from './playwright.config';

const staticConfig = { ...baseline };
delete staticConfig.webServer;

export default defineConfig({
  ...staticConfig,
  testIgnore: [],
  testMatch: [
    'smoke.spec.ts',
    'browser-safety-net.spec.ts',
    'firebase-hosting.spec.ts',
  ],
  outputDir: '../../.firebase-hosting-poc/browser-results',
  workers: 1,
  use: { ...baseline.use, baseURL: 'http://127.0.0.1:5108' },
});
