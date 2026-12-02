import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  ApiRequestError,
  apiRequest,
  apiRequestNullable,
  errorMessage,
  setApiAccessToken,
} from './api-client';

const okSchema = z.object({ ok: z.literal(true) });

function authPayload(accessToken: string) {
  return {
    accessToken,
    expiresInSeconds: 900,
    user: {
      email: 'owner@example.com',
      id: '11111111-1111-4111-8111-111111111111',
      loginId: null,
      mustChangePassword: false,
      name: 'Owner',
      platformRole: null,
    },
  };
}

function requestUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

afterEach(() => {
  setApiAccessToken(undefined);
  vi.unstubAllGlobals();
});

describe('api client session refresh', () => {
  it('refreshes an expired access token once and retries the request', async () => {
    setApiAccessToken('expired-token');
    const calls: { authorization: string | null; url: string }[] = [];
    const fetchMock = vi.fn(
      (
        input: string | URL | Request,
        init?: RequestInit,
      ): Promise<Response> => {
        const url = requestUrl(input);
        const headers = new Headers(init?.headers);
        calls.push({ authorization: headers.get('Authorization'), url });

        if (url.endsWith('/auth/refresh')) {
          return Promise.resolve(Response.json(authPayload('fresh-token')));
        }
        if (headers.get('Authorization') === 'Bearer expired-token') {
          return Promise.resolve(
            Response.json({ message: 'Expired' }, { status: 401 }),
          );
        }
        return Promise.resolve(Response.json({ ok: true }));
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/clinics/current', okSchema)).resolves.toEqual({
      ok: true,
    });

    expect(calls).toHaveLength(3);
    expect(calls[0]?.authorization).toBe('Bearer expired-token');
    expect(calls[1]?.url).toContain('/auth/refresh');
    expect(calls[2]?.authorization).toBe('Bearer fresh-token');
  });

  it('does not replay a stale request under a newly signed-in account', async () => {
    setApiAccessToken('old-session');
    let finish: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const pending = apiRequest('/services', okSchema);
    setApiAccessToken('new-session');
    finish(Response.json({ message: 'Expired' }, { status: 401 }));
    await expect(pending).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shares one refresh when concurrent requests expire together', async () => {
    setApiAccessToken('expired-token');
    let refreshCount = 0;
    const fetchMock = vi.fn(
      async (
        input: string | URL | Request,
        init?: RequestInit,
      ): Promise<Response> => {
        const url = requestUrl(input);
        const headers = new Headers(init?.headers);
        if (url.endsWith('/auth/refresh')) {
          refreshCount += 1;
          await Promise.resolve();
          return Response.json(authPayload('fresh-token'));
        }
        if (headers.get('Authorization') === 'Bearer expired-token') {
          return Response.json({ message: 'Expired' }, { status: 401 });
        }
        return Response.json({ ok: true });
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      Promise.all([
        apiRequest('/doctors', okSchema),
        apiRequest('/services', okSchema),
      ]),
    ).resolves.toEqual([{ ok: true }, { ok: true }]);

    expect(refreshCount).toBe(1);
  });
});

describe('nullable API responses', () => {
  it('returns null for an empty successful response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 200 }))),
    );

    await expect(
      apiRequestNullable('/appointments/id/notification', okSchema),
    ).resolves.toBeNull();
  });

  it('validates a populated successful response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ ok: true }))),
    );

    await expect(
      apiRequestNullable('/appointments/id/notification', okSchema),
    ).resolves.toEqual({ ok: true });
  });
});

describe('structured API errors', () => {
  it('preserves entitlement details and presents an exact plan message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          Response.json(
            {
              code: 'PLAN_FEATURE_NOT_AVAILABLE',
              feature: 'advanced_reports',
              message: 'This feature is not included in the clinic plan.',
              requestId: 'request-123',
            },
            { status: 403 },
          ),
        ),
      ),
    );

    const error = await apiRequest('/reports/advanced', okSchema).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      code: 'PLAN_FEATURE_NOT_AVAILABLE',
      details: {
        feature: 'advanced_reports',
        requestId: 'request-123',
      },
      status: 403,
    });
    expect(errorMessage(error)).toBe(
      'Your clinic plan does not include advanced reports.',
    );
  });

  it('explains an unassigned clinic instead of showing a generic permission error', () => {
    expect(
      errorMessage(
        new ApiRequestError(
          'Inactive subscription',
          403,
          'CLINIC_SUBSCRIPTION_INACTIVE',
          { status: 'UNASSIGNED' },
        ),
      ),
    ).toBe('This clinic needs a subscription before paid modules can be used.');
  });

  it('formats 429 and ThrottlerException gracefully for users', () => {
    expect(
      errorMessage(
        new ApiRequestError('ThrottlerException: Too Many Requests', 429),
      ),
    ).toBe('Too many requests. Please wait a moment and try again.');
  });
});
