/**
 * Human-style QA pass over the whole site, against the production topology (Pages runtime → Pages
 * Function → service binding → Worker). Every page, link, button, form, help popover and admin action
 * is exercised, and the resulting trust decisions are checked with the real open-source verifier
 * reading the live signed feed.
 */
import { readFileSync } from 'node:fs';

import { createVerifier } from '@agent-registry/verifier';
import { expect, test, type Browser, type Page } from '@playwright/test';

import { devSignIn, expectAccessible, RUN, watchConsole } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

const ORG = `QA Corp ${RUN}`;
const DOMAIN = `qa-corp-${RUN}.example`;
const AGENT = `QA Agent ${RUN}`;
const AGENT_RENAMED = `QA Agent Prime ${RUN}`;
const OWNER = `qa-owner-${RUN}`;
const TEAMMATE = `qa-mate-${RUN}`;
const REJECT_ORG = `QA Reject ${RUN}`;

/** The dev root key the local registry certifies its feed keys with (see `pnpm setup:local`). */
function devRootKey(): { kty: 'OKP'; crv: 'Ed25519'; x: string } {
  const vars = readFileSync(new URL('../../registry-api/.dev.vars', import.meta.url), 'utf8');
  const match = /^ROOT_PUBLIC_JWK='(.+)'$/m.exec(vars);
  if (match?.[1] === undefined) throw new Error('ROOT_PUBLIC_JWK missing from .dev.vars');
  return JSON.parse(match[1]) as { kty: 'OKP'; crv: 'Ed25519'; x: string };
}

/** A fresh verifier each time, so no cached feed hides a change. Polls until the feed catches up. */
async function verifierSays(
  clientIdUrl: string,
  expected: { verified: boolean; reason: string; level?: string },
): Promise<void> {
  await expect
    .poll(
      async () => {
        const verifier = createVerifier({
          feedUrl: 'http://127.0.0.1:8787/feed/v1/agents.jws',
          rootPublicJwk: devRootKey(),
        });
        const result = await verifier.check({ clientIdUrl });
        return {
          verified: result.verified,
          reason: result.reason,
          ...(expected.level === undefined ? {} : { level: result.level }),
        };
      },
      { timeout: 15_000, intervals: [250, 500, 1000] },
    )
    .toEqual(expected);
}

/** Open every "?" help popover on the page, check it shows text, and close it with Escape. */
async function checkEveryInfoTip(page: Page, atLeast: number, exactly = false): Promise<void> {
  const buttons = page.getByRole('button', { name: 'More information' });
  // Pages load on demand: wait until the expected help buttons have rendered.
  await expect(buttons.nth(atLeast - 1)).toBeVisible();
  const count = await buttons.count();
  if (exactly) expect(count).toBe(atLeast);
  for (let index = 0; index < count; index += 1) {
    const button = buttons.nth(index);
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    const panelId = await button.getAttribute('aria-controls');
    const panel = page.locator(`[id="${panelId ?? ''}"]`);
    await expect(panel).toBeVisible();
    expect((await panel.innerText()).trim().length).toBeGreaterThan(20);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  }
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function signIn(browser: Browser, login: string) {
  return devSignIn(browser, { login });
}

test('production headers are served on pages, API, feed and keys', async ({ request }) => {
  // A brand-new registry publishes its first feed on the scheduled job (or the first change).
  expect((await request.get('http://127.0.0.1:8787/__scheduled?cron=*/5+*+*+*+*')).ok()).toBe(true);
  for (const path of ['/', '/about', '/docs', '/directory', '/log']) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    const headers = response.headers();
    expect(headers['content-security-policy']).toContain("script-src 'self'");
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['strict-transport-security']).toContain('max-age=');
    expect(headers['x-content-type-options']).toBe('nosniff');
  }
  const health = await request.get('/v1/health');
  expect(await health.json()).toMatchObject({ ok: true });
  expect((await request.get('/v1/openapi.json')).headers()['content-type']).toContain('json');
  await expect
    .poll(async () => (await request.get('/feed/v1/agents.jws')).status(), { timeout: 15_000 })
    .toBe(200);
  const feed = await request.get('/feed/v1/agents.jws');
  expect((await feed.text()).split('.')).toHaveLength(3);
  const jwks = (await (await request.get('/.well-known/jwks.json')).json()) as { keys: unknown[] };
  expect(jwks.keys.length).toBeGreaterThan(0);
});

