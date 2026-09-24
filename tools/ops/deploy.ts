#!/usr/bin/env node
/**
 * Guided production deploy to Cloudflare — no custom domain needed (the site lives at *.pages.dev).
 *
 *   pnpm deploy:cloudflare             first run: set everything up and deploy; later runs: deploy updates
 *   pnpm deploy:cloudflare --dry-run   print every step and command, change nothing
 *
 * Prerequisites (the wizard explains each when it needs it): a Cloudflare account, `pnpm wrangler login`,
 * a GitHub OAuth app, and a Cloudflare Access application for the admin pages. Secrets are generated here
 * or pasted, sent straight to `wrangler secret bulk`, and never written to the repository.
 * Non-secret answers are remembered in ~/agent-registry-keys/<project>/deploy-state.json.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface, type Interface } from 'node:readline';

import { feedCertify, feedGenerate, rootGenerate } from '../keys/src/commands.ts';
import type { Io } from '../keys/src/io.ts';
import {
  alreadyExists,
  applyProductionConfig,
  findD1Id,
  isValidAccessAud,
  isValidAccessTeamDomain,
  isValidGithubClientId,
  isValidProjectName,
  parseD1Id,
  parsePagesHost,
  productionConfigured,
  secretsBundle,
  setPagesProjectName,
} from './deploy-lib.ts';

const DRY_RUN = process.argv.includes('--dry-run');
const REPO = new URL('../../', import.meta.url).pathname;
const API_DIR = join(REPO, 'apps/registry-api');
const WEB_DIR = join(REPO, 'apps/web');
const WRANGLER = join(API_DIR, 'node_modules/.bin/wrangler');
const API_CONFIG = join(API_DIR, 'wrangler.jsonc');
const WEB_CONFIG = join(WEB_DIR, 'wrangler.jsonc');
const D1_NAME = 'registry-prod';
const R2_BUCKET = 'registry-feed-prod';

interface State {
  project?: string;
  host?: string;
  d1Id?: string;
  adminGithubId?: number;
  githubLogin?: string;
  githubClientId?: string;
  accessTeamDomain?: string;
  accessAud?: string;
}

/* ---------------- terminal helpers ---------------- */

const bold = (text: string): string => `\u001b[1m${text}\u001b[0m`;
const dim = (text: string): string => `\u001b[2m${text}\u001b[0m`;
const green = (text: string): string => `\u001b[32m${text}\u001b[0m`;

function say(line = ''): void {
  stdout.write(`${line}\n`);
}

function step(n: number, title: string): void {
  say();
  say(bold(`— Step ${String(n)}: ${title}`));
}

/**
 * One shared reader with a line queue: answers typed (or piped) before a question is asked are kept,
 * not dropped.
 */
let reader: Interface | null = null;
let muted = false;
let inputClosed = false;
const queued: string[] = [];
let waiting: ((line: string | null) => void) | null = null;

function nextLine(): Promise<string | null> {
  if (reader === null) {
    reader = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
    const writable = reader as unknown as { _writeToOutput: (text: string) => void };
    writable._writeToOutput = (text) => {
      if (!muted) stdout.write(text);
    };
    reader.on('line', (line) => {
      if (waiting === null) {
        queued.push(line);
      } else {
        const resolve = waiting;
        waiting = null;
        resolve(line);
      }
    });
    reader.on('close', () => {
      inputClosed = true;
      waiting?.(null);
    });
  }
  const line = queued.shift();
  if (line !== undefined) return Promise.resolve(line);
  if (inputClosed) return Promise.resolve(null);
  return new Promise((resolve) => {
    waiting = resolve;
  });
}

async function ask(question: string, fallback?: string): Promise<string> {
  const suffix = fallback === undefined ? '' : dim(` [${fallback}]`);
  stdout.write(`${question}${suffix}: `);
  const line = await nextLine();
  if (line === null) throw new Error('input ended before all questions were answered');
  if (!stdin.isTTY) stdout.write(`${line}\n`);
  const value = line.trim();
  return value === '' && fallback !== undefined ? fallback : value;
}

