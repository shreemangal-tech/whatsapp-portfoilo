import { authResponseSchema } from '@clinic/contracts';
import { ZodError, type ZodType } from 'zod';

import { getApiOrigin } from './api-url';

export const apiBase = `${getApiOrigin()}/api/v1`;

type ApiMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

interface ApiFetchOptions {
  accept?: string;
  body?: unknown;
  clinicId?: string;
  method?: ApiMethod;
  signal?: AbortSignal;
  token?: string;
}

let activeAccessToken: string | undefined;
let tokenInvalidated = false;
let authGeneration = 0;
let refreshInFlight: Promise<string | null> | null = null;

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export function setApiAccessToken(token: string | undefined): void {
  authGeneration += 1;
  activeAccessToken = token;
  tokenInvalidated = token === undefined;
}

export function getApiAccessToken(fallback?: string): string | undefined {
  return tokenInvalidated ? undefined : (activeAccessToken ?? fallback);
}

export async function apiFetch(
  path: string,
  options: ApiFetchOptions = {},
): Promise<Response> {
  const generation = authGeneration;
  const requestToken = getApiAccessToken(options.token);
  const response = await performFetch(path, options, requestToken);
  if (response.status !== 401) return response;
  if (!shouldRefresh(path)) {
    if (path.split('?')[0] === '/auth/refresh' && generation === authGeneration)
      setApiAccessToken(undefined);
    return response;
  }
  // An explicit login/logout changed the session; never replay an old request
  // using the credentials of the newly signed-in account.
  if (generation !== authGeneration || tokenInvalidated) return response;
  const currentToken = getApiAccessToken(options.token);
  if (currentToken && currentToken !== requestToken)
    return performFetch(path, options, currentToken);

  const refreshedToken = await refreshAccessToken();
  if (refreshedToken === null || generation !== authGeneration)
    return response;
  return performFetch(path, options, refreshedToken);
}

export async function apiRequest<T>(
  path: string,
  schema: ZodType<T>,
  options: ApiFetchOptions = {},
): Promise<T> {
  const response = await apiFetch(path, options);
  if (!response.ok) throw await responseError(response);
  const parsed = schema.parse(await response.json());
  rememberAuthToken(path, parsed);
  return parsed;
}

export async function apiRequestNullable<T>(
  path: string,
  schema: ZodType<T>,
  options: ApiFetchOptions = {},
): Promise<T | null> {
  const response = await apiFetch(path, options);
  if (!response.ok) throw await responseError(response);
  const body = await response.text();
  if (body.trim() === '') return null;
  return schema.nullable().parse(JSON.parse(body) as unknown);
}

export async function apiRequestVoid(
  path: string,
  options: {
    clinicId: string;
    method: 'DELETE' | 'POST';
    signal?: AbortSignal;
    token: string;
  },
): Promise<void> {
  const response = await apiFetch(path, options);
  if (!response.ok) throw await responseError(response);
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === 'PLAN_FEATURE_NOT_AVAILABLE') {
      const feature = error.details.feature;
      return typeof feature === 'string'
        ? `Your clinic plan does not include ${feature.replaceAll('_', ' ')}.`
        : 'Your clinic plan does not include this feature.';
    }
    if (error.code === 'CLINIC_SUBSCRIPTION_INACTIVE') {
      const status = error.details.status;
      if (status === 'UNASSIGNED')
        return 'This clinic needs a subscription before paid modules can be used.';
      if (status === 'NOT_STARTED')
        return 'This clinic subscription has not started yet.';
      if (status === 'EXPIRED') return 'This clinic subscription has expired.';
      if (status === 'SUSPENDED')
        return 'This clinic subscription is suspended.';
      if (status === 'CANCELLED')
        return 'This clinic subscription is cancelled.';
    }
    if (error.status === 429 || error.message.includes('ThrottlerException')) {
      return 'Too many requests. Please wait a moment and try again.';
    }
    return error.message;
  }
  if (error instanceof ZodError) {
    return 'The server returned an unexpected response. Refresh and try again.';
  }
  if (error instanceof TypeError) {
    return 'We could not reach the server. Check your connection and try again.';
  }
  return error instanceof Error
    ? error.message
    : 'The request could not be completed.';
}

