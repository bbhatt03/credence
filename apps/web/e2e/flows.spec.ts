/**
 * M5 acceptance: login, register agent, admin approve, revoke — through the real UI against the real
 * registry (dev login + simulated network for *.example domains).
 */
import { expect, test } from '@playwright/test';

import { devSignIn, expectAccessible, RUN, watchConsole } from './helpers.ts';

const DOMAIN = `acme-${RUN}.example`;
const OWNER = `owner-${RUN}`;
const ADMIN = `admin-${RUN}`;

test.describe.configure({ mode: 'serial' });

test('builder registers an agent end to end', async ({ browser }) => {
  const { page, problems } = await devSignIn(browser, OWNER);

  await page.getByLabel('Display name').fill('Acme Inc');
  await page.getByLabel('Primary domain').fill(DOMAIN);
  await page.getByRole('button', { name: 'Create organization' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acme Inc' })).toBeVisible();
  await expect(page.getByText('Unverified')).toBeVisible();

  // Prove domain control (DNS TXT via the dev simulated network).
  await page.getByRole('link', { name: 'Domains' }).click();
  await page.getByRole('button', { name: 'Get challenge' }).click();
  await expect(page.getByText('TXT record value')).toBeVisible();
  await page.getByRole('button', { name: 'Simulate publishing (dev)' }).click();
  await expect(page.getByText('Simulated publication stored')).toBeVisible();
  await page.getByRole('button', { name: 'Check now' }).last().click();
  await expect(page.getByText('Domain verified.')).toBeVisible();
  await expect(page.getByText('L0 · Domain').first()).toBeVisible();
  await expectAccessible(page);

  // Register the agent (dev-hosted CIMD document).
  await page.getByRole('link', { name: 'Agents' }).click();
  await page.getByLabel('Name').fill('Acme Assistant');
  await page.getByRole('button', { name: 'Host a sample document (dev)' }).click();
  await expect(page.getByText('A sample metadata document is now served')).toBeVisible();
  await page.getByRole('button', { name: 'Register agent' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acme Assistant' })).toBeVisible();
  await expect(page.getByText(`https://ai.${DOMAIN}/oauth/client.json`)).toBeVisible();
  await expect(page.getByText('active')).toBeVisible();
  await expectAccessible(page);

  // It is public in the directory.
  await page.getByRole('link', { name: 'Directory' }).click();
  await page.getByLabel('Search').fill(DOMAIN);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('link', { name: 'Acme Assistant' })).toBeVisible();
  await expectAccessible(page);

  // Ask for company verification.
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('link', { name: 'Acme Inc' }).click();
  await page.getByRole('link', { name: 'Company verification' }).click();
  await page.getByLabel('Legal name').fill('Acme Incorporated');
  await page.getByLabel('Country (ISO code)').fill('us');
  await page.getByLabel('Abuse contact email').fill(`abuse@${DOMAIN}`);
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Submitted. A registry reviewer will check it.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('admin approves the company (L1)', async ({ browser }) => {
  const { page, problems } = await devSignIn(browser, ADMIN, true);

  await page.getByRole('link', { name: 'Admin' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Company verification queue' }),
  ).toBeVisible();
  const card = page.getByRole('article').filter({ hasText: 'Acme Incorporated' });
  await expect(card.getByText(DOMAIN, { exact: true })).toBeVisible();
  await expectAccessible(page);
  await card.getByLabel('Review notes').fill('Checked the business register.');
  await card.getByRole('button', { name: 'Approve (L1)' }).click();
  await expect(page.getByText('Approved — organization is now L1.')).toBeVisible();

  await page.getByRole('link', { name: 'Directory' }).click();
  await page.getByLabel('Search').fill(DOMAIN);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(
    page.getByRole('row').filter({ hasText: 'Acme Assistant' }).getByText('L1 · Company'),
  ).toBeVisible();

  await page.getByRole('link', { name: 'Admin' }).click();
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('cell', { name: 'company.approve' }).first()).toBeVisible();
  await expectAccessible(page);
  expect(problems).toEqual([]);
});

test('builder revokes the agent and the directory shows it', async ({ browser }) => {
  const { page, problems } = await devSignIn(browser, OWNER);

  await page.getByRole('link', { name: 'Acme Inc' }).click();
  await page.getByRole('link', { name: 'Agents' }).click();
  await page.getByRole('link', { name: 'Acme Assistant' }).click();
  await page.getByRole('button', { name: 'Revoke…' }).click();
  await page.getByLabel('Reason').selectOption('key_compromise');
  await page.getByRole('button', { name: 'Yes, revoke permanently' }).click();
  await expect(page.getByText('Agent revoked.')).toBeVisible();
  await expect(page.getByText('revoked', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Directory' }).click();
  await page.getByLabel('Status').selectOption('revoked');
  await page.getByLabel('Search').fill(DOMAIN);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(
    page.getByRole('row').filter({ hasText: 'Acme Assistant' }).getByText('revoked'),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test('the transparency log verifies in the browser', async ({ page, request }) => {
  const problems = watchConsole(page);
  // Sign the daily checkpoint now (wrangler dev --test-scheduled).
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
  for (const path of ['/', '/directory', '/spec', '/login', '/report']) {
    const response = await page.goto(path);
    expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
  }
  expect(problems).toEqual([]);
});

test('protected pages redirect to sign in, and admin pages are refused to builders', async ({
  browser,
  page,
}) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?return_to=%2Fdashboard/);

  const builder = await devSignIn(browser, `nobody-${RUN}`);
  await builder.page.goto('/admin');
  await expect(builder.page.getByRole('heading', { level: 1, name: 'Not allowed' })).toBeVisible();
});
