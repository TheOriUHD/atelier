import { rm } from 'node:fs/promises';
import { basename } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir, tempRepo } from './fixtures.ts';

// `/goal`: the turn that ends is checked, goes back to work while the goal isn't reached, and the goal clears itself.
test('desktop Code: /goal keeps the session working until the check says it is reached', async () => {
  test.setTimeout(120_000);
  const configDir = await tempConfigDir();
  const repo = await tempRepo();
  const app = await launchDesktop(configDir);
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
    }, repo);
    const page = await app.firstWindow();
    await setUpLocal(page);
    await page.getByRole('radio', { name: 'Code' }).click();
    await page.getByRole('button', { name: 'No folder', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open folder…' }).click();
    await page.getByRole('button', { name: 'Trust workspace' }).click();
    await expect(page.getByRole('button', { name: basename(repo) })).toBeVisible();
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('hello');
    await composer.press('Enter');
    await expect(page.getByText('You said: hello')).toBeVisible();

    await composer.fill('/goal the build is green');
    await composer.press('Enter');
    // The goal is sent as the message; the scripted check wants two answers, so the model is sent back once.
    // The first answer folds away under "Carried on after a check"; the second is to the note that sent it back, which
    // the scripted model echoes as nothing.
    await expect(page.getByRole('button', { name: 'Carried on after a check' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[id^="code-transcript"]').getByText(/^You said:/)).toHaveCount(2, { timeout: 30_000 });
    // Reached: the bar is gone again and the session is idle.
    await expect(page.getByRole('status').filter({ hasText: 'Working until:' })).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  } finally {
    await app.close();
    await rm(configDir, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});
