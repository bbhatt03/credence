import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const cli = fileURLToPath(new URL('./cli.ts', import.meta.url));

function run(
  args: string[],
  env: Record<string, string> = {},
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('keys CLI', () => {
  it('prints usage and exits 1 for an unknown or missing command', () => {
    for (const args of [[], ['nope']]) {
      const result = run(args);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Usage: keys <command>/);
    }
  });

  it('reports missing required flags', () => {
    const result = run(['feed:generate']);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/missing --out/);
  });

  it('refuses to prompt without a TTY', () => {
    const dir = mkdtempSync(join(tmpdir(), 'keys-cli-'));
    try {
      const result = run(['root:generate', '--out', dir]);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/set ROOT_KEY_PASSPHRASE/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs dev:setup end to end', () => {
    const dir = mkdtempSync(join(tmpdir(), 'keys-cli-'));
    try {
      const devVars = join(dir, '.dev.vars');
      const result = run(['dev:setup', '--dev-vars', devVars]);
      expect(result.status).toBe(0);
      expect(readFileSync(devVars, 'utf8')).toMatch(/^FEED_SIGNING_KEY=/m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('suppresses unexpected error details', () => {
    const result = run([
      'cert:verify',
      '--root-public',
      '/definitely/missing.json',
      '--cert',
      '/x',
    ]);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/cannot read JSON/);
  });
});
