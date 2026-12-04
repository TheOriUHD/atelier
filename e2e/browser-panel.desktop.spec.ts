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
/** A picture of one pixel, sent from the panel. */
const DOT_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
/** An inline visual whose words only its script writes. */
const VISUAL = '<p id="v">waiting</p><script>document.getElementById("v").textContent = "Drawn by its own script";</script>';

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
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    return (await answer).result?.result?.value ?? null;
  } finally {
    socket.close();
  }
}

/** The extension's worker through Chromium's own debugging port: stopped (as Chrome does with an idle one; it starts
 * again on the next event or connection), or asked something. Playwright doesn't hand out a worker that started anew. */
async function onWorker(port: number, what: 'stop' | { evaluate: string }): Promise<unknown> {
  const { webSocketDebuggerUrl } = (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json())) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(webSocketDebuggerUrl);
  let n = 0;
  const call = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<{ result?: Record<string, unknown> }>((resolve) => {
      const id = ++n;
      socket.addEventListener('message', function on(event) {
        const m = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown> };
        if (m.id !== id) return;
        socket.removeEventListener('message', on);
        resolve(m);
      });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  try {
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    const { result } = await call('Target.getTargets');
    const target = (result!.targetInfos as { targetId: string; type: string; url: string }[]).find((t) => t.type === 'service_worker' && t.url === `chrome-extension://${EXTENSION_ID}/worker.js`);
    if (!target) return null;
    if (what === 'stop') return void (await call('Target.closeTarget', { targetId: target.targetId }));
    const attached = await call('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    const sessionId = attached.result!.sessionId as string;
    const answer = await call('Runtime.evaluate', { expression: what.evaluate, returnByValue: true }, sessionId);
    return (answer.result?.result as { value?: unknown } | undefined)?.value ?? null;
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
    // The microphone: a fake one, and the browser's question answered yes (the panel's microphone page asks it).
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...(debugPort ? [`--remote-debugging-port=${debugPort}`] : [])],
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

    // ---- more than text. A picture: the panel can't reach the app's files, so the app sends its bytes (panel.blob).
    await panel.locator('input[type="file"]').first().setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from(DOT_PNG, 'base64') });
    await expect(panel.getByRole('button', { name: 'Send', exact: true })).toBeEnabled({ timeout: 30_000 });
    await send(panel, 'here is a picture');
    // Shown again from the app's copy, not the file picked: the panel loads the chat afresh.
    await panel.reload();
    await expect(panel.getByRole('textbox', { name: 'Message' })).toBeEditable({ timeout: 30_000 });
    const pictureLoaded = () =>
      panel.evaluate(() => [...document.querySelectorAll('img')].some((img) => img.src.startsWith('blob:') && img.complete && img.naturalWidth > 0));
    await expect.poll(pictureLoaded, { timeout: 30_000 }).toBe(true);
    expect(await panel.evaluate(() => document.querySelectorAll('img[src*="/blob/"]').length)).toBe(0);

    // An artifact: its sandboxed page is the app's, served on 127.0.0.1, and runs its own scripts.
    await send(panel, 'make an artifact');
    await panel.getByRole('button', { name: 'Open' }).last().click();
    const preview = panel.locator('iframe[title="Artifact preview"]');
    await expect(preview).toHaveAttribute('src', /^http:\/\/127\.0\.0\.1:\d+\/artifact-runtime\/index\.html$/);
    const artifact = panel.frameLocator('iframe[title="Artifact preview"]');
    await artifact.getByRole('button', { name: 'Clicked 0 times' }).click({ timeout: 30_000 });
    await expect(artifact.getByRole('button', { name: 'Clicked 1 times' })).toBeVisible();
    if (shots) {
      // In front, so the artifact's slide-in isn't held back as a background tab's is.
      await panel.bringToFront();
      await panel.waitForTimeout(800);
      await panel.screenshot({ path: join(shots, 'panel-artifact.png') });
    }

    // An inline visual: its sandboxed page is the app's too, served on 127.0.0.1, and runs its own script. (The fake
    // models count as small ones, which aren't offered inline visuals in a chat with file tools, so the panel's frame for
    // one is made here as the transcript makes it: the same address, sandbox and messages.)
    const visualDrawn = await panel.evaluate(async (html) => {
      const runtime = (document.querySelector('iframe[title="Artifact preview"]') as HTMLIFrameElement | null)?.src;
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.title = 'Panel visual';
      frame.src = new URL('../inline-visual.html', runtime ?? location.href).href;
      document.body.append(frame);
      const drawn = new Promise<string>((resolve) => {
        addEventListener('message', (event) => {
          if (event.source !== frame.contentWindow) return;
          if (event.data?.type === 'inline:ready') frame.contentWindow!.postMessage({ type: 'inline:render', html, final: true, theme: 'light', reducedMotion: false }, '*');
          if (event.data?.type === 'inline:rendered') resolve(frame.src);
        });
        setTimeout(() => resolve('timed out'), 20_000);
      });
      return drawn;
    }, VISUAL);
    expect(visualDrawn).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/inline-visual\.html$/);
    await expect(panel.frameLocator('iframe[title="Panel visual"]').getByText('Drawn by its own script')).toBeVisible();
    await panel.evaluate(() => document.querySelector('iframe[title="Panel visual"]')?.remove());
    await panel.getByRole('complementary', { name: 'Artifact' }).or(panel.getByRole('region', { name: 'Artifact' })).getByRole('button', { name: 'Close' }).click();

    // The microphone: a side panel can't ask for it, so the extension's microphone page does (the browser here
    // answers yes by itself); after that the panel may use it.
    const microphone = await context.newPage();
    await microphone.goto(`chrome-extension://${EXTENSION_ID}/microphone.html`);
    await expect(microphone.getByRole('status')).toContainText('The microphone is allowed');
    expect(await panel.evaluate(async () => (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state)).toBe('granted');
    if (!microphone.isClosed()) await microphone.close();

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

    // A new tab while the panel is open, a search in it, then the panel closed with nothing sent: no group stays.
    const third = await context.newPage();
    await third.bringToFront();
    await expect.poll(sideTitle, { timeout: 15_000 }).not.toBe('Atelier test form');
    await third.goto(`${base}/third`);
    const thirdGroup = () =>
      worker.evaluate(async (url) => {
        const [t] = await chrome.tabs.query({ url });
        return t && t.groupId >= 0 ? ((await chrome.tabGroups.get(t.groupId)).title as string) : null;
      }, `${base}/third`);
    await expect.poll(thirdGroup).toBe('Atelier');
    await worker.evaluate(async () => chrome.sidePanel.close({ windowId: (await chrome.windows.getLastFocused()).id! }));
    await expect.poll(thirdGroup).toBe(null);

    // The same after Chrome stopped the extension's worker while the panel was open (it does so with an idle worker).
    const fourth = await context.newPage();
    await fourth.goto(`${base}/fourth`);
    await fourth.bringToFront();
    const fourthGroup = (w: Worker) =>
      w.evaluate(async (url) => {
        const [t] = await chrome.tabs.query({ url });
        return t && t.groupId >= 0 ? ((await chrome.tabGroups.get(t.groupId)).title as string) : null;
      }, `${base}/fourth`);
    // The panel opened again (a click: opening it needs a gesture), in front of that tab.
    const reopener = await context.newPage();
    await reopener.goto(`chrome-extension://${EXTENSION_ID}/panel.html?tab=${tabId}`);
    await reopener.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<button id="open-side-panel" style="position:fixed;inset:0;z-index:99">Open</button>');
      document.getElementById('open-side-panel')!.addEventListener('click', () => void chrome.windows.getCurrent().then((w: { id: number }) => chrome.sidePanel.open({ windowId: w.id! })));
    });
    await reopener.click('#open-side-panel');
    await reopener.close();
    await fourth.bringToFront();
    await expect.poll(() => fourthGroup(worker)).toBe('Atelier');
    // A mark in the worker that runs now: a worker without it is a new one.
    await worker.evaluate(() => ((globalThis as { mark?: boolean }).mark = true));
    await expect
      .poll(
        async () => {
          await onWorker(debugPort, 'stop');
          await new Promise((r) => setTimeout(r, 1_000));
          return onWorker(debugPort, { evaluate: "globalThis.mark ? 'old' : 'new'" });
        },
        { timeout: 20_000 },
      )
      .toBe('new');
    // The open panel connects again, which starts the worker again (Playwright doesn't hand that one out: the page asks).
    const inPanel = (script: string) => inSidePanel(debugPort, `(async () => { ${script} })()`);
    const fourthNow = () => inPanel(`const [t] = await chrome.tabs.query({ url: ${JSON.stringify(`${base}/fourth`)} }); return t && t.groupId >= 0 ? (await chrome.tabGroups.get(t.groupId)).title : null;`);
    await expect.poll(() => inPanel(`return document.body.innerText.slice(0, 300)`), { timeout: 15_000 }).toContain('fake-chat');
    await new Promise((r) => setTimeout(r, 1_500));
    expect(await fourthNow()).toBe('Atelier');
    await inPanel('await chrome.sidePanel.close({ windowId: (await chrome.windows.getCurrent()).id }); return null;').catch(() => null);
    // The panel is gone: the tab's group is read from the first tab's page… through a fresh panel page in a tab.
    const check = await context.newPage();
    await check.goto(`chrome-extension://${EXTENSION_ID}/panel.html?tab=${tabId}`);
    const fourthFromPage = () => check.evaluate(async (url) => {
      const [t] = await chrome.tabs.query({ url });
      return t && t.groupId >= 0 ? ((await chrome.tabGroups.get(t.groupId)).title as string) : null;
    }, `${base}/fourth`);
    await expect.poll(fourthFromPage, { timeout: 10_000 }).toBe(null);
    await check.close();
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

