import { expect, test } from '@playwright/test';
import { ADMIN, WEB_PORT } from './fixtures.ts';

// A server on the home network is opened as http://192.168.1.20:7340. Browsers keep some things to https and localhost
// (crypto.randomUUID, the clipboard), so 127.0.0.1 in the other specs hides what breaks there: 0.11.0 stayed blank.
const HOST = 'atelier.test';
test.use({ launchOptions: { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] }, storageState: { cookies: [], origins: [] } });

test('works over plain http: signs in, sends, attaches a file and copies', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://${HOST}:${WEB_PORT}/`);
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(box).toBeVisible();
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('from the home network') });
  await expect(page.getByText('notes.txt').first()).toBeVisible();
  const text = `plain http ${Date.now()}`;
  await box.fill(text);
  await box.press('Enter');
  // The file's text comes first in the scripted answer.
  await expect(page.getByText('You said: from the home network')).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Copy', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'Copied', exact: true }).first()).toBeVisible();
  await box.click();
  await page.keyboard.press('ControlOrMeta+V');
  await expect(box).toHaveValue(new RegExp(text));
  expect(errors).toEqual([]);
});
