import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { parseRuntimeConfig } from '@clinic/config';

import { AppModule } from './app.module.js';

export async function bootstrapWorker(): Promise<void> {
  if (process.env.QUEUE_WORKERS_ENABLED !== 'true') {
    throw new Error('Worker process requires QUEUE_WORKERS_ENABLED=true.');
  }
  parseRuntimeConfig('WORKER', process.env);
  const application = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });
  application.useLogger(application.get(Logger));
  application.enableShutdownHooks();
  application
    .get(Logger)
    .log(
      { release: process.env.APP_RELEASE ?? 'unknown' },
      'Queue worker process started',
    );
}

if (process.env.NODE_ENV !== 'test') {
  void bootstrapWorker();
}
