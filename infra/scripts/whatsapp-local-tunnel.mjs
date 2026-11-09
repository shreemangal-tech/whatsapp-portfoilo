import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';

const localApi = process.env.LOCAL_API_ORIGIN ?? 'http://localhost:3001';
const checkOnly = process.argv.includes('--check');

const cloudflared = findCloudflared();
await assertApiReady();

if (checkOnly) {
  console.log(`API ready: ${localApi}`);
  console.log(`cloudflared ready: ${cloudflared}`);
  process.exit(0);
}

console.log('Starting a development-only WhatsApp webhook tunnel.');
console.log('Keep this terminal open. Closing it stops inbound WhatsApp.');

const child = spawn(
  cloudflared,
  ['tunnel', '--url', localApi, '--no-autoupdate'],
  {
    stdio: ['inherit', 'pipe', 'pipe'],
    windowsHide: false,
  },
);

let callbackPrinted = false;
for (const stream of [child.stdout, child.stderr]) {
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    process.stderr.write(chunk);
    if (callbackPrinted) return;
    const match = chunk.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match === null) return;
    callbackPrinted = true;
    console.log('\nMeta Callback URL:');
    console.log(`${match[0]}/webhooks/whatsapp`);
    console.log('\nA new Quick Tunnel URL must be saved in Meta every time.');
  });
}

child.once('error', (error) => {
  console.error(`Could not start cloudflared: ${error.message}`);
  process.exitCode = 1;
});

child.once('exit', (code) => {
  if (code !== 0 && code !== null) {
    console.error(`cloudflared stopped with exit code ${String(code)}.`);
    process.exitCode = code;
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    child.kill();
  });
}

function findCloudflared() {
  const configured = process.env.CLOUDFLARED_PATH;
  const candidates = [
    configured,
    process.platform === 'win32'
      ? path.join(
          process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
          'cloudflared',
          'cloudflared.exe',
        )
      : undefined,
    process.platform === 'win32'
      ? path.join(
          process.env.ProgramFiles ?? 'C:\\Program Files',
          'cloudflared',
          'cloudflared.exe',
        )
      : undefined,
  ].filter((candidate) => candidate !== undefined && candidate !== '');

  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next explicit location.
    }
  }

  const command = process.platform === 'win32' ? 'where.exe' : 'which';
  const discovered = spawnSync(command, ['cloudflared'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const first = discovered.stdout?.split(/\r?\n/u).find(Boolean);
  if (discovered.status === 0 && first !== undefined) return first.trim();

  throw new Error(
    'cloudflared was not found. Install it or set CLOUDFLARED_PATH.',
  );
}

async function assertApiReady() {
  let response;
  try {
    response = await fetch(`${localApi}/health/ready`, {
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new Error(
      `The API is not reachable at ${localApi}. Start pnpm dev first.`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `The API readiness check returned HTTP ${String(response.status)}.`,
    );
  }
}
