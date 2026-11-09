import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import { apiDocumentationEnabled } from './api-documentation.js';

describe('API documentation policy', () => {
  it('keeps documentation available for local development', () => {
    const config = new ConfigService({ NODE_ENV: 'development' });

    expect(apiDocumentationEnabled(config)).toBe(true);
  });

  it('disables documentation by default in production', () => {
    const config = new ConfigService({ NODE_ENV: 'production' });

    expect(apiDocumentationEnabled(config)).toBe(false);
  });

  it('allows an explicit production opt-in', () => {
    const config = new ConfigService({
      API_DOCS_ENABLED: 'true',
      NODE_ENV: 'production',
    });

    expect(apiDocumentationEnabled(config)).toBe(true);
  });
});
