// Atelier for Firefox signed in to an Atelier server by itself, in a real Firefox, with no desktop app anywhere: the
// add-on from apps/browser-extension/dist-firefox installed for the run as a temporary add-on through Marionette, and the
// built server (apps/server/dist) with the scripted fake model. The add-on's settings page signs in with a code the
// person approves (here from the server's side, as the Chromium spec does it on the /link page), the browser becomes a
// device of the account, a server session opens and types in a tab of the browser's own, and removing the device signs
// the browser out. No native messaging host is involved, so nothing of the person's own Firefox setup is touched.
//
//   FIREFOX_E2E=1 npx playwright test e2e/browser-server-firefox.desktop.spec.ts --project desktop

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { PASSWORD } from './desktop-app.ts';
import { call, tempConfigDir } from './fixtures.ts';
import { marionette } from './firefox.ts';
import { SERVER_URL, signedInClient, startServer, stopServer } from './server-mode.ts';

const ADDON_ID = 'atelier@atelierhq.dev';
const UUID = '6f4b3c1e-2a7d-4f1b-9c55-7d2e3a1b0c9d';
const extensionDir = resolve('apps/browser-extension/dist-firefox');
const firefoxBin = process.env.FIREFOX_BIN ?? (process.platform === 'darwin' ? '/Applications/Firefox.app/Contents/MacOS/firefox' : 'firefox');

const FORM = `<!doctype html><title>Atelier test form</title><h1>Order form</h1>
<label for="name">Name</label> <input id="name"><p id="echo">nothing yet</p>
<script>document.getElementById('name').addEventListener('input', (e) => { document.getElementById('echo').textContent = 'name=' + e.target.value; });</script>`;

