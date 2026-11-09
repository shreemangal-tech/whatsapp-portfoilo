import { build } from 'esbuild';
await build({
  entryPoints: {
    index: 'src/index.ts',
    'import-specializations': 'src/tools/import-specializations.ts',
    'import-template-blueprints': 'src/tools/import-template-blueprints.ts',
  },
  bundle: true,
  outdir: 'dist',
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  external: [
    'firebase-admin',
    'firebase-admin/*',
    'firebase-functions',
    'firebase-functions/*',
    'express',
    'zod',
  ],
});
