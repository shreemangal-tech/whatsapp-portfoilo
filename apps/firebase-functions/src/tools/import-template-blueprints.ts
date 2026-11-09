import { readFile } from 'node:fs/promises';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseBackendConfig } from '../config.js';
import {
  templateBlueprintImportSchema,
  replaceTemplateBlueprintDirectory,
} from '../whatsapp/template-blueprints.js';

const [path, mode, ...extra] = process.argv.slice(2);
if (!path || !['--check', '--apply'].includes(mode ?? '') || extra.length)
  throw new Error(
    'Usage: node dist/import-template-blueprints.js approved-directory.json --check|--apply',
  );
const bytes = await readFile(path);
if (bytes.byteLength > 256000) throw new Error('TEMPLATE_DIRECTORY_TOO_LARGE');
const input = templateBlueprintImportSchema.parse(
  JSON.parse(bytes.toString('utf8')) as unknown,
);
if (Buffer.byteLength(JSON.stringify(input)) > 256000)
  throw new Error('TEMPLATE_DIRECTORY_TOO_LARGE');
if (mode === '--check')
  process.stdout.write(
    `Validated ${String(input.items.length)} configured message options.\n`,
  );
else {
  const config = firebaseBackendConfig(process.env);
  const app = initializeApp(
      { projectId: config.projectId },
      'template-reference-import',
    ),
    db = getFirestore(app);
  try {
    const count = await replaceTemplateBlueprintDirectory(
      db,
      input,
      process.env.FIREBASE_REFERENCE_OPERATOR ?? '',
    );
    process.stdout.write(
      `Stored ${String(count)} configured message options in ${config.projectId}.\n`,
    );
  } finally {
    await db.terminate();
    await deleteApp(app);
  }
}
