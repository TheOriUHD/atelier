import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { expect, test, type ElectronApplication, type Locator } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir } from './fixtures.ts';

const HTCLIENT = 1;

/**
 * What Windows itself says is under a point of the window (WM_NCHITTEST): 1 is the page, 2 the title bar, which drags
 * the window and swallows the click. Playwright's own click goes straight to the page and can't tell the two apart.
 */
async function hitTest(app: ElectronApplication, target: Locator): Promise<number> {
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const { hwnd, x, y } = await app.evaluate(({ BrowserWindow, screen }, at) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    const content = win.getContentBounds();
    const point = screen.dipToScreenPoint({ x: Math.round(content.x + at.x), y: Math.round(content.y + at.y) });
    return { hwnd: win.getNativeWindowHandle().readBigUInt64LE(0).toString(), x: point.x, y: point.y };
  }, at);
  const script = `
Add-Type -Namespace Win -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'
$l = [IntPtr]((([int64]${y} -band 0xffff) -shl 16) -bor ([int64]${x} -band 0xffff))
[Win.U]::SendMessage([IntPtr][int64]${hwnd}, 0x84, [IntPtr]::Zero, $l).ToInt64()`;
  return Number(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim());
}

// The sidebar's button moves into the page's top-left corner while the sidebar is hidden. That corner is title bar
// (it drags the window), so the button has to be cut out of it or a hidden sidebar can't be brought back with the mouse.
test('desktop: the Open sidebar button can be clicked with the sidebar hidden (Windows)', async () => {
  test.skip(process.platform !== 'win32', 'asks Windows what is under the button');
  test.setTimeout(120_000);
  const configDir = await tempConfigDir();
  const app = await launchDesktop(configDir);
  try {
    const page = await app.firstWindow();
    await setUpLocal(page);
    const open = page.getByRole('button', { name: 'Open sidebar' });
    const box = page.getByRole('textbox', { name: 'Message', exact: true });

    // Chat, an empty chat first and then one with messages (its header is the title bar).
    await page.getByRole('button', { name: 'Close sidebar' }).click();
    await expect(open).toBeVisible();
    expect(await hitTest(app, open), 'new chat').toBe(HTCLIENT);
    await box.fill('hello');
    await box.press('Enter');
    await expect(page.getByText('You said: hello')).toBeVisible();
    expect(await hitTest(app, open), 'chat').toBe(HTCLIENT);

    // Code: the start page, then a session.
    await open.click();
    await page.getByRole('radio', { name: 'Code' }).click();
    await page.getByRole('button', { name: 'Close sidebar' }).click();
    await expect(open).toBeVisible();
    expect(await hitTest(app, open), 'Code start page').toBe(HTCLIENT);
    await box.fill('hello');
    await box.press('Enter');
    await expect(page.getByText('You said: hello')).toBeVisible();
    expect(await hitTest(app, open), 'Code session').toBe(HTCLIENT);
  } finally {
    await app.close();
    await rm(configDir, { recursive: true, force: true });
  }
});