test('home: header links, journey anchor, and the animated journey completes', async ({
  browser,
}) => {
  const context = await browser.newContext({ reducedMotion: 'no-preference' });
  const page = await context.newPage();
  const problems = watchConsole(page);
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: /Know exactly who is behind every AI agent/ }),
  ).toBeVisible();

  // Scroll through the pinned journey like a reader would.
  await page.getByRole('link', { name: 'Follow an agent’s journey' }).click();
  const journey = page.locator('#journey');
  await expect(journey).toBeInViewport();
  await expect(journey).toHaveClass(/journey--animated/);
  for (let step = 0; step < 40; step += 1) {
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(60);
  }
  await expect(page.locator('.journey__granted')).toBeVisible();
  await expect(page.locator('.journey__granted')).toHaveCSS('opacity', '1', { timeout: 5000 });
  for (const stamp of await page.locator('.journey__slot .stamp').all()) {
    await expect(stamp).toHaveCSS('opacity', '1');
  }
  await expect(page.getByText('Arrival: the gate knows Atlas.')).toBeVisible();

  // Every call to action and header link goes somewhere real.
  await page.goto('/');
  for (const [name, heading] of [
    ['Directory', 'Directory'],
    ['How it works', 'Agent Registry in five minutes.'],
    ['Docs', 'How every part works.'],
    ['Transparency log', 'Transparency log'],
    ['Sign in', 'Sign in'],
  ] as const) {
    await page.getByRole('banner').getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  await page.getByRole('link', { name: 'Agent Registry — home' }).click();
  await page
    .getByRole('link', { name: /Register your agent/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/login\?return_to=%2Fdashboard/);
  expect(problems).toEqual([]);
  await context.close();
});

