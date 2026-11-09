import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext(
  requestId: string,
  callback: () => void,
): void {
  storage.run({ requestId }, callback);
}

export function currentRequestId(): string {
  return storage.getStore()?.requestId ?? randomUUID();
}
