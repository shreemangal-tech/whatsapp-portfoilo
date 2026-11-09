export function getApiOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (configured === undefined || configured.trim() === '')
    return 'http://localhost:3001';

  return configured.replace(/\/$/, '').replace(/\/api\/v1$/, '');
}
