import { setTimeout as delay } from 'node:timers/promises';
import type { Response } from 'express';
import type { FirebaseActor } from '../identity/access.service.js';
import { BackendError } from '../errors.js';
import type { FirebaseInboxService } from './inbox.service.js';

/** Transport-local connection state only; the database supplies cross-instance updates. */
export class FirebaseInboxLiveService {
  constructor(
    private readonly inbox: FirebaseInboxService,
    private readonly timing = {
      pollMs: 2000,
      heartbeatMs: 15000,
      lifetimeMs: 100000,
    },
  ) {}
  async stream(
    actor: FirebaseActor,
    clinicId: string,
    authorization: string | undefined,
    response: Response,
  ) {
    let revision = await this.inbox.liveSnapshot(actor, clinicId);
    if (response.destroyed) return;
    response.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    const controller = new AbortController();
    const close = () => {
      controller.abort();
    };
    response.once('close', close);
    const started = Date.now();
    let heartbeat = started;
    const write = (event: string, data: unknown) => {
      if (response.destroyed || response.writableEnded) return false;
      return response.write(
        `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
      );
    };
    const update = () =>
      write('conversation', {
        type: 'CONVERSATION_UPDATED',
        occurredAt: new Date().toISOString(),
      });
    try {
      if (
        !write('connected', {
          type: 'CONNECTED',
          occurredAt: new Date().toISOString(),
        }) ||
        !update()
      )
        return;
      while (
        !controller.signal.aborted &&
        Date.now() - started < this.timing.lifetimeMs
      ) {
        await delay(
          Math.min(
            this.timing.pollMs,
            this.timing.lifetimeMs - (Date.now() - started),
          ),
          undefined,
          { signal: controller.signal },
        );
        if (Date.now() - started >= this.timing.lifetimeMs) break;
        const now = Date.now(),
          due = now - heartbeat >= this.timing.heartbeatMs;
        if (due) actor = await this.inbox.access.authenticate(authorization);
        const next = await this.inbox.liveSnapshot(actor, clinicId);
        if (next !== revision) {
          if (!update()) break;
          revision = next;
        }
        if (due) {
          if (!write('heartbeat', { occurredAt: new Date().toISOString() }))
            break;
          heartbeat = now;
        }
      }
    } catch (error: unknown) {
      if (!controller.signal.aborted)
        write('error', {
          code:
            error instanceof BackendError
              ? error.code
              : 'INBOX_LIVE_UNAVAILABLE',
        });
    } finally {
      response.off('close', close);
      controller.abort();
      response.end();
    }
  }
}
