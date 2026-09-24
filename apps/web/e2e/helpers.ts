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

/** Sign in through the local-demo buttons (or, with a custom name, the "different name" form). */
export async function devSignIn(
  browser: Browser,
  who: 'builder' | 'reviewer' | { readonly login: string },
): Promise<{ page: Page; problems: string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = watchConsole(page);
  await page.goto('/login');
  if (who === 'builder') {
    await page.getByRole('button', { name: 'Try it as a company that builds an AI agent' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your organizations' })).toBeVisible();
  } else if (who === 'reviewer') {
    await page.getByRole('button', { name: 'Try it as the registry reviewer (admin)' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Company verification queue' }),
    ).toBeVisible();
  } else {
    await page.getByText('Use a different demo name').click();
    await page.getByLabel('Demo username').fill(who.login);
    await page.getByRole('button', { name: 'Sign in with this name' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Your organizations' })).toBeVisible();
  }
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
