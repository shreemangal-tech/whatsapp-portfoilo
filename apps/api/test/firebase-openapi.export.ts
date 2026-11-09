import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../dist/app.module.js';
import { configureApplication } from '../dist/app.setup.js';
import type { AppModule as SourceAppModule } from '../src/app.module.js';
import type {
  configureApplication as SourceConfigureApplication,
} from '../src/app.setup.js';

const configureCompiledApplication =
  configureApplication as typeof SourceConfigureApplication;

// Read-only metadata export. Never initialize this script against clinic data.
const database = new URL(process.env.DATABASE_URL ?? '');
if (
  database.hostname !== '127.0.0.1' ||
  database.pathname !== '/clinic_firebase_s00_test'
) {
  throw new Error('DISPOSABLE_S00_DATABASE_REQUIRED');
}
if (process.env.NODE_ENV !== 'test') throw new Error('TEST_ENV_REQUIRED');
const module = await Test.createTestingModule({
  imports: [AppModule as typeof SourceAppModule],
}).compile();
const app = module.createNestApplication({ rawBody: true });
try {
  configureCompiledApplication(app);
  await app.init();
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('S00 legacy API snapshot')
      .setVersion('1.0')
      .build(),
  );
  await writeFile(
    resolve(
      import.meta.dirname,
      '../../../docs/firebase/S00_OPENAPI_SNAPSHOT.json',
    ),
    JSON.stringify(document, null, 2) + '\n',
  );
  console.log(
    `Exported ${String(Object.keys(document.paths).length)} OpenAPI paths.`,
  );
} finally {
  await app.close();
}
