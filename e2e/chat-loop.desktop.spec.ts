import { rm } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir } from './fixtures.ts';

// `/loop` in a chat: the chat page offers the command (it used to send the text as a message), and a loop starts.
test('desktop Chat: /loop starts a loop in a chat', async () => {
  test.setTimeout(120_000);
  const configDir = await tempConfigDir();
  const app = await launchDesktop(configDir);
  try {
    const page = await app.firstWindow();
    await setUpLocal(page);
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('hello');
    await composer.press('Enter');
    await expect(page.getByText('You said: hello')).toBeVisible();

    await composer.fill('/loop 5m check the deploy');
    await composer.press('Enter');
    await expect(page.getByText('Loop started: every 5m')).toBeVisible({ timeout: 30_000 });
    // The loop's first send is the prompt alone, not the command's text.
    await expect(page.getByText('You said: check the deploy')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('You said: /loop')).toHaveCount(0);

    await composer.fill('/loop stop');
    await composer.press('Enter');
    await expect(page.getByText(/Stopped/)).toBeVisible({ timeout: 30_000 });
  } finally {
    await app.close();
    await rm(configDir, { recursive: true, force: true });
  }
});
