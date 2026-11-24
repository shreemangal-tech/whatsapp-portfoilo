/** Derive P2 substates from existing persisted fields, without a new enum. */
export type HumanControlState = 'BOT' | 'HUMAN_PENDING' | 'HUMAN_ACTIVE';
export interface HumanControlSnapshot {
  mode: 'BOT' | 'HUMAN';
  handoffRequestedAt: Date | null;
  takenOverAt: Date | null;
}
export function humanControlState(
  snapshot: HumanControlSnapshot,
): HumanControlState {
  if (snapshot.mode === 'BOT') return 'BOT';
  return snapshot.handoffRequestedAt !== null && snapshot.takenOverAt === null
    ? 'HUMAN_PENDING'
    : 'HUMAN_ACTIVE';
}

export function permitsAutomatedOperation(
  state: HumanControlState,
  operation: 'REPLY' | 'TYPING' | 'READ_RECEIPT' | 'SELF_SERVICE',
  ownerEnabledPendingSelfService: boolean,
): boolean {
  if (state === 'BOT') return true;
  return (
    state === 'HUMAN_PENDING' &&
    operation === 'SELF_SERVICE' &&
    ownerEnabledPendingSelfService
  );
}
