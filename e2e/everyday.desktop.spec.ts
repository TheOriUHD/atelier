import { rm } from 'node:fs/promises';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir } from './fixtures.ts';

// Small things of the desktop app that a person does many times a day and only notices when they fail.

let dir: string;
let app: ElectronApplication;
test.beforeEach(async () => {
  dir = await tempConfigDir();
  app = await launchDesktop(dir);
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

const ready = async () => {
  const main = await app.firstWindow();
  await setUpLocal(main);
  await expect(main.getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 30_000 });
  return main;
};
const menu = (label: string) =>
  app.evaluate(({ Menu }, wanted) => {
    for (const top of Menu.getApplicationMenu()!.items) for (const item of top.submenu?.items ?? []) if (item.label === wanted) return item.click();
    throw new Error(`no ${wanted} in the menu`);
  }, label);

test('right-click has Cut, Copy and Paste in the message box, and nothing on an empty spot', async () => {
  const main = await ready();
  // Unseen, a window can't cut or paste: only what the menu holds is checked here.
  await app.evaluate(({ Menu }) => {
    const opened: string[][] = ((globalThis as unknown as { opened: string[][] }).opened = []);
    Menu.prototype.popup = function () {
      opened.push(this.items.filter((i) => i.type !== 'separator').map((i) => i.label));
    };
  });
  const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[][] }).opened.splice(0));
  const box = main.getByRole('textbox', { name: 'Message' });
  await box.click({ button: 'right' });
  await expect.poll(opened).toEqual([['Cut', 'Copy', 'Paste', 'Select All']]);
  await box.fill('hello there');
  await box.selectText();
  await box.click({ button: 'right', position: { x: 12, y: 12 } });
  await expect.poll(async () => (await opened()).at(-1)?.slice(-4)).toEqual(['Cut', 'Copy', 'Paste', 'Select All']);
  // The page's own menus stay the only ones where they open.
  await main.mouse.click(700, 60, { button: 'right' });
  await main.waitForTimeout(300);
  expect(await opened()).toEqual([]);
});

test('the window opens where and as large as it was left', async () => {
  await ready();
  const at = { x: 60, y: 60, width: 1000, height: 640 };
  await app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0]!.setBounds(bounds), at);
  const left = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds());
  await app.close();
  app = await launchDesktop(dir);
  await app.firstWindow();
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())).toEqual(left);
});

test('the menu works with every window closed', async () => {
  test.skip(process.platform !== 'darwin', 'elsewhere the app quits with its last window');
  await ready();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect.poll(() => app.windows().length).toBe(0);
  const opened = app.waitForEvent('window');
  await menu('Settings…');
  const page = await opened;
  await expect(page.getByRole('dialog', { name: 'Settings' }).or(page.getByRole('heading', { name: 'General' })).first()).toBeVisible({ timeout: 15_000 });
});

test('the quick question is whole when the app is zoomed', async () => {
  await ready();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1.44));
  const opened = app.waitForEvent('window');
  await menu('Quick Question');
  const quick = await opened;
  const box = quick.getByRole('textbox', { name: 'Message' });
  await expect(box).toBeVisible({ timeout: 15_000 });
  const room = () => quick.evaluate(() => innerHeight - document.querySelector('textarea[aria-label="Message"]')!.getBoundingClientRect().bottom);
  // The bar's lower half and the margin for its shadow.
  await expect.poll(room).toBeGreaterThan(process.platform === 'linux' ? 5 : 25);
  expect(await quick.evaluate(() => innerWidth)).toBeGreaterThan(600);
});

test('a held shortcut toggles the sidebar once', async () => {
  const main = await ready();
  const sidebar = main.getByRole('navigation', { name: 'Sidebar' });
  await expect(sidebar).toBeVisible();
  // An unseen window gets no keys from the system: the key and the menu's answer to it, as Electron reports them.
  const press = (isAutoRepeat: boolean) =>
    app.evaluate(({ BrowserWindow, Menu }, repeat) => {
      BrowserWindow.getAllWindows()[0]!.webContents.emit('before-input-event', {}, { type: 'keyDown', isAutoRepeat: repeat });
      const item = Menu.getApplicationMenu()!.items.flatMap((top) => top.submenu?.items ?? []).find((i) => i.label === 'Toggle Sidebar')!;
      item.click({ triggeredByAccelerator: true } as never);
    }, isAutoRepeat);
  await press(false);
  await expect(sidebar).toBeHidden();
  // An odd number: were they counted, it would be back.
  for (let i = 0; i < 5; i++) await press(true);
  await main.waitForTimeout(300);
  await expect(sidebar).toBeHidden();
  await press(false);
  await expect(sidebar).toBeVisible();
});
