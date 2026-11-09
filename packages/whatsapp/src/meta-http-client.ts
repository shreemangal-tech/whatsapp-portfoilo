export interface MetaHttpRequest {
  accessToken: string;
  body: unknown;
  timeoutMs: number;
  url: string;
}

export type MetaHttpGetRequest = Omit<MetaHttpRequest, 'body'>;

export interface MetaHttpResponse {
  body: unknown;
  headers: Readonly<Record<string, string>>;
  status: number;
}

export interface MetaHttpClient {
  delete?(input: MetaHttpGetRequest): Promise<MetaHttpResponse>;
  exchangeCode?(input: {
    appId: string;
    appSecret: string;
    code: string;
    timeoutMs: number;
    url: string;
  }): Promise<MetaHttpResponse>;
  get(input: MetaHttpGetRequest): Promise<MetaHttpResponse>;
  post(input: MetaHttpRequest): Promise<MetaHttpResponse>;
}

export const META_HTTP_CLIENT = Symbol('META_HTTP_CLIENT');

export class FetchMetaHttpClient implements MetaHttpClient {
  async delete(input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    const response = await fetch(input.url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${input.accessToken}`,
      },
      method: 'DELETE',
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    return this.response(response);
  }

  async exchangeCode(input: {
    appId: string;
    appSecret: string;
    code: string;
    timeoutMs: number;
    url: string;
  }): Promise<MetaHttpResponse> {
    const url = new URL(input.url);
    url.search = new URLSearchParams({
      client_id: input.appId,
      client_secret: input.appSecret,
      code: input.code,
    }).toString();
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      method: 'GET',
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    return this.response(response);
  }
  async get(input: MetaHttpGetRequest): Promise<MetaHttpResponse> {
    const response = await fetch(input.url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${input.accessToken}`,
      },
      method: 'GET',
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    return this.response(response);
  }

  async post(input: MetaHttpRequest): Promise<MetaHttpResponse> {
    const response = await fetch(input.url, {
      body: JSON.stringify(input.body),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    return this.response(response);
  }

  private async response(response: Response): Promise<MetaHttpResponse> {
    const body: unknown = await response.json().catch(() => null);
    const headers: Record<string, string> = {};
    for (const [name, value] of response.headers.entries()) {
      headers[name.toLowerCase()] = value;
    }
    return { body, headers, status: response.status };
  }
}
