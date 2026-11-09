// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { materialTheme } from '../components/ui/material-theme';

const source = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');
const tokens = new Map(
  [...source.matchAll(/(--[\w-]+):\s*([^;{}]+);/gi)].map((match) => [
    match[1],
    match[2],
  ]),
);

// Resolve the actual generated MUI variables so the same AA thresholds apply
// after semantic CSS tokens delegate their palette to the application theme.
function collectThemeVariables(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  for (const [name, child] of Object.entries(value)) {
    if (name.startsWith('--') && typeof child === 'string') {
      tokens.set(name, child);
    } else {
      collectThemeVariables(child);
    }
  }
}
collectThemeVariables(materialTheme.generateStyleSheets());

function resolveColour(token: string, visited = new Set<string>()): string {
  if (visited.has(token)) throw new Error(`Circular colour token ${token}`);
  visited.add(token);
  const value = tokens.get(token)?.trim();
  if (!value) throw new Error(`Missing opaque colour token ${token}`);
  const reference = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (reference) return resolveColour(reference, visited);
  if (!/^#[\da-f]{6}$/i.test(value)) {
    throw new Error(`Unsupported opaque colour token ${token}: ${value}`);
  }
  return value;
}

function luminance(token: string): number {
  const hex = resolveColour(token);
  const channels = [1, 3, 5].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels.reduce(
    (sum, channel, index) =>
      sum + channel * ([0.2126, 0.7152, 0.0722][index] ?? 0),
    0,
  );
}
function contrast(foreground: string, background: string): number {
  const values = [
    luminance(`--color-${foreground}`),
    luminance(`--color-${background}`),
  ].sort((a, b) => a - b);
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}
describe('premium semantic colour contrast', () => {
  it.each([
    ['text', 'surface'],
    ['text-muted', 'surface'],
    ['text-muted', 'page'],
    ['primary', 'surface'],
    ['primary-hover', 'surface'],
    ['primary', 'primary-soft'],
    ['success', 'success-soft'],
    ['warning', 'warning-soft'],
    ['danger', 'danger-soft'],
    ['info', 'info-soft'],
    ['sidebar-muted', 'sidebar'],
  ])('%s on %s meets AA normal text contrast', (foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
  });
  it.each([
    ['control-border', 'surface'],
    ['focus', 'surface'],
    ['focus-on-dark', 'sidebar'],
  ])('%s on %s meets non-text contrast', (foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(3);
  });
  it('distinguishes operational success from brand selection and keeps aliases', () => {
    expect(resolveColour('--color-success')).not.toBe(
      resolveColour('--color-primary'),
    );
    expect(tokens.get('--color-success-soft')).not.toBe(
      tokens.get('--color-primary-soft'),
    );
    expect(source).toContain('--accent: var(--color-primary)');
    expect(source).toContain('--success: var(--color-success)');
  });
});
