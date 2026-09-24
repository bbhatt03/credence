import AxeBuilder from '@axe-core/playwright';
import { expect, type Browser, type Page } from '@playwright/test';

export const RUN = Date.now().toString(36);

/** Fail the test on any CSP violation or uncaught page error. */
export function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/Content Security Policy|Refused to/i.test(text)) problems.push(text);
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

export async function devSignIn(
  browser: Browser,
  login: string,
  admin = false,
): Promise<{ page: Page; problems: string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = watchConsole(page);
  await page.goto('/login');
  await page.getByLabel('GitHub username').fill(login);
  if (admin) await page.getByLabel('Make this user a registry admin').check();
  await page.getByRole('button', { name: 'Dev sign-in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your organizations' })).toBeVisible();
  return { page, problems };
}

/** WCAG 2.x A/AA automated checks. */
export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const summary = results.violations.map(
    (violation) =>
      `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
  );
  expect(summary).toEqual([]);
}
