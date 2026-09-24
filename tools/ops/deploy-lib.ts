/**
 * Pure helpers for the guided deploy (deploy.ts): configuration rewriting and parsing of wrangler output.
 * Kept free of I/O so they are unit-tested (deploy-lib.test.ts).
 */

export interface ProductionValues {
  /** Public host of the site, e.g. `agent-registry.pages.dev` (no scheme). */
  readonly host: string;
  readonly adminGithubId: number;
  readonly githubClientId: string;
  /** `<team>.cloudflareaccess.com` */
  readonly accessTeamDomain: string;
  readonly accessAud: string;
  /** The root public JWK as a JSON string. */
  readonly rootPublicJwk: string;
  readonly d1DatabaseId: string;
}

const PROJECT_NAME = /^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$/;

export function isValidProjectName(name: string): boolean {
  return PROJECT_NAME.test(name) && !name.includes('--');
}

export function isValidHost(host: string): boolean {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host);
}

export function isValidAccessTeamDomain(value: string): boolean {
  return /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(value);
}

export function isValidAccessAud(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

export function isValidGithubClientId(value: string): boolean {
  // OAuth app ids look like "Ov23li…" (or 20 hex characters for older apps); GitHub App ids "Iv…".
  return /^[A-Za-z0-9._-]{16,64}$/.test(value);
}

/** Escape a value for use inside a JSON string literal in wrangler.jsonc. */
function jsonString(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

/**
 * Fill the `env.production` block of apps/registry-api/wrangler.jsonc. Only the production block is
 * touched (staging keeps its placeholders); comments and formatting are preserved. Throws if a
 * placeholder is missing, so a half-edited file is never written.
 */
export function applyProductionConfig(jsonc: string, values: ProductionValues): string {
  const start = jsonc.indexOf('"production": {');
  if (start === -1) throw new Error('env.production block not found in wrangler.jsonc');
  const head = jsonc.slice(0, start);
  let block = jsonc.slice(start);
  const replacements: readonly [string, string][] = [
    ['https://REPLACE_ME_DOMAIN', `https://${values.host}`],
    ['REPLACE_ME_GITHUB_ID', String(values.adminGithubId)],
    ['REPLACE_ME_PRODUCTION_GITHUB_CLIENT_ID', values.githubClientId],
    ['REPLACE_ME_TEAM.cloudflareaccess.com', values.accessTeamDomain],
    ['REPLACE_ME_PRODUCTION_ACCESS_AUD', values.accessAud],
    ['REPLACE_ME_ROOT_PUBLIC_JWK', jsonString(values.rootPublicJwk)],
    ['REPLACE_ME_PRODUCTION_D1_ID', values.d1DatabaseId],
  ];
  for (const [placeholder, value] of replacements) {
    if (!block.includes(placeholder)) {
      throw new Error(
        `placeholder ${placeholder} not found in env.production (already configured?)`,
      );
    }
    block = block.replace(placeholder, value);
  }
  return head + block;
}

/** True when env.production has no placeholders left. */
export function productionConfigured(jsonc: string): boolean {
  const start = jsonc.indexOf('"production": {');
  return start !== -1 && !jsonc.slice(start).includes('REPLACE_ME');
}

/** Point apps/web/wrangler.jsonc at the chosen Pages project. */
export function setPagesProjectName(jsonc: string, name: string): string {
  const pattern = /("name":\s*")([^"]+)(")/;
  if (!pattern.test(jsonc)) throw new Error('"name" not found in apps/web/wrangler.jsonc');
  return jsonc.replace(pattern, `$1${name}$3`);
}

/** `wrangler d1 create` prints the new id in TOML or JSON form depending on the version. */
export function parseD1Id(output: string): string | null {
  const match = /database_id["']?\s*[:=]\s*["']([0-9a-f-]{36})["']/i.exec(output);
  return match?.[1] ?? null;
}

/** Find a database id in `wrangler d1 list --json` output. */
export function findD1Id(listJson: string, name: string): string | null {
  try {
    const rows = JSON.parse(listJson) as { name?: string; uuid?: string }[];
    return rows.find((row) => row.name === name)?.uuid ?? null;
  } catch {
    return null;
  }
}

/** The `*.pages.dev` host printed by `wrangler pages project create` or listed by `project list`. */
export function parsePagesHost(output: string, project: string): string | null {
  const escaped = project.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(${escaped}(?:-[a-z0-9]+)?\\.pages\\.dev)`, 'i').exec(output);
  return match?.[1]?.toLowerCase() ?? null;
}

export function alreadyExists(output: string): boolean {
  return /already exists|already been taken|already in use|code:\s*10014|code:\s*8000002/i.test(
    output,
  );
}

/** The worker secrets as the JSON object `wrangler secret bulk` reads. */
export function secretsBundle(values: {
  readonly sessionSecret: string;
  readonly ipHashSecret: string;
  readonly githubClientSecret: string;
  readonly feedSigningKey: string;
  readonly feedKeyCertification: string;
}): string {
  return JSON.stringify({
    SESSION_SECRET: values.sessionSecret,
    IP_HASH_SECRET: values.ipHashSecret,
    GITHUB_CLIENT_SECRET: values.githubClientSecret,
    FEED_SIGNING_KEY: values.feedSigningKey,
    FEED_KEY_CERTIFICATION: values.feedKeyCertification,
  });
}
