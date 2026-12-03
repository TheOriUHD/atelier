// Atelier for Firefox's sidebar end to end, in a real Firefox: the built desktop app (its own config, the scripted fake
// model) and the add-on from apps/browser-extension/dist-firefox, installed for the run as a temporary add-on through
// Marionette, connected through the real native messaging host. The panel's page chats about a tab of the person's and the
// Browser tool works in it; then the sidebar opens from a click (as from the toolbar button) and follows the tab in front.
// Firefox runs headless on a profile of its own, with MOZ_REMOTE_ALLOW_SYSTEM_ACCESS so the test can open the add-on's
// page in a tab.
//
// Only with FIREFOX_E2E=1 (and Firefox installed). Firefox reads native messaging hosts from the person's own folder
// (~/Library/Application Support/Mozilla/NativeMessagingHosts, ~/.mozilla/native-messaging-hosts): for the run the host's
// manifest there names the test app's host, and whatever was there is put back.
//
//   FIREFOX_E2E=1 npx playwright test e2e/browser-panel-firefox.desktop.spec.ts --project desktop

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchDesktop, setUpLocal } from './desktop-app.ts';
import { call, tempConfigDir } from './fixtures.ts';

const ADDON_ID = 'atelier@atelierhq.dev';
/** The add-on's moz-extension:// host for the run, set in the profile (Firefox otherwise picks a random one). */
const UUID = '6f4b3c1e-2a7d-4f1b-9c55-7d2e3a1b0c9d';
const extensionDir = resolve('apps/browser-extension/dist-firefox');
const firefoxBin = process.env.FIREFOX_BIN ?? (process.platform === 'darwin' ? '/Applications/Firefox.app/Contents/MacOS/firefox' : 'firefox');
const hostsDir = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'Mozilla', 'NativeMessagingHosts') : join(homedir(), '.mozilla', 'native-messaging-hosts');

const FORM = `<!doctype html><title>Atelier test form</title><h1>Order form</h1>
<label for="name">Name</label> <input id="name"><p id="echo">nothing yet</p>
<script>document.getElementById('name').addEventListener('input', (e) => { document.getElementById('echo').textContent = 'name=' + e.target.value; });</script>`;
const OTHER = '<!doctype html><title>Second page</title><h1>Second page</h1>';

/**
 * Firefox's own remote protocol (Marionette, which geckodriver speaks): unlike WebDriver BiDi it may open the add-on's
 * pages in a tab. Messages are `<length>:<json>`; a command is [0, id, name, params], its answer [1, id, error, result].
 */
async function marionette(port: number): Promise<(name: string, params: object) => Promise<Record<string, unknown>>> {
  const { connect } = await import('node:net');
  let socket: import('node:net').Socket | null = null;
  for (let i = 0; i < 150 && !socket; i++) {
    await new Promise((r) => setTimeout(r, 200));
    socket = await new Promise((done) => {
      const s = connect(port, '127.0.0.1');
      s.once('connect', () => done(s));
      s.once('error', () => done(null));
    });
  }
  if (!socket) throw new Error('Firefox did not open Marionette.');
  let buffer = Buffer.alloc(0);
  const waiting = new Map<number, { done: (v: Record<string, unknown>) => void; fail: (e: Error) => void }>();
  let greeted: () => void;
  const greeting = new Promise<void>((r) => (greeted = r));
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(':');
      if (colon < 0) return;
      const length = Number(buffer.subarray(0, colon).toString());
      if (buffer.length < colon + 1 + length) return;
      const message = JSON.parse(buffer.subarray(colon + 1, colon + 1 + length).toString()) as unknown;
      buffer = buffer.subarray(colon + 1 + length);
      if (!Array.isArray(message)) {
        greeted();
        continue;
      }
      const [, id, error, result] = message as [number, number, { error: string; message: string } | null, Record<string, unknown>];
      const entry = waiting.get(id);
      waiting.delete(id);
      if (error) entry?.fail(new Error(`${error.error}: ${error.message}`));
      else entry?.done(result ?? {});
    }
  });
  await greeting;
  let id = 0;
  return (name, params) =>
    new Promise((done, fail) => {
      const mine = ++id;
      waiting.set(mine, { done, fail });
      const body = Buffer.from(JSON.stringify([0, mine, name, params]));
      socket!.write(Buffer.concat([Buffer.from(`${body.length}:`), body]));
    });
}

