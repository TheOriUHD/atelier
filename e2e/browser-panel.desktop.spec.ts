// Atelier for Chrome's side panel end to end: the built desktop app (its own config and a home of its own, the scripted
// fake model), Playwright's Chromium with the unpacked extension (apps/browser-extension/dist), connected through the real
// native messaging host. The panel is the app's own chat (packages/ui/src/panel): its composer has the + menu, the
// permission mode, the model and effort. It chats about a tab of the person's: the tab goes in an orange "Atelier" group,
// the first message starts the chat and shares the tab, the group takes the chat's name, the reply streams in and the
// Browser tool reads and types in that tab. New session starts over; a panel closed without a message takes its group
// away again (the tab stays); Recent sessions brings an earlier chat back to the tab. Then the real side panel: the
// toolbar button's behaviour is set, and it opens next to the page and follows the tab in front.
//
// Chromium reads native messaging hosts from <user data dir>/NativeMessagingHosts, so nothing of the person's browsers
// is touched. Headless unless ATELIER_SHOW_WINDOW is set; ATELIER_E2E_SHOTS names a folder for pictures of the panel.

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { launchDesktop, PASSWORD, setUpLocal } from './desktop-app.ts';
import { call, tempConfigDir } from './fixtures.ts';
import { connectDesktop, signedInClient, startServer, stopServer } from './server-mode.ts';

/** The unpacked build's id (its manifest carries a key): packages/protocol/src/browser.ts BROWSER_EXTENSION_IDS. */
const EXTENSION_ID = 'ehblmofeglpkfcaejllehbbhhddchefk';
const extensionDir = resolve('apps/browser-extension/dist');
const shots = process.env.ATELIER_E2E_SHOTS;

const FORM = `<!doctype html><title>Atelier test form</title><h1>Order form</h1>
<label for="name">Name</label> <input id="name"><p id="echo">nothing yet</p>
<script>document.getElementById('name').addEventListener('input', (e) => { document.getElementById('echo').textContent = 'name=' + e.target.value; });</script>`;
const OTHER = '<!doctype html><title>Second page</title><h1>Second page</h1>';

/** The extension APIs, in the extension's own pages and worker (no @types/chrome here). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const chrome: any;

/** Evaluates `expression` in the open side panel (the extension's panel.html without a tab of its own), or null. */
async function inSidePanel(port: number, expression: string): Promise<unknown> {
  const targets = (await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())) as { url: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.url === `chrome-extension://${EXTENSION_ID}/panel.html`);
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

/** Chromium with the unpacked extension, its native messaging host the desktop app's in `configDir`. */
async function launchChromium(configDir: string, debugPort?: number): Promise<{ context: BrowserContext; worker: Worker }> {
  const profile = await mkdtemp(join(tmpdir(), 'atelier-e2e-chromium-'));
  const hostScript = join(configDir, 'browser', 'atelier-browser-host');
  await expect.poll(() => existsSync(hostScript)).toBe(true);
  await mkdir(join(profile, 'NativeMessagingHosts'), { recursive: true });
  await writeFile(
    join(profile, 'NativeMessagingHosts', 'dev.atelier.browser.json'),
    JSON.stringify({ name: 'dev.atelier.browser', description: 'Atelier e2e', path: hostScript, type: 'stdio', allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] }),
  );
  const context = await chromium.launchPersistentContext(profile, {
    // The full Chromium (the headless shell has no extensions); ATELIER_E2E_CHROMIUM names another build.
    channel: 'chromium',
    ...(process.env.ATELIER_E2E_CHROMIUM ? { executablePath: process.env.ATELIER_E2E_CHROMIUM } : {}),
    headless: !process.env.ATELIER_SHOW_WINDOW,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, ...(debugPort ? [`--remote-debugging-port=${debugPort}`] : [])],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  expect(worker.url()).toBe(`chrome-extension://${EXTENSION_ID}/worker.js`);
  return { context, worker };
}

/** The panel's page in a tab of its own, about `tabId`, at a side panel's size. */
async function openPanel(context: BrowserContext, tabId: number): Promise<Page> {
  const panel = await context.newPage();
  panel.on('pageerror', (e) => console.log('[panel error]', e.message));
  await panel.setViewportSize({ width: 400, height: 760 });
  await panel.goto(`chrome-extension://${EXTENSION_ID}/panel.html?tab=${tabId}`);
  await expect(panel.getByRole('textbox', { name: 'Message' })).toBeEditable({ timeout: 30_000 });
  return panel;
}

