// Atelier for Chrome's side panel end to end: the built desktop app (its own config and a home of its own, the scripted
// fake model), Playwright's Chromium with the unpacked extension (apps/browser-extension/dist), connected through the real
// native messaging host. The panel's page chats about a tab of the person's: it creates the chat, shares the tab, streams
// the reply, and the Browser tool reads and types in that tab. Then the real side panel: the toolbar button's behaviour
// is set, and it opens next to the page and follows the tab in front.
//
// Chromium reads native messaging hosts from <user data dir>/NativeMessagingHosts, so nothing of the person's browsers
// is touched. Headless unless ATELIER_SHOW_WINDOW is set.

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type Page, type Worker } from '@playwright/test';
import { launchDesktop, PASSWORD, setUpLocal } from './desktop-app.ts';
import { call, tempConfigDir } from './fixtures.ts';
import { connectDesktop, signedInClient, startServer, stopServer } from './server-mode.ts';

/** The unpacked build's id (its manifest carries a key): packages/protocol/src/browser.ts BROWSER_EXTENSION_IDS. */
const EXTENSION_ID = 'ehblmofeglpkfcaejllehbbhhddchefk';
const extensionDir = resolve('apps/browser-extension/dist');

const FORM = `<!doctype html><title>Atelier test form</title><h1>Order form</h1>
<label for="name">Name</label> <input id="name"><p id="echo">nothing yet</p>
<script>document.getElementById('name').addEventListener('input', (e) => { document.getElementById('echo').textContent = 'name=' + e.target.value; });</script>`;
const OTHER = '<!doctype html><title>Second page</title><h1>Second page</h1>';

/** The extension APIs, in the extension's own pages and worker (no @types/chrome here). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const chrome: any;

/** Evaluates `expression` in the open side panel (the extension's sidepanel.html without a tab of its own), or null. */
async function inSidePanel(port: number, expression: string): Promise<unknown> {
  const targets = (await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())) as { url: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.url === `chrome-extension://${EXTENSION_ID}/sidepanel.html`);
  if (!target) return null;
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    const answer = new Promise<{ result?: { result?: { value?: unknown } } }>((resolve) => {
      socket.onmessage = (event) => resolve(JSON.parse(String(event.data)));
    });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    return (await answer).result?.result?.value ?? null;
  } finally {
    socket.close();
  }
}

test('the side panel chats about the person’s tab and works in it', async () => {
  test.setTimeout(240_000);
  test.skip(!existsSync(join(extensionDir, 'sidepanel.html')), 'Build the extension first: node apps/browser-extension/scripts/build.mjs');

  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(req.url === '/other' ? OTHER : FORM);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const configDir = await tempConfigDir();
  // A home of its own: the app registers its host there (no browser is installed in it), never with the person's browsers.
  const home = await mkdtemp(join(tmpdir(), 'atelier-e2e-home-'));
  const app = await launchDesktop(configDir, { HOME: home, ATELIER_BROWSER_REGISTER: '1' });
  const profile = await mkdtemp(join(tmpdir(), 'atelier-e2e-chromium-'));
  const debugPort = 9400 + Math.floor(Math.random() * 500);
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | null = null;
  try {
    const window = await app.firstWindow();
    await setUpLocal(window);
    await expect(window.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();

    const hostScript = join(configDir, 'browser', 'atelier-browser-host');
    await expect.poll(() => existsSync(hostScript)).toBe(true);
    await mkdir(join(profile, 'NativeMessagingHosts'), { recursive: true });
    await writeFile(
      join(profile, 'NativeMessagingHosts', 'dev.atelier.browser.json'),
      JSON.stringify({ name: 'dev.atelier.browser', description: 'Atelier e2e', path: hostScript, type: 'stdio', allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] }),
    );
    context = await chromium.launchPersistentContext(profile, {
      // The full Chromium (the headless shell has no extensions); ATELIER_E2E_CHROMIUM names another build.
      channel: 'chromium',
      ...(process.env.ATELIER_E2E_CHROMIUM ? { executablePath: process.env.ATELIER_E2E_CHROMIUM } : {}),
      headless: !process.env.ATELIER_SHOW_WINDOW,
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, `--remote-debugging-port=${debugPort}`],
    });
    const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    expect(worker.url()).toBe(`chrome-extension://${EXTENSION_ID}/worker.js`);

    const tab = context.pages()[0] ?? (await context.newPage());
    await tab.goto(base);
    const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({ url: `${url}/*` }))[0]!.id!, base);

    // ---- the panel's page, bound to that tab
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${EXTENSION_ID}/sidepanel.html?tab=${tabId}`);
    const box = panel.getByRole('textbox', { name: 'Message' });
    await expect(box).toBeEnabled({ timeout: 30_000 });
    await expect(panel.locator('#tab-title')).toHaveText('Atelier test form');
    await expect(panel.getByRole('heading', { name: 'Ask about this page' })).toBeVisible();

    // Reading the person's tab works only because sending shared it with the chat.
    await box.fill(call('Browser', { action: 'read', tab: tabId }));
    await box.press('Enter');
    const reply = panel.locator('.item.text').last();
    await expect(reply).toContainText('Order form', { timeout: 60_000 });
    await expect(panel.locator('.activity').first()).toContainText('Read the page');
    const ref = /\[(\d+)\] textbox "Name"/.exec(await reply.innerText())?.[1];
    expect(ref).toBeDefined();
    await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible();

    // Acting in it: the page itself changes.
    await box.fill(call('Browser', { action: 'type', tab: tabId, ref: Number(ref), text: 'Ada' }));
    await box.press('Enter');
    await expect(tab.locator('#echo')).toHaveText('name=Ada', { timeout: 60_000 });
    await expect(tab.locator('#name')).toHaveValue('Ada');

    // The chat lists it as the person's own tab, and closing it is refused.
    await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
    await box.fill(call('Browser', { action: 'tabs' }));
    await box.press('Enter');
    await expect(panel.locator('.item.text').last()).toContainText('the person’s own tab, shared with this chat', { timeout: 60_000 });
    await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
    await box.fill(call('Browser', { action: 'close', tab: tabId }));
    await box.press('Enter');
    await expect(panel.locator('.activity li.failed').last()).toBeAttached({ timeout: 60_000 });
    expect(tab.isClosed()).toBe(false);
    // ATELIER_E2E_SHOTS: a folder to keep a picture of the panel in, at a side panel's width.
    if (process.env.ATELIER_E2E_SHOTS) {
      await panel.setViewportSize({ width: 400, height: 760 });
      await panel.screenshot({ path: join(process.env.ATELIER_E2E_SHOTS, 'side-panel-chat.png') });
      await panel.emulateMedia({ colorScheme: 'dark' });
      await panel.screenshot({ path: join(process.env.ATELIER_E2E_SHOTS, 'side-panel-chat-dark.png') });
      await panel.emulateMedia({ colorScheme: 'light' });
    }

    // A new chat for the tab: the empty panel again, and the tab is no longer shared.
    await panel.getByRole('button', { name: 'New chat' }).click();
    await expect(panel.getByRole('heading', { name: 'Ask about this page' })).toBeVisible();
    await expect.poll(() => worker.evaluate(async (id) => ((await chrome.storage.session.get('shared')).shared as number[]).includes(id), tabId)).toBe(false);

    // ---- the real side panel: the toolbar button opens it, and it follows the tab in front
    expect(await worker.evaluate(() => chrome.sidePanel.getPanelBehavior())).toEqual({ openPanelOnActionClick: true });
    await panel.close();
    const opener = await context.newPage();
    await opener.goto(`chrome-extension://${EXTENSION_ID}/sidepanel.html?tab=${tabId}`);
    await tab.bringToFront();
    // A click is a gesture of the person's, which opening the panel needs (as the toolbar button is).
    await opener.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<button id="open-side-panel">Open</button>');
      document.getElementById('open-side-panel')!.addEventListener('click', () => void chrome.windows.getCurrent().then((w: { id: number }) => chrome.sidePanel.open({ windowId: w.id! })));
    });
    await opener.click('#open-side-panel');
    await opener.close();
    await tab.bringToFront();
    // Playwright doesn't hand the side panel out as a page: it is reached through Chromium's own debugging port.
    const sideTitle = () => inSidePanel(debugPort, "document.getElementById('tab-title').textContent");
    await expect.poll(sideTitle, { timeout: 15_000 }).toBe('Atelier test form');
    const second = await context.newPage();
    await second.goto(`${base}/other`);
    await second.bringToFront();
    await expect.poll(sideTitle, { timeout: 15_000 }).toBe('Second page');
    await tab.bringToFront();
    await expect.poll(sideTitle, { timeout: 15_000 }).toBe('Atelier test form');
  } finally {
    await context?.close();
    await app.close();
    server.close();
  }
});

