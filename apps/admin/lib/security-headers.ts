export function contentSecurityPolicy({
  apiBaseUrl,
  isDevelopment,
}: {
  apiBaseUrl: string;
  isDevelopment: boolean;
}): string {
  const scriptSources = [
    "'self'",
    "'unsafe-inline'",
    'https://connect.facebook.net',
  ];
  if (isDevelopment) scriptSources.push("'unsafe-eval'");

  return [
    "default-src 'self'",
    "base-uri 'self'",
    `connect-src 'self' ${new URL(apiBaseUrl).origin} https://graph.facebook.com https://www.facebook.com https://connect.facebook.net https://business.facebook.com https://web.facebook.com`,
    "font-src 'self' data:",
    "form-action 'self'",
    'frame-src https://business.facebook.com https://www.facebook.com https://web.facebook.com',
    "frame-ancestors 'none'",
    "img-src 'self' data: blob:",
    "object-src 'none'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
  ].join('; ');
}

export function patientPortalContentSecurityPolicy({
  apiBaseUrl,
}: {
  apiBaseUrl: string;
}): string {
  return [
    "default-src 'self'",
    "base-uri 'none'",
    `connect-src 'self' ${new URL(apiBaseUrl).origin}`,
    "font-src 'self' data:",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data:",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
  ].join('; ');
}
