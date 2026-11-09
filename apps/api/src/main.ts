import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { parseRuntimeConfig } from '@clinic/config';

import { configureApiDocumentation } from './api-documentation.js';
import { AppModule } from './app.module.js';
import { configureApplication } from './app.setup.js';

export async function bootstrap(): Promise<void> {
  parseRuntimeConfig('API', process.env);
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  configureApplication(app);
  configureApiDocumentation(app);

  const port = Number.parseInt(process.env.API_PORT ?? '3001', 10);
  await app.listen(port, '0.0.0.0');
}

if (process.env.NODE_ENV !== 'test') {
  void bootstrap();
}