test('through a server: the panel’s chat is the server’s, sent and streamed through the desktop’s relay', async () => {
  test.setTimeout(180_000);
  test.skip(!existsSync(join(extensionDir, 'sidepanel.html')), 'Build the extension first: node apps/browser-extension/scripts/build.mjs');
  const server = await startServer(await tempConfigDir());
  const configDir = await tempConfigDir();
  const home = await mkdtemp(join(tmpdir(), 'atelier-e2e-home-'));
  const app = await launchDesktop(configDir, { HOME: home, ATELIER_BROWSER_REGISTER: '1' });
  const profile = await mkdtemp(join(tmpdir(), 'atelier-e2e-chromium-'));
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | null = null;
  try {
    await connectDesktop(await app.firstWindow());
    const hostScript = join(configDir, 'browser', 'atelier-browser-host');
    await expect.poll(() => existsSync(hostScript)).toBe(true);
    await mkdir(join(profile, 'NativeMessagingHosts'), { recursive: true });
    await writeFile(
      join(profile, 'NativeMessagingHosts', 'dev.atelier.browser.json'),
      JSON.stringify({ name: 'dev.atelier.browser', description: 'Atelier e2e', path: hostScript, type: 'stdio', allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] }),
    );
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      ...(process.env.ATELIER_E2E_CHROMIUM ? { executablePath: process.env.ATELIER_E2E_CHROMIUM } : {}),
      headless: !process.env.ATELIER_SHOW_WINDOW,
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
    });
    const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const tab = context.pages()[0] ?? (await context.newPage());
    await tab.goto('about:blank');
    await tab.setContent('<title>A page</title><p>Hello</p>');
    const tabId = await worker.evaluate(async () => (await chrome.tabs.query({}))[0]!.id!);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${EXTENSION_ID}/sidepanel.html?tab=${tabId}`);
    const box = panel.getByRole('textbox', { name: 'Message' });
    await expect(box).toBeEnabled({ timeout: 30_000 });
    await box.fill('hello from the panel');
    await box.press('Enter');
    await expect(panel.locator('.item.text').last()).toContainText('You said: hello from the panel', { timeout: 60_000 });
    // The chat is on the server, the person's own.
    const rpc = await signedInClient('admin', PASSWORD);
    const chats = await rpc.call('sessions.list', { mode: 'chat', limit: 20 });
    const panelChats = (await worker.evaluate(() => chrome.storage.session.get('panelChats'))).panelChats as Record<string, string>;
    expect(chats.map((c: { id: string }) => c.id)).toContain(panelChats[String(tabId)]);
  } finally {
    await context?.close();
    await app.close();
    await stopServer(server);
  }
});
