import { PortfolioFrozenReplyService } from '../portfolio/turns/portfolio-frozen-reply.service.js';
import { PortfolioTurnModelService } from '../portfolio/turns/portfolio-turn-model.service.js';
import { PortfolioTurnProcessorService } from '../portfolio/turns/portfolio-turn-processor.service.js';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PortfolioTurnGroupingService } from '../portfolio/turns/portfolio-turn-grouping.service.js';

import { AutomationModule } from '../automation/automation.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { LiveEventsModule } from '../live-events/live-events.module.js';
import { MailModule } from '../mail/mail.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PortfolioOpenRouterService } from '../portfolio/portfolio-openrouter.service.js';
import { PortfolioTurnPlannerService } from '../portfolio/portfolio-turn-planner.service.js';
import { PortfolioInquiryModule } from '../portfolio/portfolio-inquiry.module.js';
import { PortfolioHandoffEmailService } from '../portfolio/portfolio-handoff-email.service.js';

import {
  FetchMetaHttpClient,
  META_HTTP_CLIENT,
} from './meta/meta-http-client.js';
import { MetaWhatsAppProvider } from './meta/meta-whatsapp-provider.js';
import {
  BullMqOutboundMessageQueue,
  OUTBOUND_MESSAGE_QUEUE,
} from './outbound/outbound-message-queue.js';
import { OutboundMessageProcessor } from './outbound/outbound-message-processor.service.js';
import { OutboundMessageDispatcher } from './outbound/outbound-message-dispatcher.service.js';
import { OutboundMessageService } from './outbound/outbound-message.service.js';
import { OutboundMessageWorker } from './outbound/outbound-message.worker.js';
import { WhatsAppMessagingPolicy } from './outbound/messaging-policy.service.js';
import { CredentialCipher } from './credentials/credential-cipher.js';
import { MESSAGING_PROVIDER } from './provider/messaging-provider.js';
import { WebhookEventProcessor } from './processing/webhook-event-processor.service.js';
import { WebhookWorker } from './processing/webhook.worker.js';
import {
  createWhatsAppProviderConfig,
  WHATSAPP_PROVIDER_CONFIG,
} from './whatsapp.config.js';
import { BullMqWebhookQueue, WEBHOOK_QUEUE } from './webhooks/webhook-queue.js';
import { WebhookIngestionService } from './webhooks/webhook-ingestion.service.js';
import { WhatsAppWebhookController } from './webhooks/whatsapp-webhook.controller.js';
import { MessageTemplateController } from './templates/message-template.controller.js';
import { MessageTemplateService } from './templates/message-template.service.js';
import { WhatsappConnectionController } from './connection/whatsapp-connection.controller.js';
import { WhatsappConnectionService } from './connection/whatsapp-connection.service.js';
import {
  BullMqReadReceiptQueue,
  READ_RECEIPT_QUEUE,
} from './read-receipts/read-receipt-queue.js';
import { ReadReceiptProcessor } from './read-receipts/read-receipt-processor.service.js';
import { ReadReceiptWorker } from './read-receipts/read-receipt.worker.js';

@Module({
  imports: [
    AuditModule,
    AuthModule,
    AutomationModule,
    LiveEventsModule,
    MailModule,
    PortfolioInquiryModule,
    TenancyModule,
  ],
  controllers: [
    MessageTemplateController,
    WhatsappConnectionController,
    WhatsAppWebhookController,
  ],
  exports: [
    CredentialCipher,
    READ_RECEIPT_QUEUE,
    MESSAGING_PROVIDER,
    MessageTemplateService,
    OUTBOUND_MESSAGE_QUEUE,
    OutboundMessageService,
    WhatsappConnectionService,
    WEBHOOK_QUEUE,
  ],
  providers: [
    PortfolioTurnGroupingService,
    PortfolioTurnProcessorService,
    PortfolioTurnModelService,
    PortfolioFrozenReplyService,
    FetchMetaHttpClient,
    { provide: META_HTTP_CLIENT, useExisting: FetchMetaHttpClient },
    {
      inject: [ConfigService],
      provide: WHATSAPP_PROVIDER_CONFIG,
      useFactory: createWhatsAppProviderConfig,
    },
    MetaWhatsAppProvider,
    { provide: MESSAGING_PROVIDER, useExisting: MetaWhatsAppProvider },
    CredentialCipher,
    BullMqWebhookQueue,
    { provide: WEBHOOK_QUEUE, useExisting: BullMqWebhookQueue },
    WebhookIngestionService,
    WebhookEventProcessor,
    WebhookWorker,
    WhatsAppMessagingPolicy,
    BullMqOutboundMessageQueue,
    {
      provide: OUTBOUND_MESSAGE_QUEUE,
      useExisting: BullMqOutboundMessageQueue,
    },
    OutboundMessageService,
    OutboundMessageDispatcher,
    OutboundMessageProcessor,
    PortfolioOpenRouterService,
    PortfolioTurnPlannerService,
    PortfolioHandoffEmailService,
    OutboundMessageWorker,
    BullMqReadReceiptQueue,
    { provide: READ_RECEIPT_QUEUE, useExisting: BullMqReadReceiptQueue },
    ReadReceiptProcessor,
    ReadReceiptWorker,
    MessageTemplateService,
    WhatsappConnectionService,
  ],
})
export class WhatsAppModule {}
