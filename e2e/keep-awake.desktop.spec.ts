import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { basename } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { call, sendWhenIdle, tempConfigDir, tempRepo } from './fixtures.ts';

/**
 * What the operating system itself says keeps it from sleeping on the app's behalf: the lines of `pmset -g assertions`
 * for the app's process on macOS, the app's entries in `powercfg /requests` on Windows (which needs an administrator).
 */
function holds(app: ElectronApplication): string[] {
  const pid = app.process().pid!;
  if (process.platform === 'darwin') {
    return execFileSync('pmset', ['-g', 'assertions'], { encoding: 'utf8' })
      .split('\n')
      .filter((line) => line.includes(`pid ${pid}(`) && /NoIdleSleepAssertion|PreventUserIdleSystemSleep|PreventSystemSleep/.test(line));
  }
  // `SYSTEM:` / `EXECUTION:` / `DISPLAY:` sections, each listing `[PROCESS] \Device\…\electron.exe` and a reason.
  const out = execFileSync('powercfg', ['/requests'], { encoding: 'utf8' });
  const found: string[] = [];
  let section = '';
  for (const line of out.split(/\r?\n/)) {
    const head = /^([A-Z]+):\s*$/.exec(line);
    if (head) section = head[1]!;
    // The app's own request, and the helper it starts for the request that also holds on Modern Standby PCs.
    else if (/\[PROCESS\].*(electron|atelier|powershell)/i.test(line)) found.push(section);
  }
  return found;
}

// More › Keep computer awake: while the session runs or waits for an answer, the system must really be held awake.
test('desktop: Keep computer awake holds the system awake while the session works, and lets go after', async () => {
  test.skip(process.platform !== 'darwin' && process.platform !== 'win32', 'reads the power requests of macOS or Windows');
  test.setTimeout(120_000);
  const configDir = await tempConfigDir();
  const repo = await tempRepo();
  const app = await launchDesktop(configDir);
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
    }, repo);
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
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
    expect(holds(app), 'nothing is held before the switch is on').toEqual([]);

    const more = page.getByRole('main').getByRole('button', { name: 'More', exact: true });
    await more.click();
    await page.getByRole('menuitemcheckbox', { name: /Keep computer awake/ }).click();
    await page.keyboard.press('Escape');
    // Idle: the switch alone holds nothing.
    expect(holds(app)).toEqual([]);

    // Waiting for the person's answer counts as working.
    await composer.fill(call('Bash', { command: 'sleep 20', description: 'Wait a while' }));
    await sendWhenIdle(page);
    const ask = page.getByRole('region', { name: /Allow Atelier to run/ });
    await expect(ask).toBeVisible();
    await expect.poll(() => holds(app).length, { timeout: 10_000 }).toBeGreaterThan(0);
    // Windows: "execution required" alone lets a Modern Standby PC sleep; the system request is the one that counts.
    if (process.platform === 'win32') await expect.poll(() => holds(app), { timeout: 30_000 }).toContain('SYSTEM');
    console.log(`held while waiting: ${holds(app).join(' | ')}`);

    // Running the command, too.
    await ask.getByRole('button', { name: 'Allow once' }).click();
    await expect.poll(() => holds(app).length).toBeGreaterThan(0);
    console.log(`held while running: ${holds(app).join(' | ')}`);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(() => holds(app), { timeout: 15_000 }).toEqual([]);
  } finally {
    await app.close();
    await rm(configDir, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});
