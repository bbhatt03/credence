/**
 * M5 acceptance, following the local demo exactly as a non-technical user would:
 * login, register agent, admin approve, revoke — through the real UI against the real registry.
 */
import { expect, test } from '@playwright/test';

import { devSignIn, expectAccessible, RUN, watchConsole } from './helpers.ts';

const DOMAIN = 'acme-inc.example';

test.describe.configure({ mode: 'serial' });

test('a company registers its agent with minimal typing', async ({ browser }) => {
  const { page, problems } = await devSignIn(browser, 'builder');

  await page.getByLabel('Company name').fill('Acme Inc');
  await expect(page.getByLabel('Company website domain')).toHaveValue(DOMAIN);
  await page.getByRole('button', { name: 'Create organization' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acme Inc' })).toBeVisible();
  await expect(page.getByText('Unverified')).toBeVisible();

  // Step 1: one click proves the (pretend) domain.
  await page.getByRole('button', { name: 'Verify my domain' }).click();
  await expect(page.getByText('Domain verified.')).toBeVisible();
  await expect(page.getByText('L0 · Domain').first()).toBeVisible();
  await expectAccessible(page);

  // Step 2: name the agent and register it.
  await page.getByRole('link', { name: 'register your AI agent →' }).click();
  await page.getByLabel('Agent name').fill('Acme Assistant');
  await page.getByRole('button', { name: 'Register agent' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acme Assistant' })).toBeVisible();
  await expect(page.getByText(`https://ai.${DOMAIN}/oauth/client.json`)).toBeVisible();
  await expect(page.getByText('active')).toBeVisible();
  await expectAccessible(page);

  // It is public in the directory.
  await page.getByRole('banner').getByRole('link', { name: 'Directory' }).click();
  await page.getByLabel('Search').fill('Acme');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('link', { name: 'Acme Assistant' })).toBeVisible();
  await expectAccessible(page);

  // Step 3: the company form is pre-filled; one click submits it.
  await page.getByRole('banner').getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('link', { name: 'Acme Inc' }).click();
  await page.getByRole('link', { name: 'Agents' }).click();
  await page.getByRole('link', { name: 'get your company verified (L1) →' }).click();
  await expect(page.getByLabel('Legal name')).toHaveValue('Acme Inc');
  await expect(page.getByLabel('Country (ISO code)')).toHaveValue('US');
  await expect(page.getByLabel('Abuse contact email')).toHaveValue(`abuse@${DOMAIN}`);
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Submitted. A registry reviewer will check it.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the reviewer approves the company (L1)', async ({ browser }) => {
  const { page, problems } = await devSignIn(browser, 'reviewer');

  const card = page.getByRole('article').filter({ hasText: 'Acme Inc' });
  await expect(card.getByText(DOMAIN, { exact: true })).toBeVisible();
  await expectAccessible(page);
  await card.getByRole('button', { name: 'Approve (L1)' }).click();
  await expect(page.getByText('Approved — organization is now L1.')).toBeVisible();

  await page.getByRole('banner').getByRole('link', { name: 'Directory' }).click();
  await page.getByLabel('Search').fill('Acme');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(
    page.getByRole('row').filter({ hasText: 'Acme Assistant' }).getByText('L1 · Company'),
  ).toBeVisible();

  await page.getByRole('banner').getByRole('link', { name: 'Admin' }).click();
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('cell', { name: 'company.approve' }).first()).toBeVisible();
  await expectAccessible(page);
  expect(problems).toEqual([]);
});

test('the company revokes its agent and the directory shows it', async ({ browser }) => {
  const { page, problems } = await devSignIn(browser, 'builder');

  await page.getByRole('link', { name: 'Acme Inc' }).click();
  await page.getByRole('link', { name: 'Agents' }).click();
  await page.getByRole('link', { name: 'Acme Assistant' }).click();
  await page.getByRole('button', { name: 'Revoke…' }).click();
  await page.getByLabel('Reason').selectOption('key_compromise');
  await page.getByRole('button', { name: 'Yes, revoke permanently' }).click();
  await expect(page.getByText('Agent revoked.')).toBeVisible();
  await expect(page.getByText('revoked', { exact: true })).toBeVisible();

  await page.getByRole('banner').getByRole('link', { name: 'Directory' }).click();
  await page.getByLabel('Status').selectOption('revoked');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(
    page.getByRole('row').filter({ hasText: 'Acme Assistant' }).getByText('revoked'),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test('the manual domain proof (what real users do) still works', async ({ browser }) => {
  const { page, problems } = await devSignIn(browser, { login: `manual-${RUN}` });

  await page.getByLabel('Company name').fill(`Manual ${RUN}`);
  await page.getByRole('button', { name: 'Create organization' }).click();
  await page.getByRole('button', { name: 'Get challenge' }).click();
  await expect(page.getByText('TXT record value')).toBeVisible();
  await page.getByRole('button', { name: 'Simulate publishing (dev)' }).click();
  await expect(page.getByText('Simulated publication stored')).toBeVisible();
  await page.getByRole('button', { name: 'Check now' }).last().click();
  await expect(page.getByText('Domain verified.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the transparency log verifies in the browser', async ({ page, request }) => {
  const problems = watchConsole(page);
  const scheduled = await request.get('http://127.0.0.1:8787/__scheduled?cron=17+3+*+*+*');
  expect(scheduled.ok()).toBe(true);

  await page.goto('/log');
  await expect(page.getByRole('cell', { name: 'revocation' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Verify in this browser' }).click();
  await expect(page.getByText(/^Verified: \d+ entries chain to checkpoint/)).toBeVisible();
  await expectAccessible(page);
  expect(problems).toEqual([]);
});

test('public pages are accessible and served with a strict CSP', async ({ page }) => {
  const problems = watchConsole(page);
  for (const path of ['/', '/directory', '/about', '/login', '/report']) {
    const response = await page.goto(path);
    expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
  }
  expect(problems).toEqual([]);
});

test('public pages stay accessible in dark mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const path of ['/', '/directory', '/about', '/login', '/report', '/log']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
  }
});

test('protected pages redirect to sign in, and admin pages are refused to builders', async ({
  browser,
  page,
}) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?return_to=%2Fdashboard/);

  const builder = await devSignIn(browser, { login: `nobody-${RUN}` });
  await builder.page.goto('/admin');
  await expect(builder.page.getByRole('heading', { level: 1, name: 'Not allowed' })).toBeVisible();
});
