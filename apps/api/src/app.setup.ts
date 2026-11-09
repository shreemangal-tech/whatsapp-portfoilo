import {
  ValidationPipe,
  VersioningType,
  type INestApplication,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export function configureApplication(app: INestApplication): void {
  const instance = app.getHttpAdapter().getInstance() as {
    set(name: string, value: unknown): void;
  };
  const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? '0');
  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0) {
    throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
  }
  instance.set('trust proxy', trustProxyHops);
  app.use((request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()',
    );
    if (request.secure) {
      response.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
    if (request.path.startsWith('/api/v1/patient-portal')) {
      response.setHeader('Cache-Control', 'no-store, private, max-age=0');
      response.setHeader('Pragma', 'no-cache');
      response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    if (process.env.ENFORCE_HTTPS === 'true' && !request.secure) {
      response.status(400).json({
        code: 'HTTPS_REQUIRED',
        message: 'HTTPS is required.',
        statusCode: 400,
      });
      return;
    }
    next();
  });
  const allowedBrowserOrigins = [
    process.env.ADMIN_BASE_URL ?? 'http://localhost:3000',
    process.env.PATIENT_PORTAL_BASE_URL ??
      process.env.ADMIN_BASE_URL ??
      'http://localhost:3000',
  ].map((value) => new URL(value).origin);
  app.enableCors({
    credentials: true,
    origin: [...new Set(allowedBrowserOrigins)],
  });
  app.enableVersioning({ defaultVersion: '1', type: VersioningType.URI });
  app.setGlobalPrefix('api', {
    exclude: ['health/live', 'health/ready', 'metrics', 'webhooks/whatsapp'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      forbidNonWhitelisted: true,
      transform: true,
      whitelist: true,
    }),
  );
}
