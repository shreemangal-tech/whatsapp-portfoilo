import { Router, type Request } from 'express';
import { z } from 'zod';
import { PORTAL_SESSION_COOKIE_NAME } from '@clinic/security';
import { portalTokenSchema } from '@clinic/contracts';
import type { AuthRateLimiter } from '../identity/auth-rate-limiter.js';
import { BackendError } from '../errors.js';
import { portalError } from './portal-records.js';
import type { FirebasePortalReadService } from './portal-read.service.js';
import type { FirebasePortalSecurityService } from './portal-security.service.js';
import type { FirebasePortalVerificationService } from './portal-verification.service.js';
import type { FirebasePortalActionService } from './portal-actions.service.js';

export interface PortalRoutes {
  read: FirebasePortalReadService;
  security: FirebasePortalSecurityService;
  verification?: FirebasePortalVerificationService | undefined;
  cancellation?: FirebasePortalActionService | undefined;
  rescheduling?: FirebasePortalActionService | undefined;
}
export function portalSessionCookie(header: string | undefined) {
  const matches =
    header?.split(';').flatMap((part) => {
      const index = part.indexOf('=');
      return index >= 0 &&
        part.slice(0, index).trim() === PORTAL_SESSION_COOKIE_NAME
        ? [part.slice(index + 1).trim()]
        : [];
    }) ?? [];
  if (matches.length !== 1) return undefined;
  const parsed = portalTokenSchema.safeParse(matches[0]);
  return parsed.success ? parsed.data : undefined;
}
const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict' as const,
  path: '/',
};
export function portalRouter(
  configured: PortalRoutes | undefined,
  limiter: AuthRateLimiter,
) {
  const router = Router(),
    empty = z.strictObject({}),
    base = '/api/v1/patient-portal';
  const service = () => {
    if (!configured)
      throw new BackendError(
        503,
        'PORTAL_NOT_CONFIGURED',
        'The appointment portal is not configured.',
      );
    return configured;
  };
  const check = (request: Request) => {
    if (!empty.safeParse(request.query).success)
      throw portalError('PORTAL_INPUT_INVALID', 400);
    const result = service();
    if (request.headers.origin !== undefined)
      result.security.assertOrigin(request.headers.origin);
    return result;
  };
  router.post(base + '/exchange', async (request, response) => {
    const portal = check(request);
    portal.security.assertOrigin(request.headers.origin);
    if (!request.is('application/json'))
      throw portalError('PORTAL_SECURITY_REQUIRED', 403);
    await limiter.consume(
      'portal.exchange',
      request.socket.remoteAddress ?? 'unknown',
      10,
    );
    const result = await portal.read.exchange(request.body as unknown);
    response.cookie(PORTAL_SESSION_COOKIE_NAME, result.sessionToken, {
      ...cookieOptions,
      expires: new Date(result.cookieExpiresAt),
    });
    response.json(result.appointment);
  });
  router.get(base + '/appointment', async (request, response) => {
    const portal = check(request);
    await limiter.consume(
      'portal.appointment',
      request.socket.remoteAddress ?? 'unknown',
      120,
    );
    response.json(
      await portal.read.read(portalSessionCookie(request.headers.cookie)),
    );
  });
  router.get(base + '/csrf', async (request, response) => {
    const portal = check(request);
    await limiter.consume(
      'portal.csrf',
      request.socket.remoteAddress ?? 'unknown',
      30,
    );
    response.json(
      await portal.security.csrf(
        portalSessionCookie(request.headers.cookie),
        request.headers.origin,
      ),
    );
  });
  router.post(base + '/logout', async (request, response) => {
    const portal = check(request);
    if (!empty.safeParse(request.body as unknown).success)
      throw portalError('PORTAL_INPUT_INVALID', 400);
    await limiter.consume(
      'portal.logout',
      request.socket.remoteAddress ?? 'unknown',
      20,
    );
    await portal.security.logout({
      sessionToken: portalSessionCookie(request.headers.cookie),
      origin: request.headers.origin,
      contentType: request.headers['content-type'],
      csrfToken: request.headers['x-portal-csrf'],
    });
    response
      .clearCookie(PORTAL_SESSION_COOKIE_NAME, cookieOptions)
      .sendStatus(204);
  });
  for (const action of ['request', 'verify'] as const)
    router.post(base + '/verification/' + action, async (request, response) => {
      const portal = check(request);
      await limiter.consume(
        'portal.verification.' + action,
        request.socket.remoteAddress ?? 'unknown',
        action === 'request' ? 3 : 10,
      );
      if (!portal.verification)
        throw portalError('PORTAL_VERIFICATION_UNAVAILABLE', 503);
      const input = {
        sessionToken: portalSessionCookie(request.headers.cookie),
        origin: request.headers.origin,
        contentType: request.headers['content-type'],
        csrfToken: request.headers['x-portal-csrf'],
      };
      response
        .status(action === 'request' ? 201 : 200)
        .json(
          await portal.verification[action](request.body as unknown, input),
        );
    });
  router.get(
    [base + '/reschedule/options', base + '/reschedule-options'],
    async (request, response) => {
      const portal = service();
      if (request.headers.origin !== undefined)
        portal.security.assertOrigin(request.headers.origin);
      await limiter.consume(
        'portal.reschedule.options',
        request.socket.remoteAddress ?? 'unknown',
        60,
      );
      if (!portal.rescheduling)
        throw portalError('PORTAL_ACTION_UNAVAILABLE', 503);
      response.json(
        await portal.rescheduling.options(
          portalSessionCookie(request.headers.cookie),
          request.query,
        ),
      );
    },
  );
  for (const kind of ['cancel', 'reschedule'] as const)
    for (const action of ['prepare', 'commit'] as const)
      router.post(
        base + '/actions/' + kind + '/' + action,
        async (request, response) => {
          const portal = check(request);
          await limiter.consume(
            'portal.' + kind + '.' + action,
            request.socket.remoteAddress ?? 'unknown',
            20,
          );
          const actions =
            kind === 'cancel' ? portal.cancellation : portal.rescheduling;
          if (!actions) throw portalError('PORTAL_ACTION_UNAVAILABLE', 503);
          const input = {
            sessionToken: portalSessionCookie(request.headers.cookie),
            origin: request.headers.origin,
            contentType: request.headers['content-type'],
            csrfToken: request.headers['x-portal-csrf'],
            idempotencyKey: request.headers['idempotency-key'],
          };
          response
            .status(action === 'prepare' ? 201 : 200)
            .json(await actions[action](request.body as unknown, input));
        },
      );
  return router;
}
