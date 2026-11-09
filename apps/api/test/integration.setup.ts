// Durable notification tests need the same encryption boundary as production.
// Individual suites may replace this deterministic test-only key before app boot.
process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 91).toString('base64url');
process.env.TOKEN_ENCRYPTION_KEY_VERSION ??= '1';
process.env.APPOINTMENT_NOTIFICATION_RECONCILER_DISABLED ??= 'true';