async function askValid(
  question: string,
  valid: (value: string) => boolean,
  hint: string,
  fallback?: string,
): Promise<string> {
  for (;;) {
    const value = await ask(question, fallback);
    if (valid(value)) return value;
    say(`  ${hint}`);
  }
}

async function askSecret(label: string): Promise<string> {
  if (!stdin.isTTY) throw new Error('a terminal is needed to type secrets');
  stdout.write(label);
  muted = true;
  try {
    const line = await nextLine();
    if (line === null) throw new Error('input ended');
    return line.trim();
  } finally {
    muted = false;
    stdout.write('\n');
  }
}

/* ---------------- commands ---------------- */

interface Run {
  readonly code: number;
  readonly output: string;
}

/** Run a command. `interactive` hands the terminal to it (for prompts and progress). */
function run(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly interactive?: boolean; readonly fake?: string },
): Promise<Run> {
  say(dim(`  $ ${[command.replace(REPO, ''), ...args].join(' ')}`));
  if (DRY_RUN) return Promise.resolve({ code: 0, output: options.fake ?? '' });
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: options.interactive === true ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code: code ?? 1, output });
    });
  });
}

async function mustRun(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly interactive?: boolean; readonly fake?: string },
): Promise<string> {
  const result = await run(command, args, options);
  if (result.code !== 0) {
    say(result.output);
    throw new Error(`command failed: ${args.slice(0, 3).join(' ')}`);
  }
  return result.output;
}

const wrangler = (
  args: readonly string[],
  options: { cwd?: string; interactive?: boolean; fake?: string } = {},
): Promise<string> => mustRun(WRANGLER, args, { cwd: options.cwd ?? API_DIR, ...options });

/* ---------------- state ---------------- */

function keyDir(project: string): string {
  return join(homedir(), 'agent-registry-keys', project);
}

