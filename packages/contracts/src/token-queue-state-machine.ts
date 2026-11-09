import type { TokenQueueEntry } from './token-queue.js';
const transitions: Readonly<
  Record<TokenQueueEntry['status'], readonly TokenQueueEntry['status'][]>
> = {
  WAITING: ['CURRENT', 'CANCELLED'],
  CURRENT: ['COMPLETED', 'NO_SHOW', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};
export function canTransitionTokenQueueEntry(
  current: TokenQueueEntry['status'],
  target: TokenQueueEntry['status'],
): boolean {
  return transitions[current].includes(target);
}
