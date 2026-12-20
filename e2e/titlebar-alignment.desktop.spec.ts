import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { tempConfigDir } from './fixtures.ts';

/**
 * Windows and Linux draw the window buttons in a strip along the top (the title bar overlay, `titlebar-area-height`),
 * shorter than the page's header. The controls beside them must sit on the same line: centred on that strip, not on the
 * header. macOS has no strip, so there the header's own centre counts.
 */
async function stripCentre(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.height = 'env(titlebar-area-height, var(--at-layout-header-height))';
    document.body.append(probe);
    const height = probe.getBoundingClientRect().height;
    probe.remove();
    return height / 2;
  });
}

async function centreY(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box!.y + box!.height / 2;
}

/** With ATELIER_SCREENSHOT set on Windows, the whole screen (the window buttons are not part of the page). */
function screenshot(name: string): void {
  const dir = process.env.ATELIER_SCREENSHOT;
  if (!dir || process.platform !== 'win32') return;
  const script = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${dir}\\${name}.png')`;
  execFileSync('powershell', ['-NoProfile', '-Command', script]);
}

test('desktop: the header controls sit on the same line as the window buttons', async () => {
  test.setTimeout(120_000);
  const configDir = await tempConfigDir();
  const app = await launchDesktop(configDir);
  try {
    const page = await app.firstWindow();
    await setUpLocal(page);
    if (process.env.ATELIER_SCREENSHOT)
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.maximize());

    // A chat's home: the temporary-chat toggle.
    await expect(page.getByRole('button', { name: 'Temporary chat' })).toBeVisible();
    const centre = await stripCentre(page);
    expect(
      Math.abs((await centreY(page.getByRole('button', { name: 'Temporary chat' }))) - centre),
    ).toBeLessThanOrEqual(1);
    screenshot('chat-home');

    // The sidebar's top row: its toggle, the name and the Chat/Code switch.
    const sidebar = page.getByRole('navigation', { name: 'Sidebar' });
    for (const name of ['Close sidebar', 'Chat', 'Code']) {
      const control =
        name === 'Close sidebar' ? sidebar.getByRole('button', { name }) : sidebar.getByRole('radio', { name });
      expect(Math.abs((await centreY(control)) - centre), name).toBeLessThanOrEqual(1);
    }

    // A chat: the session's header, with its title and Co-op.
    const box = page.getByRole('textbox', { name: 'Message', exact: true });
    await box.fill('hello');
    await box.press('Enter');
    await expect(page.getByText('You said: hello')).toBeVisible();
    const header = page.locator('header').first();
    await expect(header.getByRole('button', { name: 'Co-op' })).toBeVisible();
    await page.waitForTimeout(500);
    screenshot('chat-session');
    expect(
      Math.abs((await centreY(header.getByRole('button', { name: 'Co-op' }))) - centre),
      'Co-op',
    ).toBeLessThanOrEqual(1);
    expect(Math.abs((await centreY(header.locator('span.truncate').first())) - centre), 'title').toBeLessThanOrEqual(2);
  } finally {
    await app.close();
    await rm(configDir, { recursive: true, force: true });
  }
});
