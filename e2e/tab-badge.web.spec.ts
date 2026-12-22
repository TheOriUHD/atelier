import { expect, test, type Page } from '@playwright/test';

/** The Chat and Code tabs: the one you aren't in shows the most urgent dot of its list. */
async function send(page: Page, text: string) {
  await page.goto('/');
  // It opens in the tab last used.
  await page.getByRole('radio', { name: /^Chat/ }).click();
  await page.getByRole('button', { name: /^fake-(chat|eyes):8b/ }).click();
  await page.getByRole('menuitemradio', { name: /^fake-eyes:8b/ }).click();
  await page.keyboard.press('Escape');
  const box = page.getByRole('textbox', { name: /message|reply/i }).first();
  await box.fill(text);
  await box.press('Enter');
}
const clip = { x: 0, y: 0, width: 300, height: 420 };

test('a chat that works, finished or asks shows on the Chat tab while you are in Code, until you open it', async ({ page }) => {
  // What other tests left finished and unopened would show instead: open those first.
  await page.goto('/');
  await expect(page.getByRole('radio', { name: /^Chat/ })).toBeVisible();
  await page.getByRole('radio', { name: /^Chat/ }).click();
  await page.waitForTimeout(1000);
  const unseen = page.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: /Finished|Needs your attention/ });
  for (let left = await unseen.count(); left > 0; left--) {
    await unseen.first().click();
    await expect(unseen).toHaveCount(left - 1);
  }
  await send(page, 'reconnect-probe 40');
  await expect(page).toHaveURL(/chat\//);
  const chat = page.url();
  await page.getByRole('radio', { name: 'Code' }).click();
  await expect(page.getByRole('radio', { name: 'Chat, Running' })).toBeVisible();
  await page.screenshot({ path: 'test-results/tab-badge-running.png', clip, animations: 'disabled' });
  await expect(page.getByRole('radio', { name: 'Chat, Finished' })).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: 'test-results/tab-badge-finished.png', clip });
  await page.goto(chat);
  await page.getByRole('radio', { name: 'Code' }).click();
  await expect(page.getByRole('radio', { name: 'Chat', exact: true })).toBeVisible();

  await send(page, `call AskUser ${JSON.stringify({ questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'First', description: 'a' }, { label: 'Second', description: 'b' }] }] })}`);
  await expect(page.getByText('Which one?').last()).toBeVisible();
  await page.getByRole('radio', { name: 'Code' }).click();
  await expect(page.getByRole('radio', { name: 'Chat, Needs your attention' })).toBeVisible({ timeout: 15_000 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/tab-badge-asks.png', clip });
  await page.getByRole('radio', { name: /^Chat/ }).click();
  await expect(page.getByRole('link', { name: /Needs your attention/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/tab-badge-list.png', clip });
});
