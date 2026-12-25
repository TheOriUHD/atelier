import { expect, test } from '@playwright/test';

/** Links to well-known sites: a word of a sentence stays text, a source is a chip named after the page, both with a card. */
test('a link inside a sentence stays text, a source names its page, and both show what they lead to', async ({ page }) => {
  await page.goto('/');
  const box = page.getByRole('textbox', { name: /message|reply/i }).first();
  await box.fill('sitelinks');
  await box.press('Enter');
  const reply = page.locator('.atelier-prose').last();
  await expect(reply.getByRole('button', { name: 'Source: Reverse engineering' })).toBeVisible();
  await expect(reply.locator('p').first()).toHaveText('A list of known names is publicly available on GitHub. OpenIV');
  await expect(reply.locator('p').first().getByRole('link', { name: 'GitHub' })).toBeVisible();
  await expect(reply.locator('p').nth(1)).toContainText('a hook library. minhook');
  const card = page.locator('[data-link-card="github"]');
  // Without the internet the card still says which repository it is.
  for (const [target, name] of [[reply.getByRole('link', { name: 'GitHub' }), 'RAGE-StringsDatabase'], [reply.getByRole('button', { name: 'Source: minhook' }), 'minhook']] as const) {
    await target.hover();
    await expect(card).toContainText(name);
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: `test-results/link-card-${name}.png` });
    await page.mouse.move(5, 5);
    await expect(card).toHaveCount(0);
  }
  for (const site of ['YouTube', 'Reverse engineering']) {
    await reply.getByRole('button', { name: `Source: ${site}` }).hover();
    await expect(page.locator('[data-link-card]')).toBeVisible();
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: `test-results/link-card-${site.split(' ')[0]}.png` });
    await page.mouse.move(5, 5);
    await expect(page.locator('[data-link-card]')).toHaveCount(0);
  }
});