async function performFetch(
  path: string,
  options: ApiFetchOptions,
  token: string | undefined,
): Promise<Response> {
  const headers = new Headers({ Accept: options.accept ?? 'application/json' });
  if (token !== undefined) headers.set('Authorization', `Bearer ${token}`);
  if (options.clinicId !== undefined)
    headers.set('X-Clinic-Id', options.clinicId);
  if (options.body !== undefined)
    headers.set('Content-Type', 'application/json');

  return fetch(`${apiBase}${path}`, {
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
    credentials: 'include',
    headers,
    method: options.method ?? 'GET',
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

function shouldRefresh(path: string): boolean {
  return !['/auth/login', '/auth/logout', '/auth/refresh'].includes(
    path.split('?')[0] ?? path,
  );
}

function rememberAuthToken(path: string, value: unknown): void {
  const basePath = path.split('?')[0] ?? path;
  if (basePath !== '/auth/login' && basePath !== '/auth/refresh') return;
  if (
    typeof value === 'object' &&
    value !== null &&
    'accessToken' in value &&
    typeof value.accessToken === 'string' &&
    value.accessToken !== ''
  ) {
    setApiAccessToken(value.accessToken);
  }
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight !== null) return refreshInFlight;

  const generation = authGeneration;
  refreshInFlight = fetch(`${apiBase}/auth/refresh`, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    method: 'POST',
  })
    .then(async (response) => {
      if (generation !== authGeneration) return null;
      if (!response.ok) {
        if (response.status === 401) setApiAccessToken(undefined);
        return null;
      }
      const refreshed = authResponseSchema.parse(await response.json());
      if (generation !== authGeneration) return null;
      activeAccessToken = refreshed.accessToken;
      tokenInvalidated = false;
      return refreshed.accessToken;
    })
    .catch(() => null)
    .finally(() => {
      refreshInFlight = null;
    });

  return refreshInFlight;
}

async function responseError(response: Response): Promise<ApiRequestError> {
  let message = fallbackForStatus(response.status);
  let code: string | undefined;
  let details: Readonly<Record<string, unknown>> = {};
  try {
    const payload: unknown = await response.json();
    if (
      typeof payload === 'object' &&
      payload !== null &&
      'message' in payload
    ) {
      const record = payload as Record<string, unknown>;
      if (
        typeof payload.message === 'string' &&
        payload.message.trim() !== ''
      ) {
        message = payload.message.includes('ThrottlerException')
          ? 'Too many requests. Please wait a moment and try again.'
          : payload.message;
      } else if (
        Array.isArray(payload.message) &&
        payload.message.every((item) => typeof item === 'string')
      ) {
        message = payload.message.join(' ');
      }
      if ('code' in payload && typeof payload.code === 'string') {
        code = payload.code;
      }
      details = Object.fromEntries(
        ['feature', 'status', 'requestId'].flatMap((key) =>
          key in record ? [[key, record[key]]] : [],
        ),
      );
    }
  } catch {
    // Keep the stable status-aware fallback for a non-JSON response.
  }
  return new ApiRequestError(message, response.status, code, details);
}

function fallbackForStatus(status: number): string {
  if (status === 401)
    return 'Your session has expired. Sign in again to continue.';
  if (status === 403)
    return 'You do not have permission to perform this action.';
  if (status === 404) return 'The requested item could not be found.';
  if (status === 409)
    return 'This change conflicts with newer data. Refresh and try again.';
  if (status === 429)
    return 'Too many requests were sent. Wait a moment and try again.';
  if (status >= 500)
    return 'The server could not complete this request. Try again in a moment.';
  return 'The request could not be completed.';
}