test('Atelier for Firefox signs in to a server by itself and works for the server’s sessions', async () => {
  test.skip(!process.env.FIREFOX_E2E || !existsSync(firefoxBin), 'FIREFOX_E2E=1 and Firefox installed');
  test.skip(!existsSync(join(extensionDir, 'options.html')), 'Build the add-on first: node apps/browser-extension/scripts/build.mjs --firefox');
  test.setTimeout(180_000);

  const pages = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(FORM);
  });
  await new Promise<void>((r) => pages.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(pages.address() as { port: number }).port}`;
  const dataDir = await tempConfigDir({ permissions: { defaultMode: 'acceptEdits' } });
  const server = await startServer(dataDir);
  const profile = await mkdtemp(join(tmpdir(), 'atelier-e2e-firefox-'));
  let firefox: ChildProcess | null = null;
  try {
    const prefs: [string, unknown][] = [
      ['browser.shell.checkDefaultBrowser', false],
      ['browser.startup.homepage_override.mstone', 'ignore'],
      ['browser.aboutwelcome.enabled', false],
      ['datareporting.policy.dataSubmissionEnabled', false],
      ['toolkit.telemetry.reportingpolicy.firstRun', false],
      ['extensions.webextensions.uuids', JSON.stringify({ [ADDON_ID]: UUID })],
    ];
    const port = 2900 + Math.floor(Math.random() * 500);
    await writeFile(join(profile, 'user.js'), [...prefs, ['marionette.port', port] as [string, unknown]].map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
    firefox = spawn(firefoxBin, ['-headless', '-no-remote', '-marionette', '-profile', profile, '--width', '1280', '--height', '900'], {
      stdio: 'ignore',
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    });
    const wd = await marionette(port);
    await wd('WebDriver:NewSession', { capabilities: {} });
    await wd('Addon:Install', { path: extensionDir, temporary: true });

    // The add-on's settings page, opened by the browser's own window (a page can't open it).
    const optionsUrl = `moz-extension://${UUID}/options.html`;
    const handles = async () => (await wd('WebDriver:GetWindowHandles', {})) as unknown as string[];
    const before = await handles();
    await wd('Marionette:SetContext', { value: 'chrome' });
    await wd('WebDriver:ExecuteScript', { script: 'gBrowser.selectedTab = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); return null;', args: [optionsUrl] });
    await wd('Marionette:SetContext', { value: 'content' });
    let options = '';
    await expect.poll(async () => (options = (await handles()).find((h) => !before.includes(h)) ?? '')).not.toBe('');
    await wd('WebDriver:SwitchToWindow', { handle: options, focus: true });
    const run = async <T>(script: string): Promise<T> => (await wd('WebDriver:ExecuteScript', { script, args: [] })).value as T;
    const text = () => run<string>('return document.body.innerText').catch(() => '');
    await expect.poll(text, { timeout: 30_000 }).toContain('Not running, or not installed on this computer');
    await expect.poll(() => run<string>(`return document.querySelectorAll('form input')[1]?.value ?? ''`)).toBe('Firefox on macOS'.replace('macOS', process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux'));

    // Typed as a person types: the address, then a name of its own.
    const element = async (css: string) => Object.values((await wd('WebDriver:FindElement', { using: 'css selector', value: css })).value as object)[0] as string;
    const address = await element('form input');
    await wd('WebDriver:ElementSendKeys', { id: address, text: SERVER_URL });
    const name = (await wd('WebDriver:FindElements', { using: 'css selector', value: 'form input' })) as unknown as object[];
    const nameId = Object.values(name[1]!)[0] as string;
    await wd('WebDriver:ElementClear', { id: nameId });
    await wd('WebDriver:ElementSendKeys', { id: nameId, text: 'Firefox on Test Laptop' });
    await wd('WebDriver:ElementClick', { id: await element('form button[type="submit"]') });
    let code = '';
    await expect.poll(async () => (code = (await run<string | null>(`return document.querySelector('.font-mono')?.textContent ?? null`).catch(() => null)) ?? ''), { timeout: 30_000 }).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    // The approval page opened in a tab of its own.
    await expect.poll(async () => (await handles()).length, { timeout: 15_000 }).toBeGreaterThan(before.length + 1);

    const admin = await signedInClient('admin', PASSWORD);
    const request = await admin.call('auth.terminalRequest', { code });
    expect(request).toMatchObject({ deviceName: 'Firefox on Test Laptop', platform: 'firefox-extension' });
    await admin.call('auth.terminalDecide', { code, approve: true });
    await wd('WebDriver:SwitchToWindow', { handle: options, focus: true });
    await expect.poll(text, { timeout: 30_000 }).toMatch(/Listed as\s+Firefox on Test Laptop[\s\S]*Connected/);

    // A device of the account, online, lending only its browser.
    await expect
      .poll(async () => (await admin.call('account.devices', {})).map((d) => [d.name, d.platform, d.online, d.services]), { timeout: 15_000 })
      .toContainEqual(['Firefox on Test Laptop', 'firefox-extension', true, ['browser']]);

    // A server session works in a tab of this browser's own, and types in it.
    const session = await admin.call('sessions.create', { mode: 'chat' });
    await admin.call('chat.send', { sessionId: session.id, parts: [{ type: 'text', text: call('Browser', { action: 'open', url: base }) }] });
    const tabOf = () => run<number | null>(`return browser.tabs.query({}).then((all) => all.find((t) => (t.url ?? '').startsWith('${base}'))?.id ?? null)`);
    await expect.poll(tabOf, { timeout: 30_000 }).not.toBeNull();
    const tab = (await tabOf())!;
    // The toolbar button says a chat from elsewhere works here.
    await expect.poll(() => run<string>('return browser.action.getBadgeText({})'), { timeout: 15_000 }).toBe('1');
    const read = await run<string>(`return browser.scripting.executeScript({ target: { tabId: ${tab} }, func: () => document.title }).then((r) => r[0].result).catch((e) => 'unreadable: ' + e)`);
    expect(read).toBe('Atelier test form');
    await new Promise((r) => setTimeout(r, 1_000));
    await admin.call('chat.send', { sessionId: session.id, parts: [{ type: 'text', text: [call('Browser', { action: 'read', tab }), call('Browser', { action: 'type', tab, ref: 1, text: 'Ada' })].join('\n') }] });
    await expect
      .poll(() => run<string>(`return browser.scripting.executeScript({ target: { tabId: ${tab} }, func: () => document.getElementById('echo').textContent }).then((r) => r[0].result).catch(() => '')`), { timeout: 30_000 })
      .toBe('name=Ada');

    // Removed from the account: signed out here too, and the settings page asks to sign in again.
    const device = (await admin.call('account.devices', {})).find((d) => d.name === 'Firefox on Test Laptop')!;
    await admin.call('account.removeDevice', { id: device.id });
    await wd('WebDriver:SwitchToWindow', { handle: options, focus: true });
    await expect.poll(text, { timeout: 30_000 }).toContain('Server address');
    expect(await run<unknown>(`return browser.storage.local.get('server').then((s) => s.server ?? null)`)).toBeNull();
  } finally {
    firefox?.kill();
    await stopServer(server);
    pages.close();
    await rm(dataDir, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
});
