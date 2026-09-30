#!/usr/bin/env node
/**
 * `pnpm prod:local`: the production build served locally exactly as Cloudflare serves it — the Pages
 * runtime (headers, routes, Function) at http://localhost:8788 with a service binding to the API Worker.
 *
 * Supervised: wrangler's local service-binding registry can drop an entry (e.g. after the computer
 * sleeps), which crashes `wrangler dev`. Either process that exits unexpectedly is restarted; Ctrl+C stops
 * both.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

const REPO = new URL('../../', import.meta.url).pathname;
const WRANGLER = join(REPO, 'apps/registry-api/node_modules/.bin/wrangler');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

interface Service {
  readonly name: string;
  readonly cwd: string;
  readonly args: readonly string[];
  child?: ChildProcess;
  restarts: number[];
}

const services: Service[] = [
  {
    name: 'api',
    cwd: join(REPO, 'apps/registry-api'),
    args: ['dev', '--port', '8787', '--var', 'APP_ORIGIN:http://localhost:8788'],
    restarts: [],
  },
  {
    name: 'web',
    cwd: join(REPO, 'apps/web'),
    args: [
      'pages',
      'dev',
      'dist',
      '--port',
      '8788',
      '--ip',
      'localhost',
      '--service',
      'API=registry-api',
      '--compatibility-date',
      '2026-09-01',
    ],
    restarts: [],
  },
];

let stopping = false;

function start(service: Service): void {
  const child = spawn(WRANGLER, service.args, {
    cwd: service.cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  service.child = child;
  const prefix = `[${service.name}] `;
  const forward = (chunk: Buffer, to: NodeJS.WriteStream): void => {
    for (const line of chunk.toString().split('\n'))
      if (line.trim() !== '') to.write(`${prefix}${line}\n`);
  };
  child.stdout.on('data', (chunk: Buffer) => {
    forward(chunk, process.stdout);
  });
  child.stderr.on('data', (chunk: Buffer) => {
    forward(chunk, process.stderr);
  });
  child.on('exit', (code) => {
    if (stopping) return;
    const now = Date.now();
    service.restarts = service.restarts.filter((time) => now - time < 60_000);
    if (service.restarts.length >= 5) {
      process.stderr.write(`${prefix}keeps failing (5 restarts in a minute); stopping.\n`);
      shutdown(1);
      return;
    }
    service.restarts.push(now);
    // Wait for its ports to be released before starting again.
    process.stderr.write(`${prefix}exited (code ${String(code)}); restarting in 3 s…\n`);
    setTimeout(() => {
      if (!stopping) start(service);
    }, 3000);
  });
}

function shutdown(code: number): void {
  stopping = true;
  for (const service of services) service.child?.kill('SIGINT');
  setTimeout(() => process.exit(code), 1500);
}

process.on('SIGINT', () => {
  shutdown(0);
});
process.on('SIGTERM', () => {
  shutdown(0);
});

const build = spawnSync('pnpm', ['--filter', '@agent-registry/web', 'build'], {
  cwd: REPO,
  env,
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(build.status ?? 1);
for (const service of services) start(service);
process.stdout.write(
  '\nAgent Registry (production build) → http://localhost:8788   (Ctrl+C to stop)\n\n',
);
