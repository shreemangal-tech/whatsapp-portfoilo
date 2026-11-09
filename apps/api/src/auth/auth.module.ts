import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';

import { AccessTokenGuard } from './access-token.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { PasswordHasher } from './password-hasher.service.js';
import { MailModule } from '../mail/mail.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { OwnerActivationService } from './owner-activation.service.js';
import { PasswordResetService } from './password-reset.service.js';

@Module({
  controllers: [AuthController],
  exports: [
    AccessTokenGuard,
    AuthService,
    OwnerActivationService,
    PasswordResetService,
    PasswordHasher,
  ],
  imports: [
    AuditModule,
    MailModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('AUTH_SECRET'),
        signOptions: { algorithm: 'HS256' },
      }),
    }),
  ],
  providers: [
    AccessTokenGuard,
    AuthService,
    OwnerActivationService,
    PasswordResetService,
    PasswordHasher,
  ],
})
export class AuthModule {}