test('a builder completes every step with every control', async ({ browser }) => {
  // The teammate signs in once so they can be added as a member later.
  const mate = await signIn(browser, TEAMMATE);
  await mate.page.context().close();

  const { page, problems } = await signIn(browser, OWNER);
  await checkEveryInfoTip(page, 2);

  // Create the organization; the domain is filled in for the demo.
  await page.getByLabel('Company name').fill(ORG);
  await expect(page.getByLabel('Company website domain')).toHaveValue(DOMAIN);
  await page.getByRole('button', { name: 'Create organization' }).click();
  await expect(page.getByRole('heading', { level: 1, name: ORG })).toBeVisible();

  // Overview checklist points to the first step.
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
  await page
    .getByRole('button', { name: 'Verify domain' })
    .or(page.getByRole('link', { name: 'Verify domain' }))
    .click();

  // Domains: one-click demo proof.
  await page.getByRole('button', { name: 'Verify my domain' }).click();
  await expect(page.getByText('Domain verified.')).toBeVisible();
  await checkEveryInfoTip(page, 2);

  // Domains: the manual well-known-file method on a second domain.
  await page.getByLabel('Domain', { exact: true }).fill(`files-${DOMAIN}`);
  await page.getByLabel('Method').selectOption('well_known');
  await page.getByRole('button', { name: 'Get challenge' }).click();
  await expect(page.getByText('File URL')).toBeVisible();
  await expect(
    page.getByText(`https://files-${DOMAIN}/.well-known/agent-registry-challenge.txt`),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Simulate publishing (dev)' }).click();
  await expect(page.getByText('Simulated publication stored')).toBeVisible();
  await page.getByRole('button', { name: 'Check now' }).last().click();
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: `files-${DOMAIN}` })
      .getByRole('cell', { name: 'verified' }),
  ).toBeVisible();
  await expectAccessible(page);

  // Agents: register one, with a description.
  await page.getByRole('link', { name: 'Agents' }).click();
  await checkEveryInfoTip(page, 3);
  await page.getByLabel('Agent name').fill(AGENT);
  await page.getByLabel('Description (optional)').fill('Handles QA requests.');
  await page.getByRole('button', { name: 'Register agent' }).click();
  await expect(page.getByRole('heading', { level: 1, name: AGENT })).toBeVisible();
  await verifierSays(`https://ai.${DOMAIN}/oauth/client.json`, {
    verified: true,
    reason: 'ok',
    level: 'L0',
  });

  // Agent page: re-check, rename.
  await page.getByRole('button', { name: 'Re-check metadata now' }).click();
  await expect(page.getByText('Metadata document re-checked.')).toBeVisible();
  await checkEveryInfoTip(page, 1);
  await page.getByLabel('Name', { exact: true }).fill(AGENT_RENAMED);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: AGENT_RENAMED })).toBeVisible();
  // Revoke dialog opens and can be cancelled.
  await page.getByRole('button', { name: 'Revoke…' }).click();
  await expect(page.getByRole('button', { name: 'Yes, revoke permanently' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Yes, revoke permanently' })).toBeHidden();
  await expectAccessible(page);

  // Company verification (prefilled) with every optional field.
  await page.getByRole('link', { name: '← Organization' }).click();
  await page.getByRole('link', { name: 'Company verification' }).click();
  await checkEveryInfoTip(page, 4);
  await expect(page.getByLabel('Legal name')).toHaveValue(ORG);
  await page.getByLabel('Registration number (optional)').fill('QA-12345');
  await page.getByLabel('Evidence URL (optional)').fill(`https://${DOMAIN}/about`);
  await page.getByLabel('Notes for the reviewer (optional)').fill('Automated QA submission.');
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Submitted. A registry reviewer will check it.')).toBeVisible();

  // Members: add the teammate, then remove them.
  await page.getByRole('link', { name: 'Members' }).click();
  await checkEveryInfoTip(page, 2);
  await page.getByLabel('GitHub username').fill(TEAMMATE);
  await page.getByLabel('Role').selectOption('member');
  await page.getByRole('button', { name: 'Save member' }).click();
  await expect(page.getByText('Member saved.')).toBeVisible();
  await expect(page.getByText(TEAMMATE)).toBeVisible();
  await page.getByRole('button', { name: `Remove ${TEAMMATE}` }).click();
  await expect(page.getByText('Member removed.')).toBeVisible();
  await expect(page.getByRole('button', { name: `Remove ${TEAMMATE}` })).toBeHidden();
  await expectAccessible(page);

  // Dashboard lists the organization.
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('link', { name: ORG })).toBeVisible();

  // A second organization whose company request will be rejected.
  await page.getByLabel('Company name').fill(REJECT_ORG);
  await page.getByRole('button', { name: 'Create organization' }).click();
  await page.getByRole('button', { name: 'Verify my domain' }).click();
  await expect(page.getByText('Domain verified.')).toBeVisible();
  await page.getByRole('link', { name: 'Company verification' }).click();
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Submitted. A registry reviewer will check it.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the public directory: search, filters, agent page and report link', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/directory');
  await checkEveryInfoTip(page, 3, true);
  await page.getByLabel('Search').fill(AGENT_RENAMED);
  await page.getByLabel('Level').selectOption('L0');
  await page.getByLabel('Status').selectOption('active');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/q=/);
  await page.getByRole('link', { name: AGENT_RENAMED }).click();
  await expect(page.getByRole('heading', { level: 1, name: AGENT_RENAMED })).toBeVisible();
  await expect(page.getByText('Handles QA requests.')).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Report abuse by this agent' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Report abuse' })).toBeVisible();
  await expect(page.getByLabel('Agent', { exact: true })).not.toHaveValue('');
  await page.getByRole('banner').getByRole('link', { name: 'Directory' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Directory' })).toBeVisible();
  await page.getByLabel('Search').fill('no-such-agent-anywhere');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('No agents match.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('anyone can report abuse; the reviewer triages and closes it', async ({ browser, page }) => {
  const problems = watchConsole(page);
  await page.goto('/report');
  await checkEveryInfoTip(page, 3);
  await page.getByLabel('Agent', { exact: true }).fill(`https://ai.${DOMAIN}/oauth/client.json`);
  await page.getByLabel('Category').selectOption('spam');
  await page
    .getByLabel('What happened?')
    .fill(`QA report ${RUN}: the agent sent 500 requests a second.`);
  await page.getByLabel('Your contact (optional)').fill('qa@reporter.example');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText('Thank you — the report was received')).toBeVisible();
  expect(problems).toEqual([]);

  const reviewer = await devSignIn(browser, 'reviewer');
  await reviewer.page.getByRole('link', { name: 'Abuse reports' }).click();
  const report = reviewer.page.getByRole('article').filter({ hasText: `QA report ${RUN}` });
  await expect(report).toBeVisible();
  await report.getByRole('button', { name: 'Mark triaged' }).click();
  await reviewer.page.getByLabel('Show').selectOption('triaged');
  const triaged = reviewer.page.getByRole('article').filter({ hasText: `QA report ${RUN}` });
  await expect(triaged).toBeVisible();
  await triaged.getByRole('button', { name: 'Close' }).click();
  await reviewer.page.getByLabel('Show').selectOption('closed');
  await expect(
    reviewer.page.getByRole('article').filter({ hasText: `QA report ${RUN}` }),
  ).toBeVisible();
  await expectAccessible(reviewer.page);
  expect(reviewer.problems).toEqual([]);
});

