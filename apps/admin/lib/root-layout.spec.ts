import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_LANGUAGE,
  MAIN_CONTENT_ID,
  SkipLink,
} from '../app/accessibility';

describe('root layout accessibility', () => {
  it('declares the document language and provides skip navigation', () => {
    const markup = renderToStaticMarkup(SkipLink());

    expect(DOCUMENT_LANGUAGE).toBe('en-IN');
    expect(markup).toContain(`href="#${MAIN_CONTENT_ID}"`);
    expect(markup).toContain('Skip to main content');
  });
});
