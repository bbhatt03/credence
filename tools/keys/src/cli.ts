#!/usr/bin/env node
/**
 * Offline key-management CLI. Run on the founder's machine (ideally offline for root operations).
 *
 *   node tools/keys/src/cli.ts <command> [options]
 *
 * Commands: root:generate, feed:generate, feed:certify, cert:verify, revoke, log:verify, dev:setup
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

import { isCryptoError } from '@agent-registry/crypto';

import {
  certVerify,
  devSetup,
  feedCertify,
  feedGenerate,
  feedVerify,
  logFetch,
  logVerify,
  revokeKeys,
  rootGenerate,
} from './commands.ts';
import { ToolError, type Io } from './io.ts';

const USAGE = `Usage: keys <command> [options]

  root:generate --out <dir>                                  Generate the offline root key (passphrase-encrypted)
  feed:generate --out <dir>                                  Generate a feed signing key pair
  feed:certify  --root <root.private.jwe> --feed-public <file> --out <cert.jws> [--days 90] [--not-before ISO]
  cert:verify   --root-public <file> --cert <cert.jws> [--at ISO]
  revoke        --root <root.private.jwe> --kid <kid> [--kid <kid>...] --out <file>
  log:verify    --records <records.json> --checkpoint <checkpoint.jws> --jwks <jwks.json> --root-public <file>
  log:fetch     --api <base-url> --out <dir>                 Download log records, latest checkpoint and JWKS
  feed:verify   --api <base-url> --root-public <file>        Fetch the live feed and verify it back to the root
  dev:setup     [--dev-vars apps/registry-api/.dev.vars]     Throwaway DEV keys for local development

Passphrase: prompted (hidden) or read from ROOT_KEY_PASSPHRASE.`;

function readSecret(prompt: string): Promise<string> {
  if (!stdin.isTTY) {
    return Promise.reject(new ToolError('no TTY for passphrase prompt; set ROOT_KEY_PASSPHRASE'));
  }
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    // Suppress echo of typed characters.
    const writable = rl as unknown as { _writeToOutput: (text: string) => void };
    writable._writeToOutput = () => undefined;
    stdout.write(prompt);
    rl.question('', (answer) => {
      rl.close();
      stdout.write('\n');
      resolve(answer);
    });
  });
}

const nodeIo: Io = {
  readText: (path) => readFileSync(path, 'utf8'),
  writeNew: (path, content, mode) => {
    writeFileSync(path, content, { mode, flag: 'wx' });
  },
  writeReplace: (path, content, mode) => {
    writeFileSync(path, content, { mode });
  },
  exists: (path) => existsSync(path),
  out: (line) => {
    stdout.write(`${line}\n`);
  },
  now: () => new Date(),
  readSecret,
  env: (name) => process.env[name],
  fetch: (url) => fetch(url, { signal: AbortSignal.timeout(15_000) }),
};

function required(value: string | undefined, flag: string): string {
  if (value === undefined || value === '') {
    throw new ToolError(`missing --${flag}\n\n${USAGE}`);
  }
  return value;
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      out: { type: 'string' },
      root: { type: 'string' },
      'root-public': { type: 'string' },
      'feed-public': { type: 'string' },
      cert: { type: 'string' },
      days: { type: 'string' },
      'not-before': { type: 'string' },
      at: { type: 'string' },
      kid: { type: 'string', multiple: true },
      records: { type: 'string' },
      checkpoint: { type: 'string' },
      jwks: { type: 'string' },
      'dev-vars': { type: 'string' },
      api: { type: 'string' },
    },
    strict: true,
  });
  switch (command) {
    case 'root:generate':
      return rootGenerate(nodeIo, { out: required(values.out, 'out') });
    case 'feed:generate':
      return feedGenerate(nodeIo, { out: required(values.out, 'out') });
    case 'feed:certify':
      return feedCertify(nodeIo, {
        root: required(values.root, 'root'),
        feedPublic: required(values['feed-public'], 'feed-public'),
        out: required(values.out, 'out'),
        ...(values.days === undefined ? {} : { days: Number(values.days) }),
        ...(values['not-before'] === undefined ? {} : { notBefore: values['not-before'] }),
      });
    case 'cert:verify':
      return certVerify(nodeIo, {
        rootPublic: required(values['root-public'], 'root-public'),
        cert: required(values.cert, 'cert'),
        ...(values.at === undefined ? {} : { at: values.at }),
      });
    case 'revoke':
      return revokeKeys(nodeIo, {
        root: required(values.root, 'root'),
        kids: values.kid ?? [],
        out: required(values.out, 'out'),
      });
    case 'log:verify':
      return logVerify(nodeIo, {
        records: required(values.records, 'records'),
        checkpoint: required(values.checkpoint, 'checkpoint'),
        jwks: required(values.jwks, 'jwks'),
        rootPublic: required(values['root-public'], 'root-public'),
      });
    case 'log:fetch':
      return logFetch(nodeIo, {
        api: required(values.api, 'api'),
        out: required(values.out, 'out'),
      });
    case 'feed:verify':
      return feedVerify(nodeIo, {
        api: required(values.api, 'api'),
        rootPublic: required(values['root-public'], 'root-public'),
      });
    case 'dev:setup':
      return devSetup(nodeIo, { devVars: values['dev-vars'] ?? 'apps/registry-api/.dev.vars' });
    case undefined:
    default:
      throw new ToolError(USAGE);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof ToolError || isCryptoError(error)) {
    process.stderr.write(`error: ${error.message}\n`);
  } else {
    process.stderr.write(
      'error: unexpected failure (details suppressed to avoid leaking key material)\n',
    );
  }
  process.exitCode = 1;
});