test('the reviewer approves, rejects, suspends, reinstates — and verifiers follow', async ({
  browser,
}) => {
  const { page, problems } = await devSignIn(browser, 'reviewer');
  const clientId = `https://ai.${DOMAIN}/oauth/client.json`;

  // Approve QA Corp → L1.
  const approveCard = page.getByRole('article').filter({ hasText: `for ${ORG}` });
  await expect(approveCard).toBeVisible();
  await checkEveryInfoTip(page, 1);
  await approveCard.getByLabel('Review notes').fill('Registry entry matches.');
  await approveCard.getByRole('button', { name: 'Approve (L1)' }).click();
  await expect(page.getByText('Approved — organization is now L1.')).toBeVisible();
  await verifierSays(clientId, { verified: true, reason: 'ok', level: 'L1' });

  // Reject needs notes; with notes it goes through.
  const rejectCard = page.getByRole('article').filter({ hasText: `for ${REJECT_ORG}` });
  await rejectCard.getByRole('button', { name: 'Reject' }).click();
  await expect(rejectCard.getByRole('alert')).toBeVisible();
  await rejectCard.getByLabel('Review notes').fill('Evidence does not show the legal entity.');
  await rejectCard.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByText('Rejected.')).toBeVisible();

  // Organizations: search, open, suspend and reinstate.
  await page.getByRole('link', { name: 'Organizations' }).click();
  await checkEveryInfoTip(page, 1, true);
  await page.getByLabel('Search').fill(`QA Corp ${RUN}`);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: ORG }).click();
  await expect(page.getByRole('heading', { level: 1, name: ORG })).toBeVisible();
  const orgControls = page.locator('.controls').first();
  await orgControls.getByLabel('Reason').selectOption('policy_violation');
  await orgControls.getByRole('button', { name: 'Suspend' }).click();
  await expect(page.getByText('Now suspended.')).toBeVisible();
  await verifierSays(clientId, { verified: false, reason: 'suspended' });
  await page.locator('.controls').first().getByRole('button', { name: 'Reinstate' }).click();
  await expect(page.getByText('Now active.')).toBeVisible();
  await verifierSays(clientId, { verified: true, reason: 'ok', level: 'L1' });
  await expectAccessible(page);

  // Audit log records the decisions.
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('cell', { name: 'company.approve' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: 'company.reject' }).first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('the builder revokes; the directory, verifier and log all agree', async ({ browser }) => {
  const { page, problems } = await signIn(browser, OWNER);
  const clientId = `https://ai.${DOMAIN}/oauth/client.json`;
  await page.getByRole('link', { name: ORG }).click();
  await expect(page.getByText('L1 · Company').first()).toBeVisible();
  await page.getByRole('link', { name: 'Agents' }).click();
  await page.getByRole('link', { name: AGENT_RENAMED }).click();
  await page.getByRole('button', { name: 'Revoke…' }).click();
  await page.getByLabel('Reason').selectOption('builder_request');
  await page.getByRole('button', { name: 'Yes, revoke permanently' }).click();
  await expect(page.getByText('Agent revoked.')).toBeVisible();
  await verifierSays(clientId, { verified: false, reason: 'revoked' });
  await verifierSays(`https://ai.never-registered-${RUN}.example/client.json`, {
    verified: false,
    reason: 'not_found',
  });

  await page.request.get('http://127.0.0.1:8787/__scheduled?cron=17+3+*+*+*');
  await page.getByRole('link', { name: 'Transparency log' }).first().click();
  await page.getByRole('button', { name: 'Verify in this browser' }).click();
  await expect(page.getByText(/^Verified: \d+ entries chain to checkpoint/)).toBeVisible();

  // Signing out returns to a signed-out header.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('login page: every option works', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/login');
  await page.getByText('Use a different demo name').click();
  await checkEveryInfoTip(page, 2, true);
  await page.getByLabel('Demo username').fill(`qa-admin-${RUN}`);
  await page.getByLabel('Make this user a registry reviewer (admin)').check();
  await page.getByRole('button', { name: 'Sign in with this name' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Admin' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  // GitHub sign-in is not configured locally: the link must fail gracefully, not crash.
  await page.goto('/login');
  const github = await page.request.get('/v1/auth/github/start');
  expect(github.status()).toBe(503);
  expect(problems).toEqual([]);
});

test('every link on every public page resolves', async ({ page, request }) => {
  const seen = new Set<string>();
  const pages = ['/', '/directory', '/about', '/docs', '/log', '/report', '/login'];
  for (const path of pages) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const hrefs = await page.$$eval('a[href]', (links) =>
      links.map((link) => link.getAttribute('href') ?? ''),
    );
    for (const href of hrefs) {
      if (href.startsWith('#')) {
        expect(await page.locator(`[id="${href.slice(1)}"]`).count(), `${path} ${href}`).toBe(1);
        continue;
      }
      if (/^https?:\/\//.test(href)) continue; // external (none expected)
      const url = href.split('#')[0] ?? href;
      if (seen.has(url)) continue;
      seen.add(url);
      if (/^\/(v1|feed|log\/v1|\.well-known)\//.test(url)) {
        const response = await request.get(url, { maxRedirects: 0 });
        // GitHub sign-in redirects to GitHub when configured; locally it is not (503 by design).
        const allowed = url.startsWith('/v1/auth/github/start') ? [302, 503] : [200];
        expect(allowed, `${url} → ${String(response.status())}`).toContain(response.status());
        continue;
      }
      const target = await page.context().newPage();
      await target.goto(url);
      await expect(target.getByRole('heading', { level: 1 }), url).toBeVisible();
      await expect(target.getByText('This page took a wrong turn.'), url).toBeHidden();
      const hash = href.split('#')[1];
      if (hash !== undefined) {
        expect(await target.locator(`[id="${hash}"]`).count(), href).toBe(1);
      }
      await target.close();
    }
  }
  expect(seen.size).toBeGreaterThan(12);
});

test('unknown pages get a helpful 404 with working exits', async ({ page }) => {
  await page.goto(`/definitely-not-a-page-${RUN}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'This page took a wrong turn.' }),
  ).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Browse the directory' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Directory' })).toBeVisible();
});

test('keyboard users can skip to content', async ({ page }) => {
  await page.goto('/about');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});

test('phones: pages fit the screen and the journey still plays', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'no-preference',
  });
  const page = await context.newPage();
  const problems = watchConsole(page);
  for (const path of ['/', '/about', '/docs', '/directory', '/log', '/report', '/login']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await noHorizontalScroll(page);
  }
  await page.goto('/');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: 'How it works' })).toBeVisible();
  await page.locator('#journey').scrollIntoViewIfNeeded();
  await expect(page.locator('#journey')).toHaveClass(/journey--animated/);

  // Signed-in screens fit too: dashboard, every organization tab, an agent, and the admin console.
  await page.goto('/login');
  await page.getByRole('button', { name: 'Try it as a company that builds an AI agent' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your organizations' })).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole('link', { name: 'Acme Inc' }).click();
  for (const tab of ['Overview', 'Domains', 'Agents', 'Company verification', 'Members']) {
    await page.getByRole('link', { name: tab, exact: true }).click();
    await expect(page.getByRole('link', { name: tab, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await noHorizontalScroll(page);
  }
  await page.getByRole('link', { name: 'Agents', exact: true }).click();
  await page.getByRole('link', { name: 'Acme Assistant' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acme Assistant' })).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.goto('/login');
  await page.getByRole('button', { name: 'Try it as the registry reviewer (admin)' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Company verification queue' }),
  ).toBeVisible();
  for (const section of ['Organizations', 'Abuse reports', 'Audit log']) {
    await page.getByRole('link', { name: section, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await noHorizontalScroll(page);
  }
  expect(problems).toEqual([]);
  await context.close();
});

test('docs and guide are accessible in light and dark mode', async ({ page }) => {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const path of ['/docs', '/about', '/not-found-page']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectAccessible(page);
    }
  }
});
