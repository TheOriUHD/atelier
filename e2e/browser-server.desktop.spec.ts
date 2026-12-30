// Atelier for Chrome signed in to an Atelier server by itself, with no desktop app anywhere: Playwright's Chromium with
// the unpacked extension (apps/browser-extension/dist) and the built server (apps/server/dist) with the scripted fake
// model. The extension's settings page signs in the way the terminal app does (a code the person approves on the
// server's /link page), the browser becomes a device of the account, a server session written in the web app works in
// tabs of the browser's own, the side panel chats on the server, and removing the device signs the browser out.
// Docs: docs/design/extension-server-link.md.

import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { PASSWORD } from './desktop-app.ts';
import { call, tempConfigDir } from './fixtures.ts';
import { SERVER_URL, startServer, stopServer } from './server-mode.ts';

const EXTENSION_ID = 'ehblmofeglpkfcaejllehbbhhddchefk';
const extensionDir = resolve('apps/browser-extension/dist');
const shots = process.env.ATELIER_E2E_SHOTS;

const FORM = `<!doctype html><title>Atelier test form</title><h1>Order form</h1>
<label for="name">Name</label> <input id="name"><p id="echo">nothing yet</p>
<script>document.getElementById('name').addEventListener('input', (e) => { document.getElementById('echo').textContent = 'name=' + e.target.value; });</script>`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const chrome: any;

async function send(page: Page, text: string): Promise<void> {
  const box = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });
  await box.fill(text);
  await box.press('Enter');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });
}