test('the Firefox sidebar chats about the person’s tab and works in it', async () => {
  test.skip(!process.env.FIREFOX_E2E || !existsSync(firefoxBin), 'FIREFOX_E2E=1 and Firefox installed');
  test.skip(!existsSync(join(extensionDir, 'panel.html')), 'Build the add-on first: node apps/browser-extension/scripts/build.mjs --firefox');
  test.setTimeout(240_000);

  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(req.url === '/other' ? OTHER : FORM);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const configDir = await tempConfigDir();
  const home = await mkdtemp(join(tmpdir(), 'atelier-e2e-home-'));
  const app = await launchDesktop(configDir, { HOME: home, ATELIER_BROWSER_REGISTER: '1' });
  const manifestPath = join(hostsDir, 'dev.atelier.browser.json');
  const saved = existsSync(manifestPath) ? readFileSync(manifestPath, 'utf8') : null;
  let firefox: ChildProcess | null = null;
  try {
    const window = await app.firstWindow();
    await setUpLocal(window);
    await expect(window.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
    const hostScript = join(configDir, 'browser', 'atelier-browser-host');
    await expect.poll(() => existsSync(hostScript)).toBe(true);
    await mkdir(hostsDir, { recursive: true });
    writeFileSync(manifestPath, JSON.stringify({ name: 'dev.atelier.browser', description: 'Atelier e2e', path: hostScript, type: 'stdio', allowed_extensions: [ADDON_ID] }));

    const profile = await mkdtemp(join(tmpdir(), 'atelier-e2e-firefox-'));
    const prefs: [string, unknown][] = [
      ['browser.shell.checkDefaultBrowser', false],
      ['browser.startup.homepage_override.mstone', 'ignore'],
      ['browser.aboutwelcome.enabled', false],
      ['datareporting.policy.dataSubmissionEnabled', false],
      ['toolkit.telemetry.reportingpolicy.firstRun', false],
      ['extensions.webextensions.uuids', JSON.stringify({ [ADDON_ID]: UUID })],
    ];
    await writeFile(join(profile, 'user.js'), prefs.map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
    const port = 2900 + Math.floor(Math.random() * 500);
    await writeFile(join(profile, 'user.js'), `\nuser_pref("marionette.port", ${port});\n`, { flag: 'a' });
    firefox = spawn(firefoxBin, ['-headless', '-no-remote', '-marionette', '-profile', profile, '--width', '1280', '--height', '900'], {
      stdio: 'ignore',
      // Its own browser window may be scripted (only to open the add-on's page in a tab, below): a test profile alone.
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    });
    const wd = await marionette(port);
    await wd('WebDriver:NewSession', { capabilities: {} });
    await wd('Addon:Install', { path: extensionDir, temporary: true });

    const tab = (await wd('WebDriver:GetWindowHandle', {})).value as string;
    await wd('WebDriver:Navigate', { url: base });
    const panelUrl = `moz-extension://${UUID}/panel.html`;
    const go = (handle: string) => wd('WebDriver:SwitchToWindow', { handle, focus: true });
    const run = async <T>(script: string): Promise<T> => (await wd('WebDriver:ExecuteScript', { script, args: [] })).value as T;
    // A page can't open the add-on's pages, nor can the remote protocols in a tab: the browser's own window can.
    const handles = async () => (await wd('WebDriver:GetWindowHandles', {})) as unknown as string[];
    const before = await handles();
    await wd('Marionette:SetContext', { value: 'chrome' });
    await wd('WebDriver:ExecuteScript', { script: 'gBrowser.selectedTab = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); return null;', args: [panelUrl] });
    await wd('Marionette:SetContext', { value: 'content' });
    let panel = '';
    await expect.poll(async () => (panel = (await handles()).find((h) => !before.includes(h)) ?? '')).not.toBe('');
    await go(panel);
    await expect.poll(() => run<string>('return location.href').catch(() => '')).toBe(panelUrl);
    // (Firefox's match patterns have no ports: the tab is found by its address.)
    const tabId = await run<number>(`return browser.tabs.query({}).then((all) => all.find((t) => t.url.startsWith('${base}')).id)`);
    await run(`location.replace(${JSON.stringify(`${panelUrl}?tab=${tabId}`)}); return null;`);
    await expect.poll(() => run<string>('return location.search').catch(() => '')).toBe(`?tab=${tabId}`);
    const pageText = () => run<string>('return document.body.innerText');
    // Typed into the composer as a person types (Enter sends).
    const send = async (message: string) => {
      const box = (await wd('WebDriver:FindElement', { using: 'css selector', value: 'textarea[aria-label="Message"]' })).value as object;
      await wd('WebDriver:ElementSendKeys', { id: Object.values(box)[0], text: `${message}\uE007` });
    };
    const idle = () => run<boolean>(`return !document.querySelector('button[aria-label="Stop"]')`);
    const groupOf = () =>
      run<string | null>(`return browser.tabs.get(${tabId}).then((t) => (t.groupId >= 0 ? browser.tabGroups.get(t.groupId).then((g) => g.title) : null))`);

    await expect.poll(() => run<boolean>(`return !!document.querySelector('textarea[aria-label="Message"]')`), { timeout: 30_000 }).toBe(true);
    expect(await run<string>(`return document.querySelector('header').innerText.trim()`)).toBe('Atelier test form');
    expect(await run<boolean>(`return !!document.querySelector('button[aria-label^="Permission mode: "]')`)).toBe(true);
    await expect.poll(groupOf).toBe('Atelier');

    // Reading the person's tab: shared with the chat by sending.
    await send(call('Browser', { action: 'read', tab: tabId }));
    await expect.poll(pageText, { timeout: 60_000 }).toContain('Order form');
    await expect.poll(idle, { timeout: 30_000 }).toBe(true);
    const ref = /\[(\d+)\] textbox "Name"/.exec(await pageText())?.[1];
    expect(ref).toBeDefined();
    await expect.poll(groupOf, { timeout: 30_000 }).not.toBe('Atelier');

    // Typing in it, inside the page (Firefox has no debugger for extensions).
    await send(call('Browser', { action: 'type', tab: tabId, ref: Number(ref), text: 'Ada' }));
    await expect.poll(pageText, { timeout: 60_000 }).toContain('"Name" = "Ada"');
    await expect.poll(idle, { timeout: 30_000 }).toBe(true);
    await send(call('Browser', { action: 'tabs' }));
    await expect.poll(pageText, { timeout: 60_000 }).toContain('the person’s own tab, shared with this chat');
    await expect.poll(idle, { timeout: 30_000 }).toBe(true);
    await go(tab);
    expect(await run<string>(`return document.getElementById('echo').textContent`)).toBe('name=Ada');

    // ---- the sidebar: the toolbar button toggles it (a click of the person's), and it follows the tab in front.
    await go(panel);
    await run(`const b = document.createElement('button'); b.id = 'open-sidebar'; b.textContent = 'Open'; b.onclick = () => browser.sidebarAction.open(); document.body.prepend(b);`);
    const button = (await wd('WebDriver:FindElement', { using: 'css selector', value: '#open-sidebar' })).value as object;
    await wd('WebDriver:ElementClick', { id: Object.values(button)[0] });
    await expect.poll(() => run<boolean>(`return browser.sidebarAction.isOpen({})`), { timeout: 15_000 }).toBe(true);
    // The sidebar is a page of the same add-on: its document is reachable from the panel's tab.
    const sidebar = (expression: string) => run<string | null>(`const view = browser.extension.getViews({ type: 'sidebar' })[0]; return view ? (${expression}) : null;`);
    const sidebarTitle = () => sidebar(`view.document.querySelector('header')?.innerText.trim() ?? ''`);
    // The panel's own tab is in front now: it has no chat.
    await expect.poll(sidebarTitle, { timeout: 15_000 }).toBe('Atelier');
    // Reading the sidebar needs an extension page: the panel's tab, looked at without bringing it to the front.
    const inFront = async (handle: string) => {
      await go(handle);
      await wd('WebDriver:SwitchToWindow', { handle: panel, focus: false });
    };
    await inFront(tab);
    await expect.poll(sidebarTitle, { timeout: 15_000 }).toBe('Atelier test form');
    // On the tab whose chat it is, the sidebar shows that chat.
    await expect.poll(() => sidebar(`view.document.body.innerText`), { timeout: 15_000 }).toContain('call Browser');
    const second = ((await wd('WebDriver:NewWindow', { type: 'tab' })) as { handle: string }).handle;
    await go(second);
    await wd('WebDriver:Navigate', { url: `${base}/other` });
    await inFront(second);
    await expect.poll(sidebarTitle, { timeout: 15_000 }).toBe('Second page');
    expect(await sidebar(`view.document.body.innerText`)).not.toContain('call Browser');
  } finally {
    firefox?.kill();
    if (saved !== null) writeFileSync(manifestPath, saved);
    else rmSync(manifestPath, { force: true });
    await app.close();
    server.close();
  }
});