function loadState(project: string): State {
  const file = join(keyDir(project), 'deploy-state.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as State) : {};
}

function saveState(project: string, state: State): void {
  if (DRY_RUN) return;
  mkdirSync(keyDir(project), { recursive: true, mode: 0o700 });
  writeFileSync(join(keyDir(project), 'deploy-state.json'), `${JSON.stringify(state, null, 2)}\n`);
}

function keyIo(): Io {
  return {
    readText: (path) => readFileSync(path, 'utf8'),
    writeNew: (path, content, mode) => {
      writeFileSync(path, content, { mode, flag: 'wx' });
    },
    writeReplace: (path, content, mode) => {
      writeFileSync(path, content, { mode });
    },
    exists: (path) => existsSync(path),
    out: (line) => {
      say(`  ${line}`);
    },
    now: () => new Date(),
    readSecret: askSecret,
    env: (name) => process.env[name],
    fetch: (url) => fetch(url, { signal: AbortSignal.timeout(15_000) }),
  };
}

function newestFeedKey(dir: string): string | null {
  const files = readdirSync(dir)
    .filter((name) => /^feed-[A-Za-z0-9_-]+\.private\.json$/.test(name))
    .map((name) => ({ name, time: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  return files[0]?.name ?? null;
}

async function githubIdFor(login: string): Promise<number | null> {
  try {
    const response = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'agent-registry-deploy' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { id?: unknown };
    return typeof body.id === 'number' ? body.id : null;
  } catch {
    return null;
  }
}

/* ---------------- the flow ---------------- */

async function preflight(): Promise<void> {
  step(1, 'Check your Cloudflare login');
  const who = await run(WRANGLER, ['whoami'], { cwd: API_DIR, fake: 'You are logged in' });
  if (!/logged in/i.test(who.output) || /not authenticated|not logged in/i.test(who.output)) {
    say(
      '  You are not logged in to Cloudflare yet. Run this, approve in the browser, then re-run:',
    );
    say(bold('    pnpm wrangler login'));
    process.exit(1);
  }
  say(green('  ✓ logged in'));
}

async function pagesProject(state: State): Promise<{ project: string; host: string }> {
  step(2, 'Create the website project (Cloudflare Pages)');
  const project =
    state.project ??
    (await askValid(
      'Project name (becomes <name>.pages.dev)',
      isValidProjectName,
      'Use 2–58 lowercase letters, digits and single dashes.',
      'agent-registry',
    ));
  if (state.host !== undefined && state.project === project) {
    say(green(`  ✓ already set up: https://${state.host}`));
    return { project, host: state.host };
  }
  const created = await run(
    WRANGLER,
    ['pages', 'project', 'create', project, '--production-branch', 'main'],
    { cwd: WEB_DIR, fake: `available at https://${project}.pages.dev/` },
  );
  let host = parsePagesHost(created.output, project);
  if (host === null && alreadyExists(created.output)) {
    const list = await wrangler(['pages', 'project', 'list'], { cwd: WEB_DIR });
    host = parsePagesHost(list, project);
  }
  if (host === null) {
    say(created.output);
    host = await ask(`Could not read the address. Type it (e.g. ${project}.pages.dev)`);
  }
  say(green(`  ✓ your site will live at https://${host}`));
  return { project, host };
}

async function database(state: State): Promise<string> {
  step(3, 'Create the database (D1) and file storage (R2)');
  let id = state.d1Id ?? null;
  if (id === null) {
    const created = await run(WRANGLER, ['d1', 'create', D1_NAME], {
      cwd: API_DIR,
      fake: 'database_id = "00000000-0000-4000-8000-000000000000"',
    });
    id = parseD1Id(created.output);
    if (id === null && alreadyExists(created.output)) {
      id = findD1Id(await wrangler(['d1', 'list', '--json']), D1_NAME);
    }
    if (id === null) {
      say(created.output);
      throw new Error('could not create or find the D1 database');
    }
  }
  const bucket = await run(WRANGLER, ['r2', 'bucket', 'create', R2_BUCKET], { cwd: API_DIR });
  if (bucket.code !== 0 && !alreadyExists(bucket.output)) {
    say(bucket.output);
    say(
      '  R2 must be enabled once in the dashboard (R2 → Enable; needs a card on file, no charge).',
    );
    throw new Error('could not create the R2 bucket');
  }
  say(green(`  ✓ database ${D1_NAME} (${id}) and bucket ${R2_BUCKET}`));
  return id;
}

async function keys(
  project: string,
): Promise<{ rootPublicJwk: string; feedKey: string; cert: string }> {
  step(4, 'Create the signing keys');
  const dir = keyDir(project);
  if (!DRY_RUN) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const io = keyIo();
  const rootPrivate = join(dir, 'root.private.jwe');
  if (existsSync(rootPrivate)) {
    say(green('  ✓ root key already exists — reusing it'));
  } else {
    say('  The ROOT key is the master key behind every signature. Choose a strong passphrase');
    say('  (5+ random words) and store it in your password manager. You need it once a quarter.');
    if (!DRY_RUN) await rootGenerate(io, { out: dir });
  }
  say('  Creating a fresh feed-signing key and certifying it with the root key for 90 days…');
  if (DRY_RUN) {
    return {
      rootPublicJwk: '{"kty":"OKP","crv":"Ed25519","x":"dry-run"}',
      feedKey: '{}',
      cert: 'x.y.z',
    };
  }
  await feedGenerate(io, { out: dir });
  const privateName = newestFeedKey(dir);
  if (privateName === null) throw new Error('feed key was not written');
  const publicPath = join(dir, privateName.replace('.private.json', '.public.json'));
  const certPath = join(dir, privateName.replace('.private.json', '.cert.jws'));
  await feedCertify(io, { root: rootPrivate, feedPublic: publicPath, out: certPath, days: 90 });
  const feedKey = readFileSync(join(dir, privateName), 'utf8').trim();
  // The private feed key goes only into the Worker secret; remove the file after reading it.
  rmSync(join(dir, privateName));
  return {
    rootPublicJwk: JSON.stringify(JSON.parse(readFileSync(join(dir, 'root.public.json'), 'utf8'))),
    feedKey,
    cert: readFileSync(certPath, 'utf8').trim(),
  };
}

async function github(
  state: State,
  host: string,
): Promise<{ id: number; login: string; clientId: string; clientSecret: string }> {
  step(5, 'Connect GitHub sign-in');
  say('  1. Open https://github.com/settings/applications/new');
  say(`  2. Application name: ${bold('Agent Registry')}`);
  say(`     Homepage URL:      ${bold(`https://${host}`)}`);
  say(`     Callback URL:      ${bold(`https://${host}/v1/auth/github/callback`)}`);
  say('  3. Register application → copy the Client ID → Generate a new client secret → copy it.');
  const login = await askValid(
    'Your GitHub username (you become the registry admin)',
    (value) => /^[A-Za-z0-9-]{1,39}$/.test(value),
    'Just the username, e.g. octocat.',
    state.githubLogin,
  );
  let id = state.githubLogin === login ? (state.adminGithubId ?? null) : null;
  id ??= DRY_RUN ? 1 : await githubIdFor(login);
  id ??= Number(
    await askValid(
      'Numeric GitHub id (from https://api.github.com/users/<you>)',
      (v) => /^\d+$/.test(v),
      'Digits only.',
    ),
  );
  say(green(`  ✓ admin: ${login} (GitHub id ${String(id)})`));
  const clientId = await askValid(
    'GitHub OAuth Client ID',
    isValidGithubClientId,
    'Copy the "Client ID" from the OAuth app page.',
    state.githubClientId,
  );
  const clientSecret = DRY_RUN
    ? 'dry-run'
    : await askSecret('GitHub OAuth Client secret (hidden): ');
  if (clientSecret.length < 20 && !DRY_RUN) throw new Error('that client secret looks too short');
  return { id, login, clientId, clientSecret };
}

async function access(state: State, host: string): Promise<{ teamDomain: string; aud: string }> {
  step(6, 'Protect the admin pages (Cloudflare Access)');
  say(
    '  1. Cloudflare dashboard → Zero Trust (pick the Free plan if asked) → Access → Applications',
  );
  say('     → Add an application → Self-hosted.');
  say(
    `  2. Add two public hostnames: ${bold(host)} with path ${bold('admin')}, and ${bold(host)} with path ${bold('v1/admin')}.`,
  );
  say('  3. Policy: Allow → Include → Emails → your email. Save.');
  say('  4. Open the application → copy the "Application Audience (AUD) Tag".');
  say(
    '     Your team domain is under Zero Trust → Settings → Custom pages (<team>.cloudflareaccess.com).',
  );
  const teamDomain = await askValid(
    'Team domain',
    isValidAccessTeamDomain,
    'It looks like yourteam.cloudflareaccess.com',
    state.accessTeamDomain,
  );
  const aud = await askValid(
    'Application Audience (AUD) Tag',
    isValidAccessAud,
    'It is a 64-character hexadecimal string.',
    state.accessAud,
  );
  return { teamDomain, aud };
}

async function deployAll(project: string, host: string, secrets: string | null): Promise<void> {
  step(7, 'Set up the database tables');
  await wrangler(['d1', 'migrations', 'apply', D1_NAME, '--remote', '--env', 'production'], {
    interactive: true,
  });

  step(8, 'Deploy the API (Cloudflare Worker)');
  await wrangler(['deploy', '--env', 'production'], { interactive: true });
  if (secrets !== null) {
    const file = join(tmpdir(), `agent-registry-secrets-${randomBytes(6).toString('hex')}.json`);
    try {
      if (!DRY_RUN) {
        writeFileSync(file, secrets, { mode: 0o600 });
        chmodSync(file, 0o600);
      }
      await wrangler(['secret', 'bulk', file, '--env', 'production'], { interactive: true });
    } finally {
      if (existsSync(file)) rmSync(file);
    }
  }

  step(9, 'Build and deploy the website (Cloudflare Pages)');
  await mustRun('pnpm', ['--filter', '@agent-registry/web', 'build'], {
    cwd: REPO,
    interactive: true,
  });
  await wrangler(
    [
      'pages',
      'deploy',
      'dist',
      '--project-name',
      project,
      '--branch',
      'main',
      '--commit-dirty=true',
    ],
    { cwd: WEB_DIR, interactive: true },
  );

  step(10, 'Check that it is live');
  if (DRY_RUN) return;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await fetch(`https://${host}/v1/health`, {
        signal: AbortSignal.timeout(8000),
      });
      const body = (await response.json()) as { ok?: boolean; environment?: string };
      if (body.ok === true && body.environment === 'production') {
        say(green(`  ✓ https://${host} is live and talking to the API`));
        return;
      }
    } catch {
      // DNS for a new pages.dev project can take a minute.
    }
    await new Promise((resolve) => setTimeout(resolve, 6000));
  }
  say(
    '  The site did not answer yet. New pages.dev addresses can take a few minutes — open it shortly.',
  );
}

async function main(): Promise<void> {
  say(bold('Agent Registry — deploy to Cloudflare'));
  if (DRY_RUN) say(dim('Dry run: printing every step; nothing is created or changed.'));

  await preflight();
  const apiConfig = readFileSync(API_CONFIG, 'utf8');
  const guessProject = /"name":\s*"([^"]+)"/.exec(readFileSync(WEB_CONFIG, 'utf8'))?.[1];
  const firstState = guessProject === undefined ? {} : loadState(guessProject);

  // Already configured: this is an update deploy.
  if (
    productionConfigured(apiConfig) &&
    firstState.host !== undefined &&
    guessProject !== undefined
  ) {
    say(`Updating ${bold(`https://${firstState.host}`)} (already set up).`);
    await deployAll(guessProject, firstState.host, null);
    say();
    say(green(bold('Done. Your changes are live.')));
    return;
  }

  const { project, host } = await pagesProject(firstState);
  const state: State = { ...loadState(project), project, host };
  saveState(project, state);
  state.d1Id = await database(state);
  saveState(project, state);
  const keyMaterial = await keys(project);
  const gh = await github(state, host);
  Object.assign(state, {
    githubLogin: gh.login,
    adminGithubId: gh.id,
    githubClientId: gh.clientId,
  });
  saveState(project, state);
  const cf = await access(state, host);
  Object.assign(state, { accessTeamDomain: cf.teamDomain, accessAud: cf.aud });
  saveState(project, state);

  say();
  say(bold('— Writing the production configuration'));
  const configured = applyProductionConfig(apiConfig, {
    host,
    adminGithubId: gh.id,
    githubClientId: gh.clientId,
    accessTeamDomain: cf.teamDomain,
    accessAud: cf.aud,
    rootPublicJwk: keyMaterial.rootPublicJwk,
    d1DatabaseId: state.d1Id,
  });
  if (!DRY_RUN) {
    writeFileSync(API_CONFIG, configured);
    writeFileSync(WEB_CONFIG, setPagesProjectName(readFileSync(WEB_CONFIG, 'utf8'), project));
  }
  say(
    green(
      '  ✓ apps/registry-api/wrangler.jsonc and apps/web/wrangler.jsonc updated (no secrets in them)',
    ),
  );

  const secrets = secretsBundle({
    sessionSecret: randomBytes(48).toString('base64url'),
    ipHashSecret: randomBytes(48).toString('base64url'),
    githubClientSecret: gh.clientSecret,
    feedSigningKey: keyMaterial.feedKey,
    feedKeyCertification: keyMaterial.cert,
  });
  await deployAll(project, host, secrets);

  say();
  if (DRY_RUN) {
    say(green(bold('Dry run complete — nothing was created or changed.')));
    return;
  }
  say(green(bold(`Done. Agent Registry is live at https://${host}`)));
  say(`  • Sign in with GitHub as ${bold(gh.login)} — you are the registry admin.`);
  say(
    `  • Your root key is in ${bold(keyDir(project))}. Copy it to two USB drives, then delete it`,
  );
  say(
    '    from this computer (docs/MANUAL_STEPS.md §6). Keep the passphrase in your password manager.',
  );
  say('  • The feed key expires in 90 days: re-run this with a fresh certificate before then');
  say('    (docs/runbooks/key-rotation.md). Commit the two wrangler.jsonc files so CI can deploy.');
  say('  • Next time, run the same command to deploy updates.');
}

main()
  .finally(() => {
    reader?.close();
  })
  .catch((error: unknown) => {
    say();
    say(`✘ ${error instanceof Error ? error.message : String(error)}`);
    say(
      '  Nothing secret was written to the repository. Fix the issue above and run the command again —',
    );
    say('  finished steps are remembered and skipped.');
    process.exit(1);
  });
