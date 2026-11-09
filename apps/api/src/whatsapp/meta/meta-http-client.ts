import { Injectable } from '@nestjs/common';
import { FetchMetaHttpClient as SharedFetchMetaHttpClient } from '@clinic/whatsapp';
export type {
  MetaHttpRequest,
  MetaHttpGetRequest,
  MetaHttpResponse,
  MetaHttpClient,
} from '@clinic/whatsapp';
export { META_HTTP_CLIENT } from '@clinic/whatsapp';
@Injectable()
export class FetchMetaHttpClient extends SharedFetchMetaHttpClient {}
