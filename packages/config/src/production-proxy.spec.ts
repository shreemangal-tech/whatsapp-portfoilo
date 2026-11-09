import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const configPath = fileURLToPath(
  new URL(
    '../../../infra/deployment/nginx/templates/default.conf.template',
    import.meta.url,
  ),
);

describe('production reverse proxy', () => {
  const config = readFileSync(configPath, 'utf8');

  it('redirects HTTP and forwards a trusted HTTPS scheme', () => {
    expect(config).toContain('return 308 https://$host$request_uri;');
    expect(config).toContain('proxy_set_header X-Forwarded-Proto https;');
    expect(config).toContain('Strict-Transport-Security');
  });

  it('never logs a portal path token', () => {
    expect(config).toContain('location = /a');
    expect(config).toContain('location ^~ /a/');
    expect(config).toContain('"$request_method /a $server_protocol"');
    expect(config).toContain('return 404;');
  });
});
