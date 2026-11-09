import { Module } from '@nestjs/common';

import { MAIL_PROVIDER } from './mail-provider.js';
import { ResendMailProvider } from './resend-mail.provider.js';
import { MailService } from './mail.service.js';

@Module({
  exports: [MailService],
  providers: [
    MailService,
    { provide: MAIL_PROVIDER, useClass: ResendMailProvider },
  ],
})
export class MailModule {}
