import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { formatAppRelease } from '../lib/app-version';
import { AppVersion } from './app-version';

describe('deployed Admin build version', () => {
  it('accepts a short commit ID or release name', () => {
    expect(formatAppRelease('f406eef')).toBe('f406eef');
    expect(formatAppRelease('release-2026.09.26')).toBe('release-2026.09.26');
  });

  it('rejects missing or unsafe build values', () => {
    expect(formatAppRelease(undefined)).toBeNull();
    expect(formatAppRelease('')).toBeNull();
    expect(formatAppRelease('branch with spaces')).toBeNull();
    expect(formatAppRelease('<script>alert(1)</script>')).toBeNull();
    expect(formatAppRelease('x'.repeat(65))).toBeNull();
  });

  it('renders the actual provided build without making network requests', () => {
    const markup = renderToStaticMarkup(<AppVersion release="f406eef" />);
    expect(markup).toContain('role="group"');
    expect(markup).toContain('Running app build: f406eef');
    expect(markup).toContain('<code>f406eef</code>');
  });

  it('does not invent a version when the build revision is invalid', () => {
    const markup = renderToStaticMarkup(<AppVersion release="<untrusted>" />);
    expect(markup).toContain('Running app build: unavailable');
    expect(markup).toContain('Unavailable');
    expect(markup).not.toContain('<untrusted>');
  });
});
