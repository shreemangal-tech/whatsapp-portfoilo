export function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('Port must be an integer between 1 and 65535.');
  }

  return port;
}
