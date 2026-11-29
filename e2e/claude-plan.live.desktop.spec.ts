import { existsSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir, tempRepo } from './fixtures.ts';

/**
 * Claude Plan for real: the app runs the real Claude Code with a real sign-in, and a Claude model works in a Code
 * session with Atelier's own tools and permission cards. Needs a signed-in Claude Code on this computer:
 *   ATELIER_LIVE_CLAUDE_CODE=1 ATELIER_CLAUDE_CODE_BIN=$(which claude) ATELIER_CLAUDE_CODE_CONFIG_DIR=default \
 *     npx playwright test --project=desktop claude-plan.live
 * It sends a few short requests to the cheapest model.
 */
test('desktop: a Claude plan model reads and writes files through Atelier’s tools', async () => {
  test.skip(process.env.ATELIER_LIVE_CLAUDE_CODE !== '1', 'needs a real Claude Code sign-in');
  test.setTimeout(240_000);
  const configDir = await tempConfigDir();
  const repo = await tempRepo({ 'README.md': '# Demo\n\nThe magic word is PLUM.\n' });
  const app = await launchDesktop(configDir, { ATELIER_CLAUDE_CODE_BIN: process.env.ATELIER_CLAUDE_CODE_BIN ?? '', ATELIER_CLAUDE_CODE_CONFIG_DIR: process.env.ATELIER_CLAUDE_CODE_CONFIG_DIR ?? '', ATELIER_FINISH_CHECK: 'on' });
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
    }, repo);
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await setUpLocal(page);

    // Settings › Providers › Add provider › Claude Plan: already signed in here, so it is added at once.
    await page.evaluate(() => (location.hash = '#/?settings=providers'));
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('button', { name: 'Add provider' }).click();
    await page.getByRole('button', { name: /Claude Plan/ }).click();
    await expect(page.getByText('Added Claude Plan')).toBeVisible({ timeout: 30_000 });
    await expect(settings.getByText(/\d+ models/).first()).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');

    await page.getByRole('radio', { name: 'Code' }).click();
    await page.getByRole('button', { name: 'No folder', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open folder…' }).click();
    await page.getByRole('button', { name: 'Trust workspace' }).click();
    await expect(page.getByRole('button', { name: basename(repo) })).toBeVisible();
    await page.getByRole('main').getByRole('button', { name: /^Claude /, exact: false }).first().click();
    await page.getByRole('menuitemradio', { name: /Haiku 5/ }).first().click();

    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('Read README.md with the Read tool, then reply with only the magic word it names.');
    await composer.press('Enter');
    const transcript = page.locator('[id^="code-transcript"]');
    await expect(transcript.getByText('PLUM', { exact: true }).last()).toBeVisible({ timeout: 90_000 });

    // A write asks first, as with any model; the call waits for the answer however long it takes.
    await composer.fill('Now write exactly that word, nothing else, into a new file out.txt.');
    await composer.press('Enter');
    const ask = page.getByRole('region', { name: /Allow Atelier to write out\.txt/ });
    await expect(ask).toBeVisible({ timeout: 90_000 });
    await page.waitForTimeout(3000);
    await ask.getByRole('button', { name: 'Allow once' }).click();
    await expect.poll(() => existsSync(join(repo, 'out.txt')) && readFileSync(join(repo, 'out.txt'), 'utf8').trim(), { timeout: 60_000 }).toBe('PLUM');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 90_000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    await app.close();
    await rm(configDir, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});
