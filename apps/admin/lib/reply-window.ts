const WHATSAPP_REPLY_WINDOW_MS = 24 * 60 * 60 * 1_000;

export function manualReplyWindow(
  lastInboundAt: string | null,
  now = new Date(),
): { allowed: boolean; expiresAt: string | null } {
  if (lastInboundAt === null) return { allowed: false, expiresAt: null };
  const inboundAt = new Date(lastInboundAt).getTime();
  if (!Number.isFinite(inboundAt)) return { allowed: false, expiresAt: null };
  const expiresAt = inboundAt + WHATSAPP_REPLY_WINDOW_MS;
  return {
    allowed: now.getTime() <= expiresAt,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}
