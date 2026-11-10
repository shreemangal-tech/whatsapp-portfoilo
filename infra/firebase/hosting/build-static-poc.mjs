import { cp, mkdir, readFile, writeFile, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, resolve } from 'node:path';
import process from 'node:process';
import console from 'node:console';
import {
  contentSecurityPolicy,
  patientPortalContentSecurityPolicy,
} from '../../../apps/admin/lib/security-headers.ts';

const root = resolve(import.meta.dirname, '../../..');
const target = resolve(root, '.firebase-hosting-poc');
const source = resolve(root, 'apps/admin');
await mkdir(target, { recursive: true });
await cp(source, target, {
  recursive: true,
  filter: (p) =>
    ![
      'node_modules',
      'out',
      'dist',
      'test-results',
      'playwright-report',
    ].includes(basename(p)) && !basename(p).startsWith('.next'),
});
const tsconfig = JSON.parse(
  await readFile(resolve(target, 'tsconfig.json'), 'utf8'),
);
tsconfig.extends = '../tsconfig.base.json';
await writeFile(
  resolve(target, 'tsconfig.json'),
  JSON.stringify(tsconfig, null, 2),
);
if (!existsSync(resolve(target, 'node_modules')))
  await symlink(
    resolve(source, 'node_modules'),
    resolve(target, 'node_modules'),
    'junction',
  );
// Preserve the production app/config in place. Only this disposable copy exports.
await writeFile(
  resolve(target, 'next.config.ts'),
  `import type { NextConfig } from 'next';\nconst config: NextConfig = { output: 'export', distDir: '.next-static', reactStrictMode: true, transpilePackages: ['@clinic/contracts', '@clinic/ui'] };\nexport default config;\n`,
);
// robots.ts is already constant. Mark only the disposable export copy static.
await writeFile(
  resolve(target, 'app/robots.ts'),
  (await readFile(resolve(source, 'app/robots.ts'), 'utf8')) +
    '\nexport const dynamic = "force-static";\n',
);
const apiBaseUrl =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api/v1';
const common = [
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=()',
  },
];
const config = {
  hosting: {
    public: '.next-static',
    ignore: ['firebase.json', '**/.*', '**/node_modules/**'],
    cleanUrls: true,
    headers: [
      // Superstatic's glob-slasher normalizes URLs to backslashes on Windows.
      // RE2 patterns bypass that glob mismatch and also match cloud URL slashes.
      {
        regex: '.*',
        headers: [
          ...common,
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy({ apiBaseUrl, isDevelopment: false }),
          },
        ],
      },
      {
        regex: '^[/\\\\]a(?:\\.html|[/\\\\].*)?$',
        headers: [
          ...common,
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'Pragma', value: 'no-cache' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
          {
            key: 'Content-Security-Policy',
            value: patientPortalContentSecurityPolicy({ apiBaseUrl }),
          },
        ],
      },
    ],
  },
  emulators: {
    hosting: { host: '127.0.0.1', port: 5108 },
    ui: { enabled: false },
  },
};
await writeFile(
  resolve(target, 'firebase.json'),
  JSON.stringify(config, null, 2) + '\n',
);
const next = resolve(source, 'node_modules/next/dist/bin/next');
if (!process.argv.includes('--reuse-export')) {
  const result = spawnSync(process.execPath, [next, 'build'], {
    cwd: target,
    stdio: 'inherit',
    env: {
      ...process.env,
      NEXT_PUBLIC_API_BASE_URL: apiBaseUrl,
      NEXT_PUBLIC_WORKSPACE_MODE: 'clinic',
    },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const files = ['index.html', 'a.html', '404.html', 'clinic-pattern.svg'];
for (const file of files) await readFile(resolve(target, '.next-static', file));
console.log(
  `Static export verified: ${files.join(', ')}. Hosting config: ${target}/firebase.json`,
);
