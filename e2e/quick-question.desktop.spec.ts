import { rm } from 'node:fs/promises';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir } from './fixtures.ts';

// The quick question: a small box of its own that becomes the chat, and opens it in Atelier's window. The keys that work
// in every app aren't taken in a test run; the menu's command does the same.

let dir: string;
let app: ElectronApplication;

test.beforeEach(async () => {
  dir = await tempConfigDir();
  app = await launchDesktop(dir);
});
test.afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const menu = (label: string) =>
  app.evaluate(({ Menu }, wanted) => {
    for (const top of Menu.getApplicationMenu()!.items) for (const item of top.submenu?.items ?? []) if (item.label === wanted) return item.click();
    throw new Error(`no ${wanted} in the menu`);
  }, label);
const height = async (page: Page) => (await app.browserWindow(page)).evaluate((w) => w.getBounds().height);

test('asks from a small box, answers in it, and opens in Atelier', async () => {
  const main = await app.firstWindow();
  await setUpLocal(main);
  await expect(main.getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 30_000 });

  const opened = app.waitForEvent('window');
  await menu('Quick Question');
  const quick = await opened;
  const box = quick.getByRole('textbox', { name: 'Message' });
  await expect(box).toBeVisible({ timeout: 15_000 });
  await expect(quick.getByRole('navigation', { name: 'Sidebar' })).toHaveCount(0);
  expect(await height(quick)).toBe(100);
  if (process.env.ATELIER_SHOTS) await quick.screenshot({ path: `${process.env.ATELIER_SHOTS}/quick.png` });
  // Room for the list over the box.
  await box.pressSequentially('/');
  await expect.poll(() => height(quick)).toBeGreaterThan(400);
  await box.fill('');
  await expect.poll(() => height(quick)).toBe(100);

  // A box dragged over the screen is attached. No test run looks at the screen of the computer it runs on: a picture stands in.
  await (await app.browserWindow(quick)).evaluate((w) => w.webContents.send('quick:shot', { png: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  await expect(quick.getByRole('button', { name: 'Open Screenshot.png' })).toBeVisible();
  await expect.poll(() => height(quick)).toBeGreaterThan(200);
  if (process.env.ATELIER_SHOTS) await quick.screenshot({ path: `${process.env.ATELIER_SHOTS}/quick-shot.png`, omitBackground: true });
  await quick.getByRole('button', { name: 'Open Screenshot.png' }).hover();
  await quick.getByRole('button', { name: 'Remove Screenshot.png' }).click();
  await expect.poll(() => height(quick)).toBe(100);
  // Where it goes.
  await quick.getByRole('button', { name: 'Where it goes' }).click();
  await expect(quick.getByRole('menuitem', { name: 'New chat' })).toBeVisible();
  if (process.env.ATELIER_SHOTS) await quick.screenshot({ path: `${process.env.ATELIER_SHOTS}/quick-menu.png` });
  await quick.getByRole('menuitem', { name: 'New chat' }).click();

  await box.fill('how far is the moon');
  await box.press('Enter');
  await expect(quick).toHaveURL(/#\/chat\//);
  await expect(quick.getByText('You said: how far is the moon')).toBeVisible({ timeout: 20_000 });
  expect(await height(quick)).toBeGreaterThan(400);
  if (process.env.ATELIER_SHOTS) await quick.screenshot({ path: `${process.env.ATELIER_SHOTS}/quick-chat.png` });

  const id = quick.url().match(/chat\/([^?]+)/)![1]!;
  const gone = quick.waitForEvent('close');
  await quick.getByRole('button', { name: 'Open in Atelier' }).click();
  await gone;
  await expect(main).toHaveURL(new RegExp(`#/chat/${id}`));
  await expect(main.getByText('You said: how far is the moon')).toBeVisible();
});
