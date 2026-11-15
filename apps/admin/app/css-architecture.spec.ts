// @vitest-environment node

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

describe('CSS architecture', () => {
  it('keeps temporary repair and polish layers out of the application cascade', () => {
    const appDirectory = join(process.cwd(), 'app');
    const layout = readFileSync(join(appDirectory, 'layout.tsx'), 'utf8');
    const stylesheetNames = readdirSync(appDirectory).filter((name) =>
      name.endsWith('.css'),
    );

    expect(layout).not.toMatch(/(?:repair|polish)\.css/);
    expect(
      stylesheetNames.filter((name) => /repair|polish/.test(name)),
    ).toEqual([]);
  });

  it('documents every root stylesheet and keeps semantic token ownership in globals', () => {
    const appDirectory = join(process.cwd(), 'app');
    const layout = readFileSync(join(appDirectory, 'layout.tsx'), 'utf8');
    const imports = [...layout.matchAll(/import '\.\/([^']+\.css)';/g)].map(
      (match) => {
        if (!match[1]) throw new Error('Invalid stylesheet import');
        return match[1];
      },
    );
    const ownership = readFileSync(
      join(process.cwd(), '../../docs/redesign/PREMIUM_UI_2026-10-09.md'),
      'utf8',
    );
    expect([...imports].sort()).toEqual(
      readdirSync(appDirectory)
        .filter((name) => name.endsWith('.css'))
        .sort(),
    );
    expect(new Set(imports).size).toBe(imports.length);
    expect(imports[0]).toBe('globals.css');
    for (const name of imports) {
      expect(ownership).toContain(`| ${name}`);
      const css = readFileSync(join(appDirectory, name), 'utf8');
      if (name !== 'globals.css') {
        expect(css).not.toMatch(/--color-(?:primary|text|success|sidebar)\s*:/);
      }
    }
  });
});
