/** Shared 24-hour boundary used by both persistence backends. */
export function customerServiceWindowClosed(
  lastInboundAt: Date | null,
  now: Date,
): boolean {
  return (
    lastInboundAt === null ||
    now.getTime() - lastInboundAt.getTime() > 24 * 60 * 60 * 1000
  );
}
