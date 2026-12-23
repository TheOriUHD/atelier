import { rm } from 'node:fs/promises';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir } from './fixtures.ts';

// The quick question: a small box of its own that becomes the chat, and opens it in Atelier's window. The keys that work
// in every app aren't taken in a test run; the menu's command does the same.

/** The bar, with room for its shadow around it; Linux draws it without (quick-box.ts). */
const BAR = process.platform === 'linux' ? 56 : 104;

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

  // The default keys are claimed without anyone changing a shortcut first; the menu shows the ones that are.
  await expect.poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.flatMap((top) => top.submenu?.items ?? []).find((i) => i.label === 'Quick Question')?.accelerator)).toBe('Alt+Shift+Space');

  const opened = app.waitForEvent('window');
  await menu('Quick Question');
  const quick = await opened;
  const box = quick.getByRole('textbox', { name: 'Message' });
  await expect(box).toBeVisible({ timeout: 15_000 });
  await expect(quick.getByRole('navigation', { name: 'Sidebar' })).toHaveCount(0);
  expect(await height(quick)).toBe(BAR);
  // An empty message has nothing to select: dragging it moves the bar. Text in it is selected instead.
  const place = async () => (await app.browserWindow(quick)).evaluate((w) => w.getPosition());
  const middle = (await box.boundingBox())!;
  const drag = async () => {
    await quick.mouse.move(middle.x + 60, middle.y + 12);
    await quick.mouse.down();
    await quick.mouse.move(middle.x + 20, middle.y - 80, { steps: 4 });
    await quick.mouse.up();
  };
  const [startX, startY] = await place();
  await drag();
  await expect.poll(place).not.toEqual([startX, startY]);
  const moved = await place();
  await box.fill('words to select');
  await drag();
  expect(await place()).toEqual(moved);
  await box.fill('');
  if (process.env.ATELIER_SHOTS) await quick.screenshot({ path: `${process.env.ATELIER_SHOTS}/quick.png` });
  // Room for a menu over the box.
  await quick.getByRole('button', { name: 'Where it goes' }).click();
  await expect.poll(() => height(quick)).toBeGreaterThan(400);
  await quick.keyboard.press('Escape');
  await expect.poll(() => height(quick)).toBe(BAR);

  // A box dragged over the screen is attached. No test run looks at the screen of the computer it runs on: a picture stands in.
  await (await app.browserWindow(quick)).evaluate((w) => w.webContents.send('quick:shot', { png: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  await expect(quick.getByRole('button', { name: 'Open Screenshot.png' })).toBeVisible();
  await expect.poll(() => height(quick)).toBeGreaterThan(BAR + 100);
  if (process.env.ATELIER_SHOTS) await quick.screenshot({ path: `${process.env.ATELIER_SHOTS}/quick-shot.png`, omitBackground: true });
  await quick.getByRole('button', { name: 'Open Screenshot.png' }).hover();
  await quick.getByRole('button', { name: 'Remove Screenshot.png' }).click();
  await expect.poll(() => height(quick)).toBe(BAR);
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