test('the extension signs in to a server by itself, and the server’s sessions and its side panel work in this browser', async () => {
  test.setTimeout(240_000);
  test.skip(!existsSync(join(extensionDir, 'options.html')), 'Build the extension first: node apps/browser-extension/scripts/build.mjs');

  const pages = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(FORM);
  });
  await new Promise<void>((r) => pages.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(pages.address() as { port: number }).port}`;

  const dataDir = await tempConfigDir({ permissions: { defaultMode: 'acceptEdits' } });
  const server = await startServer(dataDir);
  const profile = await mkdtemp(join(tmpdir(), 'atelier-e2e-chromium-'));
  let context: BrowserContext | null = null;
  try {
    // No native messaging host: there is no desktop app on this computer.
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      ...(process.env.ATELIER_E2E_CHROMIUM ? { executablePath: process.env.ATELIER_E2E_CHROMIUM } : {}),
      headless: !process.env.ATELIER_SHOW_WINDOW,
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    expect(worker.url()).toBe(`chrome-extension://${EXTENSION_ID}/worker.js`);

    // ---- the settings page: sign in to the server
    const options = await context.newPage();
    options.on('pageerror', (e) => console.log('[options error]', e.message));
    await options.goto(`chrome-extension://${EXTENSION_ID}/options.html`);
    await expect(options.getByText('Not running, or not installed on this computer')).toBeVisible();
    await options.getByRole('textbox', { name: 'Server address' }).fill(SERVER_URL);
    const name = options.getByRole('textbox', { name: 'This browser’s name' });
    await expect(name).toHaveValue(/^Chromium on |^Chrome on /);
    await name.fill('Chrome on Test Laptop');
    const approvalOpens = context.waitForEvent('page');
    await options.getByRole('button', { name: 'Sign in', exact: true }).click();
    const code = (await options.locator('.font-mono').textContent({ timeout: 30_000 }))!.trim();
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    if (shots) await options.screenshot({ path: join(shots, 'options-code.png') });

    // The server's /link page in the same browser: the person signs in there and approves the same code.
    const web = await approvalOpens;
    await web.getByLabel('Username').fill('admin');
    await web.getByLabel('Password').fill(PASSWORD);
    await web.getByRole('button', { name: 'Sign in', exact: true }).click();
    // The code comes filled in; the person checks it against the settings page and goes on.
    await expect(web.getByRole('textbox', { name: 'Code' })).toHaveValue(code, { timeout: 30_000 });
    await web.getByRole('button', { name: 'Continue' }).click();
    await expect(web.getByRole('heading', { name: 'Sign in Atelier for Chrome (Chrome on Test Laptop)?' })).toBeVisible({ timeout: 30_000 });
    await expect(web.getByText(code)).toBeVisible();
    if (shots) await web.screenshot({ path: join(shots, 'link-approve.png') });
    await web.getByRole('button', { name: 'Approve' }).click();
    await expect(web.getByRole('heading', { name: 'Your browser is signed in' })).toBeVisible();

    // Signed in: the device link is up.
    await expect(options.getByText('Connected', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(options.getByText(SERVER_URL)).toBeVisible();
    if (shots) await options.screenshot({ path: join(shots, 'options-signed-in.png') });

    // ---- a device of the account, listed as the browser it is
    await web.goto(`${SERVER_URL}/#/?settings=account`);
    const settings = web.getByRole('dialog', { name: 'Settings' });
    const row = settings.getByRole('row', { name: /Chrome on Test Laptop/ });
    await expect(row).toContainText('Atelier for Chrome', { timeout: 30_000 });
    await expect(row).toContainText('Online');
    await expect(settings.getByRole('row', { name: /Atelier for Chrome on / }).first()).toBeVisible();
    if (shots) await row.locator('xpath=ancestor::table').screenshot({ path: join(shots, 'account-devices.png'), animations: 'disabled' });
    await settings.getByRole('button', { name: 'Close' }).click();

    // ---- a session written in the web app works in a tab of the browser's own
    await web.goto(`${SERVER_URL}/#/`);
    // For the person to find there: a tab that is only looked at closes with the reply.
    await send(web, call('Browser', { action: 'open', url: base, keep: true }));
    await expect.poll(() => context!.pages().some((p) => p.url().startsWith(base)), { timeout: 30_000 }).toBe(true);
    await expect(web.getByText(/Order form/).first()).toBeAttached({ timeout: 30_000 });
    const opened = context.pages().find((p) => p.url().startsWith(base))!;
    const openedId = await worker.evaluate(async (url: string) => (await chrome.tabs.query({ url: `${url}/*` }))[0]!.id!, base);
    // Grouped as the chat's tab, as with the desktop app.
    const group = await worker.evaluate(async (id: number) => (await chrome.tabs.get(id)).groupId as number, openedId);
    expect(group).toBeGreaterThanOrEqual(0);
    const ref = /\[(\d+)\] textbox "Name"/.exec((await web.getByText(/\[\d+\] textbox "Name"/).first().textContent()) ?? '')?.[1];
    expect(ref).toBeDefined();
    await send(web, call('Browser', { action: 'type', tab: openedId, ref: Number(ref), text: 'Ada' }));
    await expect(opened.locator('#echo')).toHaveText('name=Ada', { timeout: 30_000 });
    // The model can list the person's browsers: this one, signed in directly.
    await send(web, call('Browser', { action: 'browsers' }));
    await expect(web.getByText(/"Chrome on Test Laptop" \(signed in directly/).first()).toBeAttached({ timeout: 30_000 });

    // A chat from elsewhere works here: the toolbar button says so, and the settings page can stop it.
    await expect.poll(() => worker.evaluate(() => chrome.action.getBadgeText({})), { timeout: 15_000 }).toBe('1');
    expect(await worker.evaluate(() => chrome.action.getTitle({}))).toBe('Atelier: a chat from your other devices is working in this browser');
    await options.bringToFront();
    const here = options.getByRole('region', { name: 'Working here now' });
    await expect(here).toContainText('1 tab');
    if (shots) await options.screenshot({ path: join(shots, 'options-working-here.png') });
    await here.getByRole('button', { name: /^Stop / }).click();
    await expect(here).toHaveCount(0);
    await expect.poll(() => context!.pages().some((p) => p.url().startsWith(base)), { timeout: 15_000 }).toBe(false);
    expect(await worker.evaluate(() => chrome.action.getBadgeText({}))).toBe('');
    await web.bringToFront();
    await send(web, call('Browser', { action: 'open', url: `${base}/again` }));
    await expect(web.getByText(/The person stopped this chat from using this browser/).first()).toBeAttached({ timeout: 30_000 });
    expect(context.pages().some((p) => p.url().startsWith(`${base}/again`))).toBe(false);

    // ---- the side panel chats on the server (no app here), about a tab of the person's
    const mine = await context.newPage();
    await mine.goto(`${base}/mine`);
    const mineId = await worker.evaluate(async (url: string) => (await chrome.tabs.query({ url }))[0]!.id!, `${base}/mine`);
    const panel = await context.newPage();
    panel.on('pageerror', (e) => console.log('[panel error]', e.message));
    await panel.setViewportSize({ width: 400, height: 760 });
    await panel.goto(`chrome-extension://${EXTENSION_ID}/panel.html?tab=${mineId}`);
    await expect(panel.getByRole('textbox', { name: 'Message' })).toBeEditable({ timeout: 30_000 });
    await send(panel, call('Browser', { action: 'read', tab: mineId }));
    await expect(panel.getByText(/\[\d+\] textbox "Name"/).first()).toBeAttached({ timeout: 30_000 });
    // Minimal: a step is a line that doesn't open, and a reply shows no speed.
    await expect(panel.getByText(/^Read a page/).first()).toBeVisible();
    await expect(panel.getByRole('button', { name: /^Read a page/ })).toHaveCount(0);
    await expect(panel.getByText(/tok\/s/)).toHaveCount(0);
    // While it works: what it is doing, without time, tokens or context.
    const box = panel.getByRole('textbox', { name: 'Message', exact: true });
    await box.fill('slow');
    await box.press('Enter');
    const working = panel.getByRole('status').filter({ hasText: '…' }).first();
    await expect(working).toBeVisible({ timeout: 15_000 });
    if (shots) await panel.screenshot({ path: join(shots, 'panel-working.png') });
    await expect(working).not.toContainText(/tokens|context|\ds/);
    await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 60_000 });
    if (shots) await panel.screenshot({ path: join(shots, 'panel-done.png') });
    // The ⋯ menu says where it chats from: with no app, only the server; and the sign-in is one click away.
    await panel.getByRole('button', { name: 'More', exact: true }).click();
    await expect(panel.getByRole('menuitem', { name: 'This browser’s sign-in…' })).toBeVisible();
    await expect(panel.getByRole('menuitem', { name: 'Open on the server' })).toBeVisible();
    if (shots) await panel.screenshot({ path: join(shots, 'panel-on-server.png') });
    await panel.keyboard.press('Escape');

    // ---- removed from the account: signed out, its link closed, and the settings page asks to sign in again
    await web.bringToFront();
    await web.goto(`${SERVER_URL}/#/?settings=account`);
    await web.getByRole('button', { name: 'Remove Chrome on Test Laptop and sign it out' }).click();
    await expect(options.getByRole('textbox', { name: 'Server address' })).toBeVisible({ timeout: 30_000 });
    expect(await worker.evaluate(async () => (await chrome.storage.local.get('server')).server ?? null)).toBeNull();
  } finally {
    await context?.close();
    await stopServer(server);
    pages.close();
    await rm(dataDir, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
});