test('the same browser through its desktop app and signed in by itself: one browser for the server, the computer’s own', async () => {
  test.setTimeout(180_000);
  test.skip(!existsSync(join(extensionDir, 'options.html')), 'Build the extension first: node apps/browser-extension/scripts/build.mjs');
  const server = await startServer(await tempConfigDir());
  const configDir = await tempConfigDir();
  const home = await mkdtemp(join(tmpdir(), 'atelier-e2e-home-'));
  const app = await launchDesktop(configDir, { HOME: home, ATELIER_BROWSER_REGISTER: '1', ATELIER_COMPUTER_HELPER: resolve('e2e/fake-computer.mjs'), FAKE_COMPUTER_LOG: join(configDir, 'computer.log') });
  let context: BrowserContext | null = null;
  try {
    const window = await app.firstWindow();
    await connectDesktop(window);
    // A server's sessions use this computer's browser through its app where the person turned computer use on.
    await window.evaluate(() => (location.hash = '#/?settings=computer'));
    const settings = window.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('switch', { name: 'Enable computer use' }).click();
    await expect(settings.getByRole('switch', { name: 'Enable computer use' })).toHaveAttribute('aria-checked', 'true');
    await settings.getByRole('button', { name: 'Close' }).click();
    const launched = await launchChromium(configDir);
    context = launched.context;
    const browsersLine = async (text: RegExp) => {
      const box = window.getByRole('textbox', { name: 'Message' });
      await expect(window.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });
      await box.fill(call('Browser', { action: 'browsers' }));
      await box.press('Enter');
      await expect(window.getByText(text).last()).toBeAttached({ timeout: 30_000 });
    };
    // The settings page knows the app (and its computer's name, for the browser's own).
    const options = await context.newPage();
    await options.goto(`chrome-extension://${EXTENSION_ID}/options.html`);
    await expect(options.getByText(/^Connected \(.+\)$/)).toBeVisible({ timeout: 30_000 });

    // Through the desktop app only: the app's browser, on the computer the person writes from.
    await browsersLine(/"Browser on [^"]+" \(through the desktop app, on the device they write from\): this chat works in it/);
    const computer = /^Connected \((.+)\)$/.exec((await options.getByText(/^Connected \(.+\)$/).textContent())!)![1]!;
    await expect(options.getByRole('textbox', { name: 'Server address' })).toHaveValue(/127\.0\.0\.1/);
    await expect(options.getByRole('textbox', { name: 'This browser’s name' })).toHaveValue(new RegExp(` on ${computer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    const approvalOpens = context.waitForEvent('page');
    await options.getByRole('button', { name: 'Sign in', exact: true }).click();
    const code = (await options.locator('.font-mono').textContent({ timeout: 30_000 }))!.trim();
    const web = await approvalOpens;
    await web.getByLabel('Username').fill('admin');
    await web.getByLabel('Password').fill(PASSWORD);
    await web.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(web.getByRole('textbox', { name: 'Code' })).toHaveValue(code, { timeout: 30_000 });
    await web.getByRole('button', { name: 'Continue' }).click();
    await web.getByRole('button', { name: 'Approve' }).click();
    await expect(options.getByText('Connected', { exact: true })).toBeVisible({ timeout: 30_000 });

    // Both links now: still one browser, reached over its own link, and still the computer's own.
    await browsersLine(/"[^"]+ on [^"]+" \(signed in directly, on the device they write from\): this chat works in it/);
    // One line in each answer: the app's relay, then the same browser over its own link (not both).
    await expect(window.getByRole('main').getByRole('listitem')).toHaveCount(2);
  } finally {
    await context?.close();
    await app.close();
    await stopServer(server);
  }
});
