import { readFile } from 'node:fs/promises';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseBackendConfig } from '../config.js';
import {
  specializationImportSchema,
  replaceSpecializationDirectory,
} from '../catalog/specialization-directory.service.js';

const [path, mode, ...extra] = process.argv.slice(2);
if (!path || !['--check', '--apply'].includes(mode ?? '') || extra.length)
  throw new Error(
    'Usage: node dist/import-specializations.js approved-directory.json --check|--apply',
  );
const bytes = await readFile(path);
if (bytes.byteLength > 256_000)
  throw new Error('REFERENCE_DIRECTORY_TOO_LARGE');
const input = specializationImportSchema.parse(
  JSON.parse(bytes.toString('utf8')) as unknown,
);
if (mode === '--check')
  process.stdout.write(
    `Validated ${String(input.items.length)} configured specialization items.\n`,
  );
else {
  const config = firebaseBackendConfig(process.env);
  const app = initializeApp(
    { projectId: config.projectId },
    'reference-import',
  );
  const db = getFirestore(app);
  try {
    const count = await replaceSpecializationDirectory(
      db,
      input,
      process.env.FIREBASE_REFERENCE_OPERATOR ?? '',
    );
    process.stdout.write(
      `Stored ${String(count)} specialization items in ${config.projectId}.\n`,
    );
  } finally {
    await db.terminate();
    await deleteApp(app);
  }
}