/** Sends a message from the panel and waits for its reply to end. */
async function send(panel: Page, text: string): Promise<void> {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
  await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });
}

test('the side panel chats about the person’s tab and works in it', async () => {
  test.setTimeout(240_000);
  test.skip(!existsSync(join(extensionDir, 'panel.html')), 'Build the extension first: node apps/browser-extension/scripts/build.mjs');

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
  const debugPort = 9400 + Math.floor(Math.random() * 500);
  let context: BrowserContext | null = null;
  try {
    const window = await app.firstWindow();
    await setUpLocal(window);
    await expect(window.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
    const launched = await launchChromium(configDir, debugPort);
    context = launched.context;
    const worker = launched.worker;

    const tab = context.pages()[0] ?? (await context.newPage());
    await tab.goto(base);
    const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({ url: `${url}/*` }))[0]!.id!, base);
    // The tab's group, as the extension's worker sees it: its title, or null when the tab is in none.
    const groupOf = () =>
      worker.evaluate(async (id) => {
        const t = await chrome.tabs.get(id);
        return t.groupId >= 0 ? ((await chrome.tabGroups.get(t.groupId)).title as string) : null;
      }, tabId);
    const sharedNow = () => worker.evaluate(async (id) => (((await chrome.storage.session.get('shared')).shared as number[] | undefined) ?? []).includes(id), tabId);

    // ---- the panel's page, bound to that tab: the app's composer and its controls
    let panel = await openPanel(context, tabId);
    await expect(panel.locator('header')).toContainText('Atelier test form');
    await expect(panel.getByRole('button', { name: 'Recent sessions' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'New session' })).toBeVisible();
    await expect(panel.getByRole('button', { name: /^Permission mode: / })).toBeVisible();
    if (shots) {
      await panel.screenshot({ path: join(shots, 'panel-new.png') });
      // The composer's menus, at a side panel's width.
      for (const [name, button] of [
        ['plus', panel.getByRole('button', { name: 'Add files and more' })],
        ['mode', panel.getByRole('button', { name: /^Permission mode: / })],
        ['model', panel.getByRole('button', { name: /fake-chat/ }).first()],
      ] as const) {
        await button.click();
        await panel.waitForTimeout(300);
        await panel.screenshot({ path: join(shots, `panel-menu-${name}.png`) });
        await panel.keyboard.press('Escape');
      }
    }
    // Using the panel in a tab puts the tab in an orange "Atelier" group; nothing is shared yet.
    await expect.poll(groupOf).toBe('Atelier');
    expect(await sharedNow()).toBe(false);

    // Reading the person's tab works only because sending shared it with the chat.
    await send(panel, call('Browser', { action: 'read', tab: tabId }));
    const field = panel.getByText(/\[\d+\] textbox "Name"/).first();
    await expect(field).toBeAttached({ timeout: 30_000 });
    const ref = /\[(\d+)\] textbox "Name"/.exec((await field.textContent()) ?? '')?.[1];
    expect(ref).toBeDefined();
    expect(await sharedNow()).toBe(true);
    // The group takes the chat's name.
    await expect.poll(groupOf, { timeout: 30_000 }).not.toBe('Atelier');
    const chatName = (await groupOf())!;
    expect(chatName).toBeTruthy();

    // Acting in it: the page itself changes.
    await send(panel, call('Browser', { action: 'type', tab: tabId, ref: Number(ref), text: 'Ada' }));
    await expect(tab.locator('#echo')).toHaveText('name=Ada', { timeout: 30_000 });
    await expect(tab.locator('#name')).toHaveValue('Ada');

    // The chat lists it as the person's own tab, and closing it is refused.
    await send(panel, call('Browser', { action: 'tabs' }));
    await expect(panel.getByText(/the person’s own tab, shared with this chat/).first()).toBeAttached();
    await send(panel, call('Browser', { action: 'close', tab: tabId }));
    expect(tab.isClosed()).toBe(false);
    if (shots) {
      await panel.screenshot({ path: join(shots, 'panel-chat.png') });
      await panel.emulateMedia({ colorScheme: 'dark' });
      await panel.screenshot({ path: join(shots, 'panel-chat-dark.png') });
      await panel.emulateMedia({ colorScheme: 'light' });
    }

    // New session: the empty composer, the tab no longer shared, its group "Atelier" again.
    await panel.getByRole('button', { name: 'New session' }).click();
    await expect.poll(sharedNow).toBe(false);
    await expect(panel.getByText(/the person’s own tab, shared with this chat/)).toHaveCount(0);
    await expect.poll(groupOf).toBe('Atelier');

    // Closed without a message: the group goes, the tab stays where it was.
    await panel.close();
    await expect.poll(groupOf).toBe(null);
    expect(tab.isClosed()).toBe(false);

    // Recent sessions brings the earlier chat back to the tab, and its group with it.
    panel = await openPanel(context, tabId);
    await panel.getByRole('button', { name: 'Recent sessions' }).click();
    const recent = panel.getByRole('dialog', { name: 'Recent sessions' });
    await expect(recent).toBeVisible();
    if (shots) await panel.screenshot({ path: join(shots, 'panel-recent.png') });
    await recent.getByRole('button', { name: chatName.replace(/…$/, '') }).first().click();
    await expect(panel.getByText(/the person’s own tab, shared with this chat/).first()).toBeAttached({ timeout: 30_000 });
    await expect.poll(groupOf).toBe(chatName);
    expect(await sharedNow()).toBe(true);
    // A tab with a chat keeps its group when the panel closes.
    await panel.close();
    await new Promise((r) => setTimeout(r, 500));
    expect(await groupOf()).toBe(chatName);

    // ---- the real side panel: the toolbar button opens it, and it follows the tab in front
    expect(await worker.evaluate(() => chrome.sidePanel.getPanelBehavior())).toEqual({ openPanelOnActionClick: true });
    const opener = await context.newPage();
    await opener.goto(`chrome-extension://${EXTENSION_ID}/panel.html?tab=${tabId}`);
    await tab.bringToFront();
    // A click is a gesture of the person's, which opening the panel needs (as the toolbar button is).
    await opener.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<button id="open-side-panel" style="position:fixed;inset:0;z-index:99">Open</button>');
      document.getElementById('open-side-panel')!.addEventListener('click', () => void chrome.windows.getCurrent().then((w: { id: number }) => chrome.sidePanel.open({ windowId: w.id! })));
    });
    await opener.click('#open-side-panel');
    await opener.close();
    await tab.bringToFront();
    // Playwright doesn't hand the side panel out as a page: it is reached through Chromium's own debugging port.
    const sideTitle = () => inSidePanel(debugPort, "document.querySelector('header')?.innerText.trim() ?? null");
    await expect.poll(sideTitle, { timeout: 15_000 }).toBe('Atelier test form');
    const second = await context.newPage();
    await second.goto(`${base}/other`);
    await second.bringToFront();
    await expect.poll(sideTitle, { timeout: 15_000 }).toBe('Second page');
    // The panel in front of the second page groups it; going back to the first takes that group away again.
    const secondGroup = () =>
      worker.evaluate(async () => {
        const [t] = await chrome.tabs.query({ title: 'Second page' });
        return t.groupId >= 0 ? ((await chrome.tabGroups.get(t.groupId)).title as string) : null;
      });
    await expect.poll(secondGroup).toBe('Atelier');
    await tab.bringToFront();
    await expect.poll(sideTitle, { timeout: 15_000 }).toBe('Atelier test form');
    await expect.poll(secondGroup).toBe(null);
    expect(await groupOf()).toBe(chatName);
  } finally {
    await context?.close();
    await app.close();
    server.close();
  }
});

test('through a server: the panel’s chat is the server’s, sent and streamed through the desktop’s relay', async () => {
  test.setTimeout(180_000);
  test.skip(!existsSync(join(extensionDir, 'panel.html')), 'Build the extension first: node apps/browser-extension/scripts/build.mjs');
  const server = await startServer(await tempConfigDir());
  const configDir = await tempConfigDir();
  const home = await mkdtemp(join(tmpdir(), 'atelier-e2e-home-'));
  const app = await launchDesktop(configDir, { HOME: home, ATELIER_BROWSER_REGISTER: '1' });
  let context: BrowserContext | null = null;
  try {
    await connectDesktop(await app.firstWindow());
    const launched = await launchChromium(configDir);
    context = launched.context;
    const worker = launched.worker;
    const tab = context.pages()[0] ?? (await context.newPage());
    await tab.goto('about:blank');
    await tab.setContent('<title>A page</title><p>Hello</p>');
    const tabId = await worker.evaluate(async () => (await chrome.tabs.query({}))[0]!.id!);
    const panel = await openPanel(context, tabId);
    await send(panel, 'hello from the panel');
    await expect(panel.getByText('You said: hello from the panel')).toBeVisible({ timeout: 30_000 });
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
