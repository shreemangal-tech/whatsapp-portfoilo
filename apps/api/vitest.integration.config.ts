import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    include: ['test/**/*.integration-spec.ts'],
    setupFiles: ['test/integration.setup.ts'],
    testTimeout: 20_000,
  },
});
