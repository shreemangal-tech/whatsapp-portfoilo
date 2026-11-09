import { Inject, Injectable } from '@nestjs/common';
import { MetaWhatsAppProvider as SharedMetaWhatsAppProvider } from '@clinic/whatsapp';
import { META_HTTP_CLIENT, type MetaHttpClient } from './meta-http-client.js';
import {
  WHATSAPP_PROVIDER_CONFIG,
  type WhatsAppProviderConfig,
} from '../whatsapp.config.js';
@Injectable()
export class MetaWhatsAppProvider extends SharedMetaWhatsAppProvider {
  constructor(
    @Inject(META_HTTP_CLIENT) http: MetaHttpClient,
    @Inject(WHATSAPP_PROVIDER_CONFIG) config: WhatsAppProviderConfig,
  ) {
    super(http, config);
  }
}
