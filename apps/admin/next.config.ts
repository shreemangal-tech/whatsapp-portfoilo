import type { NextConfig } from 'next';

import {
  contentSecurityPolicy,
  patientPortalContentSecurityPolicy,
} from './lib/security-headers';

const nextConfig: NextConfig = {
  distDir: process.env.ADMIN_NEXT_DIST_DIR ?? '.next',
  ...(process.env.ADMIN_NEXT_DIST_DIR === '.next-playwright' && {
    devIndicators: false,
  }),
  async headers() {
    return [
      {
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy({
              apiBaseUrl:
                process.env.NEXT_PUBLIC_API_BASE_URL ??
                'http://localhost:3001/api/v1',
              isDevelopment: process.env.NODE_ENV === 'development',
            }),
          },
          ...(process.env.NODE_ENV === 'production'
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]
            : []),
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
        source: '/:path*',
      },
      {
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'Pragma', value: 'no-cache' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
          {
            key: 'Content-Security-Policy',
            value: patientPortalContentSecurityPolicy({
              apiBaseUrl:
                process.env.NEXT_PUBLIC_API_BASE_URL ??
                'http://localhost:3001/api/v1',
            }),
          },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
        source: '/a/:path*',
      },
    ];
  },
  output: 'standalone',
  reactStrictMode: true,
  transpilePackages: ['@clinic/contracts', '@clinic/ui'],
};

export default nextConfig;
