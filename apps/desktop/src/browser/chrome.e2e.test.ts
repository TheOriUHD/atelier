// Atelier for Chrome end to end, in a real Chromium: the extension built from apps/browser-extension, loaded unpacked into
// a profile of its own, connected through the real native messaging host to this bridge, and driven with the same calls
// the core sends. Only with CHROME_E2E=1 and a Chromium that still loads unpacked extensions from the command line
// (Playwright's; Google Chrome itself doesn't since 137).
//
//   CHROME_E2E=1 npx vitest run src/browser/chrome.e2e.test.ts      (in apps/desktop)
//
// CHROME_BIN names another Chromium; BROWSER_E2E_SHOTS a folder to keep pictures in.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium } from '@playwright/test';
import { startBrowserBridge, type BrowserBridge } from './bridge.ts';
import { powers, servePages, type Pages } from './powers.e2e.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const extension = join(here, '..', '..', '..', 'browser-extension');
const enabled = !!process.env.CHROME_E2E;

describe.skipIf(!enabled)('Atelier for Chrome in a real Chromium', () => {
  let work: string;
  let pages: Pages;
  let bridge: BrowserBridge;
  let chrome: ChildProcess;

  beforeAll(async () => {
    work = mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'atch-'));
    execFileSync(process.execPath, [join(extension, 'scripts', 'build.mjs')], { stdio: 'ignore' });
    pages = await servePages();
    const home = join(work, 'home');
    const chromeHome = process.platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Google', 'Chrome') : join(home, '.config', 'google-chrome');
    mkdirSync(chromeHome, { recursive: true });
    bridge = startBrowserBridge({ configDir: join(work, 'config'), executable: process.execPath, hostJs: join(here, 'host.ts'), home, log: () => {} });
    // Chromium reads the hosts of a profile given on the command line from that folder.
    const profile = join(work, 'profile');
    mkdirSync(join(profile, 'NativeMessagingHosts'), { recursive: true });
    const hosts = join(chromeHome, 'NativeMessagingHosts');
    for (const f of readdirSync(hosts)) copyFileSync(join(hosts, f), join(profile, 'NativeMessagingHosts', f));
    chrome = spawn(
      process.env.CHROME_BIN ?? chromium.executablePath(),
      [
        ...(process.env.CHROME_E2E === 'show' ? [] : ['--headless=new']),
        `--user-data-dir=${profile}`, `--load-extension=${join(extension, 'dist')}`, `--disable-extensions-except=${join(extension, 'dist')}`,
        '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--window-size=1500,950', '--force-prefers-reduced-motion=0', 'about:blank',
      ],
      { stdio: 'ignore' },
    );
    for (let i = 0; i < 150 && !bridge.status().connected; i++) await new Promise((r) => setTimeout(r, 200));
    if (!bridge.status().connected) throw new Error(`The extension didn't connect: ${readFileSync(join(profile, 'NativeMessagingHosts', readdirSync(hosts)[0]!), 'utf8')}`);
  }, 90_000);

  afterAll(async () => {
    chrome?.kill();
    bridge?.stop();
    pages?.stop();
    await new Promise((r) => setTimeout(r, 500));
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  });

  powers(() => ({ call: bridge.call.bind(bridge), pages, chrome: true }));

  it('follows a page’s console and requests, and shows it in another size', async () => {
    const { tab } = await bridge.call('tabs.open', { url: `${pages.base}/log` });
    expect((await bridge.call('page.log', { tab, what: 'console' })).entries.map((e) => `${e.level}: ${e.text}`)).toContain('error: something broke 42');
    expect((await bridge.call('page.log', { tab, what: 'network' })).started).toBe(true);
    const { elements } = await bridge.call('page.read', { tab });
    await bridge.call('page.click', { tab, ref: elements!.find((e) => e.name === 'Ask')!.ref });
    await new Promise((r) => setTimeout(r, 300));
    expect((await bridge.call('page.log', { tab, what: 'network' })).entries).toContainEqual({ level: '404', text: `GET ${pages.base}/missing.json` });
    await bridge.call('page.view', { tab, width: 390, height: 844 });
    await expect.poll(async () => (await bridge.call('page.read', { tab })).text, { timeout: 5_000 }).toContain('width 390');
    await bridge.call('page.view', { tab });
    await expect.poll(async () => (await bridge.call('page.read', { tab })).text, { timeout: 5_000 }).not.toContain('width 390');
  }, 30_000);
});
