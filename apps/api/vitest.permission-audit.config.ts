import { defineConfig } from 'vitest/config';
import integration from './vitest.integration.config.js';

// PostgreSQL-backed authorization tests do not exercise Redis transport.
export default defineConfig({
  ...integration,
  test: {
    ...integration.test,
    include: [
      'test/permission-boundaries.integration-spec.ts',
      'test/plans.integration-spec.ts',
      'test/tenancy.integration-spec.ts',
      'test/doctor-identity.integration-spec.ts',
      'test/staff-password.integration-spec.ts',
    ],
    setupFiles: ['test/integration.setup.ts', 'test/permission-audit.setup.ts'],
  },
});
