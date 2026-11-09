import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function apiDocumentationEnabled(config: ConfigService): boolean {
  const explicitlyEnabled = config.get<string>('API_DOCS_ENABLED') === 'true';
  return explicitlyEnabled || config.get<string>('NODE_ENV') !== 'production';
}

export function configureApiDocumentation(app: INestApplication): void {
  if (!apiDocumentationEnabled(app.get(ConfigService))) return;

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Clinic WhatsApp Receptionist API')
    .setDescription(
      'Operational API for clinic appointment and messaging workflows',
    )
    .setVersion('1.0')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);
}
