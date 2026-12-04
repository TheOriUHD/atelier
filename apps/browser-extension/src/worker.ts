// Atelier for Chrome's service worker, and Atelier for Firefox's background script (the same code, built twice:
// scripts/build.mjs): connects to the desktop app through the native messaging host and runs its calls in tabs of
// Atelier's own. It never acts in the person's tabs: every page call checks the tab is one it opened.
//
// In Chrome, input goes through its debugger on that tab (trusted clicks and typing that work while the tab is in the
// background); Chrome shows its "started debugging this browser" bar while it is attached, and it is detached again
// after 20 idle seconds. Firefox has no debugger for extensions: there input happens inside the page (page-input.ts) and
// screenshots come from its own tabs.captureTab. Reading goes through a script in the page in both.
//
// Each chat's tabs are in a tab group of their own, named after the chat; they stay open after a reply and close when the
// chat is deleted (or when the model closes them). The tab a chat works in glows orange and shows, bottom left, what it is
// doing this moment (overlay.ts).
//
// The toolbar button opens Atelier's side panel (Chrome's side panel, Firefox's sidebar: panel.ts), the chat next to the
// page. Each open panel gets a connection of its own to the desktop app through the same native messaging connection
// (`panel` messages, packages/protocol/src/browser.ts). Sending from the panel shares the tab the person is looking at
// with that chat: the one exception to "never the person's tabs", made by the person, and undone when they start a new
// chat there, close the tab, or the chat is deleted. A shared tab is never closed or regrouped by Atelier.
//
// The extension can also sign in to an Atelier server by itself (options.html, server-link.ts): it is then a device of
// that account, and the server's sessions, written from any of the person's devices, work in this browser over its
// device link. Both connections can be up at once; each only sees the tabs of its own chats (`tabSource`). A side panel
// chats on one of them: the desktop app while it is there, else the server (the person can choose in the panel).

// The protocol's browser module alone, not the package index, so the worker doesn't carry the app's schemas.
import {
  BROWSER_HOST_NAME,
  BROWSER_PROTOCOL_VERSION,
  PANEL_BLOB_MAX,
  PANEL_BLOB_METHOD,
  type BrowserHostInfo,
  type BrowserMethods,
  type BrowserPanelEnvelope,
  type BrowserRequest,
  type BrowserSession,
  type BrowserTab,
  type BrowserTarget,
} from '../../../packages/protocol/src/browser.ts';
import { RPC_SOCKET_PATH } from '../../../packages/protocol/src/ws-auth.ts';
import type { PanelToWorker, WorkerToPanel } from './panel-link.ts';
import { createServerLink, extensionHello, signedProtocols, socketUrl, type ServerSignIn, type ServerState, type Source } from './server-link.ts';
import { parseChord, reachesTheBrowser } from './keys.ts';
import { hideOverlay, removeOverlay, showOverlay, type OverlayView } from './overlay.ts';
import { chooseOption, keepInThisTab, locate, selectAll, snapshot, type Snapshot } from './page.ts';
import { pageClick, pageInsertText, pagePress, pageScroll, viewportSize, type PageChord } from './page-input.ts';

/** The extension APIs: Firefox's `browser` (promises everywhere), else Chrome's `chrome`. */
const ext: typeof chrome = (globalThis as { browser?: typeof chrome }).browser ?? chrome;
/** Firefox (it alone has getBrowserInfo): input inside the page, screenshots with captureTab. */
const firefox = typeof ext.runtime.getBrowserInfo === 'function';

/** The group of tabs opened without a chat (by an app older than this extension). */
const GROUP_TITLE = 'Atelier';
/** With nothing running in the tab for this long after a step, the pill says "Thinking…" until the next step. */
const THINKING_AFTER = 700;
/** A chat's glow with no step for this long is taken away (the page's own timer does the same). */
const OVERLAY_STALE_MS = 10 * 60_000;
/** How long a page may take to load before a call returns anyway. */
const LOAD_TIMEOUT = 20_000;
/** The debugger is detached after this long without input, so Chrome's bar goes away between tasks. */
const DETACH_AFTER = 20_000;

// ---------------------------------------------------------------- the connection

let port: chrome.runtime.Port | null = null;
let retryIn = 1_000;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
/** The desktop app has said something on this connection (it is there, not only its host script starting). */
let appHeard = false;

/** This install, the same on both connections: the server offers a browser it reaches directly and through the app once. */
let installId: string | null = null;
const installIdReady = ext.storage.local.get('installId').then(async (stored) => {
  installId = typeof stored.installId === 'string' ? stored.installId : crypto.randomUUID();
  if (stored.installId !== installId) await ext.storage.local.set({ installId });
  return installId;
});

function connect(): void {
  if (port) return;
  if (!installId) return void installIdReady.then(connect);
  clearTimeout(retryTimer);
  try {
    port = ext.runtime.connectNative(BROWSER_HOST_NAME);
  } catch {
    port = null;
    return scheduleRetry();
  }
  const current = port;
  let used = false;
  current.onMessage.addListener((message) => {
    if (!appHeard) void ext.storage.session.set({ appState: { connected: true } }).catch(() => undefined);
    appHeard = true;
    if ((message as BrowserPanelEnvelope).panel) return fromApp((message as BrowserPanelEnvelope).panel);
    if ((message as BrowserHostInfo).host) return void heardHost((message as BrowserHostInfo).host);
    used = true;
    void answer(current, message as BrowserRequest);
  });
  current.onDisconnect.addListener(() => {
    // Read, so Chrome doesn't list "Native host has exited" as an error each time the app isn't running (it is expected:
    // the alarm tries again).
    void ext.runtime.lastError;
    if (port === current) port = null;
    if (appHeard) void ext.storage.session.set({ appState: { connected: false } }).catch(() => undefined);
    appHeard = false;
    // Panels chatting through the app: on the server now if this browser is signed in to one, else waiting for the app.
    for (const [id, panel] of panels) {
      if (panelOn.get(id) !== 'app') continue;
      if (signIn) void openPanelOn(id, 'server');
      else panel.postMessage({ state: 'offline' } satisfies WorkerToPanel);
    }
    // The desktop app that sent the calls quit or restarted: no chat is working in a tab any more. (A connection that
    // never came up, with the app closed, has nothing to end.)
    if (used) void endAllOverlays();
    scheduleRetry();
  });
  current.postMessage({ hello: { protocol: BROWSER_PROTOCOL_VERSION, extensionVersion: ext.runtime.getManifest().version, browser: browserName(), engine: firefox ? 'gecko' : 'chromium', input: firefox ? 'page' : 'trusted', installId } });
  retryIn = 1_000;
  // Panels open now that chat through the app (opened while it was away, or before a restart of it) get their connection.
  for (const id of panels.keys()) if (panelOn.get(id) === 'app') current.postMessage({ panel: { id, open: true } } satisfies BrowserPanelEnvelope);
  // Whether this browser is the one in use right now: with several connected, the app works in the one used last.
  void ext.windows
    .getLastFocused()
    .then((w) => w.focused && port === current && current.postMessage({ focus: true }))
    .catch(() => undefined);
}

ext.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== ext.windows.WINDOW_ID_NONE) port?.postMessage({ focus: true });
});

function scheduleRetry(): void {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, retryIn);
  retryIn = Math.min(retryIn * 2, 60_000);
}

function browserName(): string {
  if (firefox) {
    const version = /Firefox\/(\d+)/.exec(navigator.userAgent)?.[1];
    return version ? `Firefox ${version}` : 'Firefox';
  }
  const brands = navigator.userAgentData?.brands ?? [];
  const named = brands.find((b) => !/not.?a.?brand|chromium/i.test(b.brand)) ?? brands.find((b) => /chromium/i.test(b.brand));
  return named ? `${named.brand} ${named.version}` : 'Chromium';
}

async function answer(to: chrome.runtime.Port, request: BrowserRequest): Promise<void> {
  try {
    to.postMessage({ id: request.id, result: await run(request.method, request.params, 'app') });
  } catch (error) {
    to.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
}

/** One call from either connection; a call in a tab (not the overlay's own) counts as the step under way until it returns. */
async function run(method: BrowserRequest['method'], params: unknown, from: Source): Promise<unknown> {
  const tab = method.startsWith('overlay.') ? undefined : (params as { tab?: unknown } | undefined)?.tab;
  const inTab = typeof tab === 'number' ? tab : undefined;
  if (from === 'server') await refuseStopped(params);
  if (inTab !== undefined) running.set(inTab, (running.get(inTab) ?? 0) + 1);
  try {
    return await handle(method, params as never, from);
  } finally {
    if (from === 'server') showRemoteUse();
    if (inTab !== undefined) {
      const left = (running.get(inTab) ?? 1) - 1;
      if (left > 0) running.set(inTab, left);
      else {
        running.delete(inTab);
        thinkLater(inTab);
      }
    }
  }
}

// ---------------------------------------------------------------- Atelier's own tabs

/** Atelier's tabs, each with the chat it was opened for ('' when the app didn't say), and the tabs the person shared. */
const ours = new Map<number, string>();
/**
 * Which connection each of those tabs belongs to: the desktop app's (`app`, the default) or the server's this browser
 * signed in to (`server`). Each side only sees and uses its own chats' tabs.
 */
const tabSource = new Map<number, Source>();
/** The person's own tabs, shared with a chat from the side panel (also in `ours`, under that chat). */
const shared = new Set<number>();
/** Each chat's tab group, and the name it was given (a group the person renamed keeps their name). */
const groups = new Map<string, { id: number; title: string }>();
const remembered = ext.storage.session.get(['tabs', 'groups', 'shared', 'sources']).then((stored) => {
  for (const tab of (stored.shared as number[] | undefined) ?? []) shared.add(tab);
  for (const [tab, source] of (stored.sources as [number, Source][] | undefined) ?? []) tabSource.set(tab, source);
  // 0.1.0 kept the tab ids alone.
  for (const entry of (stored.tabs as (number | [number, string])[] | undefined) ?? []) {
    if (Array.isArray(entry)) ours.set(entry[0], entry[1]);
    else ours.set(entry, '');
  }
  for (const [session, group] of Object.entries((stored.groups as Record<string, { id: number; title: string }> | undefined) ?? {})) groups.set(session, group);
});
const save = () => ext.storage.session.set({ tabs: [...ours], groups: Object.fromEntries(groups), shared: [...shared], sources: [...tabSource] });
const sourceOf = (tab: number): Source => tabSource.get(tab) ?? 'app';

async function own(tab: number, source: Source): Promise<void> {
  await remembered;
  if (!ours.has(tab) || sourceOf(tab) !== source) throw new Error(`Tab ${tab} isn't one of Atelier's tabs: open a page with open first (the person's own tabs aren't used).`);
}

ext.tabs.onRemoved.addListener((tab) => {
  if (sourceOf(tab) === 'server') showRemoteUse();
  shared.delete(tab);
  if (panelGroups.delete(tab)) void savePanelGroups();
  tabSource.delete(tab);
  if (ours.delete(tab)) void save();
  void forgetPanelChat(tab);
  attached.delete(tab);
  running.delete(tab);
  clearTimeout(thinkingTimers.get(tab));
  thinkingTimers.delete(tab);
});

// Links that would open a tab open in the same one, from the first moment of every page in Atelier's tabs.
ext.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
  // Not in a tab the person shared: their links keep working the way they expect.
  if (frameId === 0 && ours.has(tabId) && !shared.has(tabId)) void keepLinksHere(tabId);
});

// A new page in a tab a chat works in gets the glow and the steps again (the old page took them with it).
ext.webNavigation.onDOMContentLoaded.addListener(({ tabId, frameId }) => {
  if (frameId !== 0) return;
  for (const overlay of overlays.values()) if (overlay.tab === tabId && overlay.view.state !== 'done') void paint(overlay);
});

async function keepLinksHere(tab: number): Promise<void> {
  await ext.scripting.executeScript({ target: { tabId: tab }, func: keepInThisTab, world: 'MAIN', injectImmediately: true }).catch(() => undefined);
}

/** A chat's name as its group's title: on one line, and short enough for the tab strip. */
function groupTitle(title: string): string {
  const line = title.replace(/\s+/g, ' ').trim() || GROUP_TITLE;
  return line.length > 40 ? `${line.slice(0, 39).trimEnd()}…` : line;
}

/** The chat's tab group, while it still exists. */
async function sessionGroup(session: string): Promise<chrome.tabGroups.TabGroup | null> {
  const known = groups.get(session);
  if (!known) return null;
  try {
    return await ext.tabGroups.get(known.id);
  } catch {
    groups.delete(session);
    return null;
  }
}

/** Puts a new tab in its chat's group (made, orange and collapsed, in the tab's window when there is none there yet). */
async function intoGroup(tab: chrome.tabs.Tab, session?: BrowserSession): Promise<void> {
  if (!session) {
    const [group] = await ext.tabGroups.query({ title: GROUP_TITLE, windowId: tab.windowId });
    const groupId = await ext.tabs.group(group ? { tabIds: tab.id!, groupId: group.id } : { tabIds: tab.id!, createProperties: { windowId: tab.windowId } });
    if (!group) await ext.tabGroups.update(groupId, { title: GROUP_TITLE, color: 'orange', collapsed: true });
    return;
  }
  const group = await sessionGroup(session.id);
  if (group && group.windowId === tab.windowId) {
    await ext.tabs.group({ tabIds: tab.id!, groupId: group.id });
    return void (await retitle(session));
  }
  const groupId = await ext.tabs.group({ tabIds: tab.id!, createProperties: { windowId: tab.windowId } });
  const title = groupTitle(session.title);
  groups.set(session.id, { id: groupId, title });
  await save();
  await ext.tabGroups.update(groupId, { title, color: 'orange', collapsed: true });
}

/** The chat got its name (titles come after the first reply) or a new one: its group follows, unless the person renamed it. */
async function retitle(session: BrowserSession): Promise<void> {
  const known = groups.get(session.id);
  const title = groupTitle(session.title);
  if (!known || known.title === title) return;
  const group = await sessionGroup(session.id);
  if (!group) return;
  if (group.title === known.title) await ext.tabGroups.update(group.id, { title });
  groups.set(session.id, { id: group.id, title });
  await save();
}

// ---------------------------------------------------------------- the glow and the step

interface Overlay {
  session: string;
  /** The tab the chat works in now: the only one that glows. */
  tab: number;
  view: OverlayView;
  at: number;
}

/** Each working chat's overlay, by chat. */
const overlays = new Map<string, Overlay>();
/** Calls under way in each tab. */
const running = new Map<number, number>();
const thinkingTimers = new Map<number, ReturnType<typeof setTimeout>>();

async function paint(overlay: Overlay): Promise<void> {
  await ext.scripting.executeScript({ target: { tabId: overlay.tab }, func: showOverlay, args: [overlay.view] }).catch(() => undefined);
}

async function unpaint(tab: number): Promise<void> {
  await ext.scripting.executeScript({ target: { tabId: tab }, func: removeOverlay }).catch(() => undefined);
}

/** A step as the pill shows it: one line, not too long. */
const stepText = (step: string) => {
  const line = step.replace(/\s+/g, ' ').trim() || 'Working…';
  return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line;
};

/**
 * Once the tab has had nothing running for a moment, the step is over and the model is deciding what comes next: the
 * pill says so until the next step, rather than showing a step that has ended.
 */
function thinkLater(tab: number, after = THINKING_AFTER): void {
  clearTimeout(thinkingTimers.get(tab));
  const overlay = [...overlays.values()].find((o) => o.tab === tab && o.view.state === 'working');
  if (!overlay) return;
  const step = overlay.view;
  thinkingTimers.set(
    tab,
    setTimeout(() => {
      thinkingTimers.delete(tab);
      if (running.get(tab) || overlays.get(overlay.session) !== overlay || overlay.view !== step) return;
      overlay.view = { ...step, state: 'thinking' };
      void paint(overlay);
    }, after),
  );
}

async function endAllOverlays(): Promise<void> {
  const all = [...overlays.values()];
  overlays.clear();
  for (const overlay of all) {
    overlay.view = { ...overlay.view, state: 'done' };
    await paint(overlay);
  }
}

/** Glows that nothing has updated for a while go (a turn that ended without telling the extension). */
async function sweepOverlays(): Promise<void> {
  const now = Date.now();
  for (const [session, overlay] of overlays) {
    if (now - overlay.at < OVERLAY_STALE_MS) continue;
    overlays.delete(session);
    overlay.view = { ...overlay.view, state: 'done' };
    await paint(overlay);
  }
}

/**
 * Until the tab's page has loaded. `leaving` is the address it is moving away from (a new tab's about:blank, which Firefox
 * reports as loaded before the page it opens has started): that one being complete doesn't count.
 */
function waitLoaded(tab: number, timeout = LOAD_TIMEOUT, leaving = 'about:blank'): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      ext.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const loaded = (t: { status?: string; url?: string }) => t.status === 'complete' && (t.url ?? '') !== leaving;
    const listener = (id: number, change: { status?: string }, t: chrome.tabs.Tab) => {
      if (id === tab && change.status === 'complete' && loaded(t)) done();
    };
    const timer = setTimeout(done, timeout);
    ext.tabs.onUpdated.addListener(listener);
    void ext.tabs.get(tab).then((t) => loaded(t) && done(), done);
  });
}

async function describe(tab: number): Promise<BrowserTab> {
  const t = await ext.tabs.get(tab);
  return { tab, url: t.url ?? t.pendingUrl ?? '', title: t.title ?? '' };
}

/** After an action: a moment for the page to react, then the load it started, if any. */
async function settle(tab: number): Promise<BrowserTab> {
  await new Promise((r) => setTimeout(r, 250));
  if ((await ext.tabs.get(tab)).status === 'loading') await waitLoaded(tab, 10_000);
  return describe(tab);
}

async function inPage<A extends unknown[], R>(tab: number, func: (...args: A) => R, args: A): Promise<Awaited<R>> {
  const [first] = await ext.scripting.executeScript({ target: { tabId: tab }, func, args });
  return first?.result as Awaited<R>;
}

// ---------------------------------------------------------------- the debugger

const attached = new Set<number>();
const stoppedByPerson = new Set<number>();
const idleTimers = new Map<number, ReturnType<typeof setTimeout>>();

if (!firefox) {
  ext.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId === undefined) return;
    attached.delete(source.tabId);
    if (reason === 'canceled_by_user') stoppedByPerson.add(source.tabId);
  });
}

async function attach(tab: number): Promise<void> {
  try {
    await ext.debugger.attach({ tabId: tab }, '1.3');
  } catch (error) {
    // Still attached from before (a restarted worker forgot it): use it.
    if (!/already attached/i.test(String((error as Error)?.message ?? error))) throw error;
  }
  attached.add(tab);
  // A tab in the background isn't focused: without this, clicks and typing in it are dropped.
  await ext.debugger.sendCommand({ tabId: tab }, 'Emulation.setFocusEmulationEnabled', { enabled: true });
}

/** Detaching on its own doesn't fire onDetach: forget the tab here, or the next call goes to a debugger that is gone. */
function detachLater(tab: number): void {
  clearTimeout(idleTimers.get(tab));
  idleTimers.set(
    tab,
    setTimeout(() => {
      idleTimers.delete(tab);
      attached.delete(tab);
      void ext.debugger.detach({ tabId: tab }).catch(() => undefined);
    }, DETACH_AFTER),
  );
}

async function cdp(tab: number, method: string, params: object = {}): Promise<unknown> {
  if (stoppedByPerson.has(tab)) throw new Error('The person stopped Atelier in this tab (Cancel on Chrome’s debugging bar): ask them before going on.');
  if (!attached.has(tab)) await attach(tab);
  detachLater(tab);
  try {
    return await ext.debugger.sendCommand({ tabId: tab }, method, params);
  } catch (error) {
    // Detached under us (Chrome dropped it, a page crash, an idle detach racing this call): attach again once and retry.
    if (!/not attached/i.test(String((error as Error)?.message ?? error)) || stoppedByPerson.has(tab)) throw error;
    attached.delete(tab);
    await attach(tab);
    return ext.debugger.sendCommand({ tabId: tab }, method, params);
  }
}

async function pointOf(target: BrowserTarget): Promise<{ x: number; y: number }> {
  if (target.ref !== undefined) {
    const point = await inPage(target.tab, locate, [target.ref]);
    if (!point) throw new Error(`Element ${target.ref} isn't on the page any more: read the page again.`);
    return point;
  }
  if (target.x !== undefined && target.y !== undefined) return { x: target.x, y: target.y };
  throw new Error('Name an element (ref) or a point (x and y).');
}

async function click(target: BrowserTarget, count = 1): Promise<BrowserTab> {
  if (firefox) {
    if (target.ref === undefined && (target.x === undefined || target.y === undefined)) throw new Error('Name an element (ref) or a point (x and y).');
    const at = await inPage(target.tab, pageClick, [{ ...(target.ref !== undefined ? { ref: target.ref } : { x: target.x!, y: target.y! }), count }]);
    if (!at) throw new Error(target.ref !== undefined ? `Element ${target.ref} isn't on the page any more: read the page again.` : `Nothing is at ${target.x}, ${target.y}.`);
    return settle(target.tab);
  }
  const { x, y } = await pointOf(target);
  await cdp(target.tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (let n = 1; n <= count; n++) {
    await cdp(target.tab, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: n });
    await cdp(target.tab, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: n });
  }
  return settle(target.tab);
}

async function press(tab: number, keys: string[]): Promise<void> {
  const chord = parseChord(keys);
  if (reachesTheBrowser(chord)) throw new Error(`${keys.join('+')} would reach the browser itself (a tab, a window, the address bar), not the page: use open, navigate or close instead.`);
  const { key, modifiers } = chord;
  if (firefox) {
    const pageChord: PageChord = { key: key.key, code: key.code, keyCode: key.windowsVirtualKeyCode, ...(key.text ? { text: key.text } : {}), alt: !!(modifiers & 1), ctrl: !!(modifiers & 2), meta: !!(modifiers & 4), shift: !!(modifiers & 8) };
    await inPage(tab, pagePress, [pageChord]);
    return;
  }
  const base = { modifiers, key: key.key, code: key.code, windowsVirtualKeyCode: key.windowsVirtualKeyCode, nativeVirtualKeyCode: key.windowsVirtualKeyCode };
  await cdp(tab, 'Input.dispatchKeyEvent', { ...base, type: key.text ? 'keyDown' : 'rawKeyDown', ...(key.text ? { text: key.text, unmodifiedText: key.text } : {}) });
  await cdp(tab, 'Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

// ---------------------------------------------------------------- the calls

type Params<M extends keyof BrowserMethods> = BrowserMethods[M]['params'];
type Result<M extends keyof BrowserMethods> = BrowserMethods[M]['result'];

const READ_DEFAULTS = { maxChars: 6_000, maxElements: 120 };

async function handle<M extends keyof BrowserMethods>(method: M, params: Params<M>, from: Source): Promise<Result<M>> {
  const call = calls[method] as ((params: Params<M>, from: Source) => Promise<Result<M>>) | undefined;
  if (!call) throw new Error(`Atelier for ${firefox ? 'Firefox' : 'Chrome'} doesn't know "${String(method)}": update it.`);
  return call(params, from);
}

const calls: { [M in keyof BrowserMethods]: (params: Params<M>, from: Source) => Promise<Result<M>> } = {
  status: async () => ({ connected: true, browser: browserName(), extensionVersion: ext.runtime.getManifest().version }),

  'tabs.open': async ({ url, session }, source) => {
    await remembered;
    // A chat's tabs stay together: a new one opens in the window its group is in.
    const group = session ? await sessionGroup(session.id) : null;
    const created = await ext.tabs.create({ url, active: false, ...(group ? { windowId: group.windowId } : {}) });
    ours.set(created.id!, session?.id ?? '');
    tabSource.set(created.id!, source);
    await save();
    await intoGroup(created, session).catch(() => undefined);
    await waitLoaded(created.id!, LOAD_TIMEOUT, url === 'about:blank' ? '' : 'about:blank');
    await keepLinksHere(created.id!);
    return describe(created.id!);
  },

  'tabs.list': async ({ session } = {}, source) => {
    await remembered;
    const tabs: BrowserTab[] = [];
    for (const [id, owner] of [...ours]) {
      if ((session !== undefined && owner !== session) || sourceOf(id) !== source) continue;
      try {
        const t = await ext.tabs.get(id);
        if (shared.has(id)) {
          tabs.push({ ...(await describe(id)), shared: true });
          continue;
        }
        const group = t.groupId >= 0 ? await ext.tabGroups.get(t.groupId).then((g) => g.title, () => undefined) : undefined;
        tabs.push({ ...(await describe(id)), ...(group ? { group } : {}) });
      } catch {
        ours.delete(id);
      }
    }
    await save();
    return { tabs };
  },

  'tabs.close': async ({ tab }, source) => {
    await own(tab, source);
    if (shared.has(tab)) throw new Error(`Tab ${tab} is the person's own tab, shared from Atelier's side panel: it stays open.`);
    await ext.tabs.remove(tab);
    ours.delete(tab);
    tabSource.delete(tab);
    await save();
    return {};
  },

  'tabs.closeSession': async ({ session }, source) => {
    await remembered;
    const all = [...ours].filter(([id, owner]) => owner === session && sourceOf(id) === source).map(([id]) => id);
    // The person's own tabs aren't closed: they stop being shared, and their panel starts a new chat.
    const theirs = all.filter((id) => shared.has(id));
    const tabs = all.filter((id) => !shared.has(id));
    const overlay = overlays.get(session);
    overlays.delete(session);
    groups.delete(session);
    for (const id of all) ours.delete(id);
    for (const id of theirs) {
      shared.delete(id);
      await forgetPanelChat(id);
    }
    if (overlay && theirs.includes(overlay.tab)) await unpaint(overlay.tab);
    await save();
    let closed = 0;
    for (const id of tabs) {
      try {
        await ext.tabs.remove(id);
        closed++;
      } catch {
        // Closed already.
      }
    }
    return { closed };
  },

  'tabs.rename': async ({ session }) => {
    await remembered;
    await retitle(session);
    return {};
  },

  'overlay.step': async ({ session, tab, step }, source) => {
    await own(tab, source);
    const previous = overlays.get(session.id);
    const overlay: Overlay = { session: session.id, tab, at: Date.now(), view: { step: stepText(step), state: 'working' } };
    overlays.set(session.id, overlay);
    // The chat moved on to another of its tabs: the one before stops glowing.
    if (previous && previous.tab !== tab) await unpaint(previous.tab);
    await paint(overlay);
    // The step's own call normally comes right after and keeps it showing while it runs; if it came first (or there is
    // none), the pill moves on to "Thinking…" a little later than usual.
    if (!running.get(tab)) thinkLater(tab, THINKING_AFTER * 2);
    await retitle(session).catch(() => undefined);
    return {};
  },

  'overlay.end': async ({ session, state }) => {
    const overlay = overlays.get(session);
    if (!overlay) return {};
    overlay.view = { ...overlay.view, state };
    overlay.at = Date.now();
    if (state === 'done') overlays.delete(session);
    await paint(overlay);
    return {};
  },

  'page.navigate': async ({ tab, url }, source) => {
    await own(tab, source);
    await ext.tabs.update(tab, { url });
    await new Promise((r) => setTimeout(r, 100));
    await waitLoaded(tab);
    return describe(tab);
  },

  'page.back': async ({ tab }, source) => {
    await own(tab, source);
    await ext.tabs.goBack(tab);
    await new Promise((r) => setTimeout(r, 100));
    await waitLoaded(tab);
    return describe(tab);
  },

  'page.read': async ({ tab, text = true, elements = true, maxChars, maxElements, from }, source) => {
    await own(tab, source);
    const page: Snapshot = await inPage(tab, snapshot, [{ text, elements, maxChars: maxChars ?? READ_DEFAULTS.maxChars, maxElements: maxElements ?? READ_DEFAULTS.maxElements, from }]);
    return { tab, ...page };
  },

  'page.find': async ({ tab, query, maxElements }, source) => {
    await own(tab, source);
    const page: Snapshot = await inPage(tab, snapshot, [{ text: false, elements: true, maxChars: 0, maxElements: maxElements ?? 40, query }]);
    return { tab, ...page };
  },

  'page.click': async (params, source) => {
    await own(params.tab, source);
    return click(params, params.count ?? 1);
  },

  'page.type': async ({ text, replace, submit, ...target }, source) => {
    await own(target.tab, source);
    const hasTarget = target.ref !== undefined || (target.x !== undefined && target.y !== undefined);
    if (hasTarget) await click(target);
    if (replace) await inPage(target.tab, selectAll, [target.ref ?? null]);
    if (firefox) {
      if (!(await inPage(target.tab, pageInsertText, [text, target.ref ?? null]))) throw new Error('Nothing to type into: click a field first (or name it with ref).');
    } else await cdp(target.tab, 'Input.insertText', { text });
    if (submit) await press(target.tab, ['Enter']);
    return settle(target.tab);
  },

  'page.key': async ({ tab, keys }, source) => {
    await own(tab, source);
    await press(tab, keys);
    return settle(tab);
  },

  'page.scroll': async ({ dy, ...target }, source) => {
    await own(target.tab, source);
    if (firefox) {
      await inPage(target.tab, pageScroll, [{ ...(target.ref !== undefined ? { ref: target.ref } : {}), ...(target.x !== undefined && target.y !== undefined ? { x: target.x, y: target.y } : {}), dy }]);
      return settle(target.tab);
    }
    const point =
      target.ref !== undefined || target.x !== undefined
        ? await pointOf(target)
        : await inPage(target.tab, () => ({ x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2) }), []);
    await cdp(target.tab, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: dy });
    return settle(target.tab);
  },

  'page.select': async ({ option, ...target }, source) => {
    await own(target.tab, source);
    if (target.ref === undefined) throw new Error('Name the list (ref) to choose from.');
    const chosen = await inPage(target.tab, chooseOption, [target.ref, option]);
    if (chosen === null) throw new Error(`Element ${target.ref} isn't a list with an option "${option}": read the page again.`);
    return settle(target.tab);
  },

  'page.screenshot': async ({ tab, maxWidth = 1280 }, source) => {
    await own(tab, source);
    if (firefox) return firefoxScreenshot(tab, maxWidth);
    const metrics = (await cdp(tab, 'Page.getLayoutMetrics')) as { cssVisualViewport: { pageX: number; pageY: number; clientWidth: number; clientHeight: number } };
    const view = metrics.cssVisualViewport;
    const scale = Math.min(1, maxWidth / view.clientWidth);
    // The glow and the pill aren't part of the page: the model sees it without them.
    await ext.scripting.executeScript({ target: { tabId: tab }, func: hideOverlay, args: [true] }).catch(() => undefined);
    let shot: { data: string };
    try {
      shot = (await cdp(tab, 'Page.captureScreenshot', {
        format: 'jpeg',
        quality: 70,
        clip: { x: view.pageX, y: view.pageY, width: view.clientWidth, height: view.clientHeight, scale },
      })) as { data: string };
    } finally {
      await ext.scripting.executeScript({ target: { tabId: tab }, func: hideOverlay, args: [false] }).catch(() => undefined);
    }
    const page = await describe(tab);
    return { data: shot.data, width: Math.round(view.clientWidth * scale), height: Math.round(view.clientHeight * scale), ...page };
  },
};

/** Firefox: what the tab shows, from its own captureTab (a background tab too), without the glow and the pill. */
async function firefoxScreenshot(tab: number, maxWidth: number): Promise<Result<'page.screenshot'>> {
  const capture = ext.tabs.captureTab;
  if (!capture) throw new Error('This browser can’t take a picture of a tab: read the page instead.');
  const view = await inPage(tab, viewportSize, []);
  const scale = Math.min(1, maxWidth / Math.max(1, view.width));
  await ext.scripting.executeScript({ target: { tabId: tab }, func: hideOverlay, args: [true] }).catch(() => undefined);
  let url: string;
  try {
    url = await capture(tab, { format: 'jpeg', quality: 70, scale });
  } finally {
    await ext.scripting.executeScript({ target: { tabId: tab }, func: hideOverlay, args: [false] }).catch(() => undefined);
  }
  const page = await describe(tab);
  return { data: url.slice(url.indexOf(',') + 1), width: Math.round(view.width * scale), height: Math.round(view.height * scale), ...page };
}

// ---------------------------------------------------------------- the server this browser signed in to

/** The sign-in, from the extension's local storage (written by the settings page, options.html). */
let signIn: ServerSignIn | null = null;
/** The computer this browser is on, as the desktop app there said (BrowserHostInfo). */
let host: BrowserHostInfo['host'] | null = null;

const OS: Record<string, string> = { mac: 'darwin', win: 'win32', linux: 'linux', cros: 'chromeos', android: 'android', openbsd: 'openbsd' };

const serverLink = createServerLink({
  openSocket: (url, protocols) => new WebSocket(url, protocols) as never,
  hello: async () =>
    extensionHello({
      version: ext.runtime.getManifest().version,
      os: OS[(await ext.runtime.getPlatformInfo()).os] ?? 'unknown',
      installId: installId ?? (await installIdReady),
      firefox,
      hostDeviceId: host?.deviceId,
      remote: signIn?.remote ?? true,
    }),
  call: (method, params) => run(method as BrowserRequest['method'], params, 'server'),
  // An extension API call on every ping keeps the worker (Firefox's background page) from being suspended.
  keepAlive: () => void ext.runtime.getPlatformInfo().catch(() => undefined),
  onState: (state) => void reportServer(state),
  onRefused: () => void forgetSignIn(),
});

async function reportServer(state: ServerState): Promise<void> {
  await ext.storage.session.set({ serverState: state }).catch(() => undefined);
}

async function forgetSignIn(): Promise<void> {
  const stored = await ext.storage.local.get('server');
  if ((stored.server as ServerSignIn | undefined)?.token === signIn?.token) await ext.storage.local.set({ server: null });
  signIn = null;
}

function useSignIn(next: unknown): void {
  const valid = next && typeof next === 'object' && typeof (next as ServerSignIn).url === 'string' && typeof (next as ServerSignIn).token === 'string' ? (next as ServerSignIn) : null;
  const before = signIn;
  signIn = valid;
  serverLink.use(valid, firefox);
  if (valid && before && valid.remote !== before.remote && valid.token === before.token) serverLink.sayHello();
  // Signed out: panels chatting on the server go to the app.
  if (!valid) for (const id of panels.keys()) if (panelOn.get(id) === 'server') void openPanelOn(id, 'app');
}

const signInLoaded = ext.storage.local.get(['server', 'host']).then((stored) => {
  host = (stored.host as BrowserHostInfo['host'] | undefined) ?? null;
  useSignIn(stored.server);
});
ext.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'server' in changes) useSignIn(changes.server?.newValue);
});

/** The desktop app on this computer said what it is: kept (the settings page names the browser after it) and told to the server. */
async function heardHost(said: BrowserHostInfo['host']): Promise<void> {
  if (typeof said?.deviceId !== 'string' || typeof said.computer !== 'string') return;
  const changed = host?.deviceId !== said.deviceId;
  host = { deviceId: said.deviceId, computer: said.computer.slice(0, 80), server: typeof said.server === 'string' ? said.server : null };
  await ext.storage.local.set({ host });
  if (changed) serverLink.sayHello();
}

/** A stored file for a panel chatting on the server: from its /api/blobs with this browser's sign-in. */
async function serverBlob(request: { id?: unknown; params?: unknown }): Promise<object> {
  const id = request.id ?? null;
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  const sha = (request.params as { sha256?: unknown } | undefined)?.sha256;
  if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha)) return fail(-32602, 'A stored file is named by its sha256.');
  if (!signIn) return fail(-32004, 'This browser isn’t signed in to the server.');
  try {
    const response = await fetch(`${signIn.url}/api/blobs/${sha}`, { headers: { Authorization: `Bearer ${signIn.token}` }, credentials: 'omit' });
    if (!response.ok) return fail(-32004, 'That file isn’t stored here.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > PANEL_BLOB_MAX) return fail(-32005, 'That file is too large to show in the browser: open the chat in Atelier.');
    let binary = '';
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return { jsonrpc: '2.0', id, result: { mime: response.headers.get('content-type') ?? 'application/octet-stream', dataBase64: btoa(binary) } };
  } catch {
    return fail(-32004, 'Can’t reach the server for that file.');
  }
}

// ---------------------------------------------------------------- sessions from the person's other devices

/**
 * The server's chats working in this browser that aren't this browser's own side panel chats (written on the person's
 * phone or another computer): the toolbar button shows how many, and the settings page lists them with **Stop**, which
 * closes their tabs and refuses their calls until the browser closes (`stoppedSessions`, session storage).
 */
const stopped = new Set<string>();
const stoppedLoaded = ext.storage.session.get('stoppedSessions').then((stored) => {
  for (const session of (stored.stoppedSessions as string[] | undefined) ?? []) stopped.add(session);
});

/** The chat a call of the server's is for: named in it (`session`), or the chat whose tab it acts in. */
function sessionOfCall(params: unknown): string | null {
  const p = (params ?? {}) as { session?: unknown; tab?: unknown };
  if (typeof p.session === 'string') return p.session;
  if (p.session && typeof p.session === 'object' && typeof (p.session as { id?: unknown }).id === 'string') return (p.session as { id: string }).id;
  return typeof p.tab === 'number' ? ours.get(p.tab) || null : null;
}

async function refuseStopped(params: unknown): Promise<void> {
  await Promise.all([remembered, stoppedLoaded]);
  const session = sessionOfCall(params);
  if (session && stopped.has(session))
    throw new Error(
      `The person stopped this chat from using this browser (in ${firefox ? 'Atelier for Firefox' : 'Atelier for Chrome'}’s settings). Don’t use it again unless they ask: name another of their browsers with \`browser\`, or tell them.`,
    );
}

interface RemoteUse {
  session: string;
  title: string;
  tabs: number;
}

async function remoteUse(): Promise<RemoteUse[]> {
  await remembered;
  const mine = new Set(Object.values(await panelChats()));
  const tabs = new Map<string, number>();
  for (const [tab, session] of ours) if (session && sourceOf(tab) === 'server' && !shared.has(tab) && !mine.has(session)) tabs.set(session, (tabs.get(session) ?? 0) + 1);
  return [...tabs].map(([session, count]) => ({ session, title: groups.get(session)?.title || 'A chat', tabs: count }));
}

let remoteShown = '';
let remoteTimer: ReturnType<typeof setTimeout> | undefined;
/** The toolbar button and the settings page say which chats from elsewhere work here (soon after a change). */
function showRemoteUse(): void {
  clearTimeout(remoteTimer);
  remoteTimer = setTimeout(() => {
    void remoteUse().then(async (list) => {
      const key = JSON.stringify(list);
      if (key === remoteShown) return;
      remoteShown = key;
      await ext.storage.session.set({ remoteUse: list }).catch(() => undefined);
      const n = list.length;
      await ext.action.setBadgeText({ text: n ? String(n) : '' }).catch(() => undefined);
      if (n) await ext.action.setBadgeBackgroundColor({ color: '#D97757' }).catch(() => undefined);
      const title = n ? `Atelier: ${n === 1 ? 'a chat' : `${n} chats`} from your other devices ${n === 1 ? 'is' : 'are'} working in this browser` : (ext.runtime.getManifest().action?.default_title ?? 'Open Atelier');
      await ext.action.setTitle({ title }).catch(() => undefined);
    });
  }, 300);
}

/** **Stop** on the settings page: those chats' tabs close, and their calls are refused from now on. */
async function stopRemote(sessions: string[]): Promise<void> {
  await Promise.all([remembered, stoppedLoaded]);
  for (const session of sessions) stopped.add(session);
  await ext.storage.session.set({ stoppedSessions: [...stopped], stopRemote: null }).catch(() => undefined);
  const closing = [...ours].filter(([tab, session]) => sessions.includes(session) && sourceOf(tab) === 'server' && !shared.has(tab)).map(([tab]) => tab);
  if (closing.length) await ext.tabs.remove(closing).catch(() => undefined);
  showRemoteUse();
}

ext.storage.onChanged.addListener((changes, area) => {
  const asked = changes.stopRemote?.newValue;
  if (area === 'session' && Array.isArray(asked) && asked.every((s) => typeof s === 'string')) void stopRemote(asked as string[]);
  // A side panel took up a chat (or let it go): its tabs count as this browser's own then.
  if (area === 'session' && PANEL_CHATS in changes) showRemoteUse();
});
void remembered.then(showRemoteUse);

// ---------------------------------------------------------------- the side panel

/** The side panels open now, by the id their connection to the app has. */
const panels = new Map<string, chrome.runtime.Port>();
/** Which connection each panel chats on, and its socket when that is the server. */
const panelOn = new Map<string, Source>();
const panelSockets = new Map<string, WebSocket>();
const panelRetry = new Map<string, ReturnType<typeof setTimeout>>();

/** The connections a panel can chat on now: the app while it is there, the server while this browser is signed in. */
const panelChoices = (): Source[] => [...(port ? (['app'] as const) : []), ...(signIn ? (['server'] as const) : [])];

/** Where a new panel chats: the person's choice if it is there, else the desktop app if it is, else the server. */
async function panelSource(): Promise<Source> {
  await signInLoaded;
  const chosen = (await ext.storage.local.get('chatsOn')).chatsOn;
  if (chosen === 'server' && signIn) return 'server';
  if (!signIn) return 'app';
  if (chosen === 'app' && port) return 'app';
  // The app connection may still be starting: a moment for it to say something.
  for (let i = 0; i < 10 && port && !appHeard; i++) await new Promise((r) => setTimeout(r, 100));
  return port && appHeard ? 'app' : 'server';
}

/** Opens the panel's connection on `source`, ending the one it had. */
async function openPanelOn(id: string, source: Source): Promise<void> {
  const panel = panels.get(id);
  if (!panel) return;
  const before = panelOn.get(id);
  panelOn.set(id, source);
  clearTimeout(panelRetry.get(id));
  panelSockets.get(id)?.close(1000);
  panelSockets.delete(id);
  partial.delete(id);
  if (before === 'app' && source !== 'app') port?.postMessage({ panel: { id, close: true } } satisfies BrowserPanelEnvelope);
  // The tab's chat was the other side's: the panel starts anew there, and the tab is no longer shared with it.
  const tab = showing.get(id);
  if (before && before !== source && tab !== undefined) {
    await forgetPanelChat(tab);
    if (shared.has(tab)) {
      shared.delete(tab);
      ours.delete(tab);
      tabSource.delete(tab);
      await save();
    }
  }
  if (source === 'app') {
    if (port) port.postMessage({ panel: { id, open: true } } satisfies BrowserPanelEnvelope);
    else {
      panel.postMessage({ state: 'offline' } satisfies WorkerToPanel);
      retryIn = 1_000;
      connect();
    }
    return;
  }
  const using = signIn;
  if (!using) return void panel.postMessage({ state: 'closed', problem: 'This browser isn’t signed in to a server: sign in in Atelier’s settings for this extension.' } satisfies WorkerToPanel);
  let socket: WebSocket;
  try {
    socket = new WebSocket(socketUrl(using.url, RPC_SOCKET_PATH), signedProtocols(using, firefox));
  } catch {
    return void panel.postMessage({ state: 'offline' } satisfies WorkerToPanel);
  }
  panelSockets.set(id, socket);
  socket.onopen = () => {
    if (panelSockets.get(id) !== socket) return;
    // The server serves its own artifact pages, as it does to the web app.
    panel.postMessage({ state: 'open', artifacts: `${using.url}/`, on: 'server', choices: panelChoices() } satisfies WorkerToPanel);
  };
  socket.onmessage = (event) => {
    if (panelSockets.get(id) !== socket || typeof event.data !== 'string') return;
    try {
      panel.postMessage({ rpc: JSON.parse(event.data) } satisfies WorkerToPanel);
    } catch {
      // Not JSON: not a message.
    }
  };
  socket.onclose = () => {
    if (panelSockets.get(id) !== socket) return;
    panelSockets.delete(id);
    if (!panels.has(id) || panelOn.get(id) !== 'server') return;
    panel.postMessage({ state: 'offline' } satisfies WorkerToPanel);
    // Again in a moment, on the app if it is there now and the person didn't choose the server.
    panelRetry.set(
      id,
      setTimeout(() => void panelSource().then((next) => (panels.has(id) ? openPanelOn(id, next) : undefined)), 3_000),
    );
  };
}

/** A message from a panel for its chat's backend. */
function fromPanel(id: string, rpc: unknown): void {
  const panel = panels.get(id);
  if (!panel) return;
  if (panelOn.get(id) === 'server') {
    const socket = panelSockets.get(id);
    if (!socket || socket.readyState !== WebSocket.OPEN) return void panel.postMessage({ state: 'offline' } satisfies WorkerToPanel);
    const asked = rpc as { method?: unknown } | null;
    if (asked && typeof asked === 'object' && asked.method === PANEL_BLOB_METHOD) {
      void serverBlob(asked as { id?: unknown; params?: unknown }).then((answer) => panels.get(id) === panel && panel.postMessage({ rpc: answer } satisfies WorkerToPanel));
      return;
    }
    socket.send(JSON.stringify(rpc));
    return;
  }
  if (port) port.postMessage({ panel: { id, message: rpc } } satisfies BrowserPanelEnvelope);
  else panel.postMessage({ state: 'offline' } satisfies WorkerToPanel);
}
/** Which chat each tab's panel shows (the tab's id as a string), kept for the browser session. */
const PANEL_CHATS = 'panelChats';

async function panelChats(): Promise<Record<string, string>> {
  return ((await ext.storage.session.get(PANEL_CHATS))[PANEL_CHATS] as Record<string, string> | undefined) ?? {};
}

async function forgetPanelChat(tab: number): Promise<void> {
  const chats = await panelChats();
  if (!(String(tab) in chats)) return;
  delete chats[String(tab)];
  await ext.storage.session.set({ [PANEL_CHATS]: chats });
}

/** Messages to a panel that came in parts (a chat's snapshot can be longer than one native message), by panel. */
const partial = new Map<string, string[]>();

/** The app's word for a panel: its connection is open, or why it isn't, or a message of its chat (whole or in parts). */
function fromApp(panel: BrowserPanelEnvelope['panel']): void {
  // A panel chatting on the server meanwhile: the app's word is no longer for it.
  const to = panelOn.get(panel.id) === 'app' ? panels.get(panel.id) : undefined;
  if (!to) {
    partial.delete(panel.id);
    // A panel that closed meanwhile: its connection goes too.
    if (panel.opened) port?.postMessage({ panel: { id: panel.id, close: true } } satisfies BrowserPanelEnvelope);
    return;
  }
  if (panel.opened) {
    // Where the app serves the artifact pages: only ever its own address on this computer.
    const artifacts = typeof panel.artifacts === 'string' && /^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(panel.artifacts) ? panel.artifacts : undefined;
    to.postMessage({ state: 'open', ...(artifacts ? { artifacts } : {}), on: 'app', choices: panelChoices() } satisfies WorkerToPanel);
  }
  else if (panel.closed) {
    partial.delete(panel.id);
    // The app has no connection for it (signed out there): the server's, if this browser is signed in to one.
    if (signIn) return void openPanelOn(panel.id, 'server');
    to.postMessage({ state: 'closed', ...(panel.problem ? { problem: panel.problem } : {}) } satisfies WorkerToPanel);
  } else if (typeof panel.part === 'string') {
    const parts = partial.get(panel.id) ?? [];
    parts.push(panel.part);
    if (!panel.last) return void partial.set(panel.id, parts);
    partial.delete(panel.id);
    try {
      to.postMessage({ rpc: JSON.parse(parts.join('')) } satisfies WorkerToPanel);
    } catch {
      // A message that doesn't go together isn't passed on: its call fails as one that got no answer.
    }
  } else if ('message' in panel) to.postMessage({ rpc: panel.message } satisfies WorkerToPanel);
}

/** The person shares the tab they are looking at with the chat they write to from the panel (or starts anew there). */
async function shareTab(tab: number, session: string | null, title: string | undefined, source: Source): Promise<void> {
  await remembered;
  const chats = await panelChats();
  const before = chats[String(tab)];
  if (session) chats[String(tab)] = session;
  else delete chats[String(tab)];
  await ext.storage.session.set({ [PANEL_CHATS]: chats });
  // A tab of Atelier's own stays the chat's that opened it; the person's own becomes this chat's.
  if (ours.has(tab) && !shared.has(tab)) return;
  if (session) {
    ours.set(tab, session);
    tabSource.set(tab, source);
    shared.add(tab);
  } else {
    ours.delete(tab);
    tabSource.delete(tab);
    shared.delete(tab);
    // The chat before stops glowing there.
    for (const [id, overlay] of overlays) {
      if (overlay.tab !== tab || id !== before) continue;
      overlays.delete(id);
      await unpaint(tab);
    }
  }
  await save();
  await panelGroup(tab, session, title ?? null, before ?? null).catch(() => undefined);
}

// ---------------------------------------------------------------- the panel's tab group

/**
 * The tab the panel is used in goes in an orange group of its own: "Atelier" until it has a chat, then named after the
 * chat (Atelier's own tabs for that chat join it). The person's own groups are left alone. When the panel leaves a tab
 * that never got a chat (it closed, or shows another tab), the group goes again and the tab stays as it was.
 */
const PANEL_GROUPS = 'panelGroups';
/** The groups the panel made, by tab, and the title it gave each (a group the person renamed keeps their name). */
const panelGroups = new Map<number, { id: number; title: string }>();
const panelGroupsLoaded = ext.storage.session.get(PANEL_GROUPS).then((stored) => {
  for (const [tab, group] of Object.entries((stored[PANEL_GROUPS] as Record<string, { id: number; title: string }> | undefined) ?? {})) panelGroups.set(Number(tab), group);
});
const savePanelGroups = () => ext.storage.session.set({ [PANEL_GROUPS]: Object.fromEntries(panelGroups) });
/** The tab each open panel shows, by panel. */
const showing = new Map<string, number>();

/** The group the panel made for a tab, while it is still there with the tab in it. */
async function madeGroup(tab: number): Promise<{ id: number; title: string } | null> {
  await panelGroupsLoaded;
  const made = panelGroups.get(tab);
  if (!made) return null;
  const now = await ext.tabs.get(tab).catch(() => null);
  if (now && now.groupId === made.id) return made;
  panelGroups.delete(tab);
  await savePanelGroups();
  return null;
}

/** Groups the tab the panel shows (or names its group after the tab's chat). `before`: the chat the tab had until now. */
async function panelGroup(tab: number, session: string | null, title: string | null, before: string | null = null): Promise<void> {
  if (!ext.tabGroups) return;
  const t = await ext.tabs.get(tab).catch(() => null);
  if (!t || t.id === undefined) return;
  const name = session ? groupTitle(title ?? '') : GROUP_TITLE;
  const made = await madeGroup(tab);
  if (made) {
    // A new chat in a tab whose group the last chat's tabs share: the tab leaves them for a group of its own.
    if (before && before !== session && (await ext.tabs.query({ groupId: made.id })).length > 1) {
      await ext.tabs.ungroup(tab);
      panelGroups.delete(tab);
      if (groups.get(before)?.id === made.id) groups.delete(before);
      return void (await panelGroup(tab, session, title));
    }
    const group = await ext.tabGroups.get(made.id);
    if (group.title === made.title && made.title !== name) await ext.tabGroups.update(made.id, { title: name });
    panelGroups.set(tab, { id: made.id, title: group.title === made.title ? name : group.title ?? name });
    if (session) groups.set(session, { id: made.id, title: name });
    if (before && before !== session && groups.get(before)?.id === made.id) groups.delete(before);
    await save();
    return void (await savePanelGroups());
  }
  // In a group of the person's own (or of another chat's tabs): it stays there.
  if (t.groupId !== undefined && t.groupId >= 0) return;
  const id = await ext.tabs.group({ tabIds: tab, createProperties: { windowId: t.windowId } });
  await ext.tabGroups.update(id, { title: name, color: 'orange' });
  panelGroups.set(tab, { id, title: name });
  if (session) {
    groups.set(session, { id, title: name });
    await save();
  }
  await savePanelGroups();
}

/** The panel no longer shows this tab: a group it made for a tab that got no chat goes (the tab stays). */
async function leaveTab(tab: number): Promise<void> {
  if ((await panelChats())[String(tab)]) return;
  const made = await madeGroup(tab);
  if (!made) return;
  panelGroups.delete(tab);
  await savePanelGroups();
  await ext.tabs.ungroup(tab).catch(() => undefined);
}

/** The tab's chat got its name (or a new one): the group follows, unless the person renamed it. */
async function retitlePanelGroup(tab: number, title: string): Promise<void> {
  const session = (await panelChats())[String(tab)];
  const made = await madeGroup(tab);
  if (!session || !made) return;
  const name = groupTitle(title);
  const group = await ext.tabGroups.get(made.id);
  if (group.title !== made.title || made.title === name) return;
  await ext.tabGroups.update(made.id, { title: name });
  panelGroups.set(tab, { id: made.id, title: name });
  groups.set(session, { id: made.id, title: name });
  await save();
  await savePanelGroups();
}

// A worker that starts anew doesn't know which tabs the open panels show until they connect and say so: a group made for
// a tab that no panel shows by then, and that got no chat, was left by a panel that closed while no worker ran.
setTimeout(() => {
  void (async () => {
    await panelGroupsLoaded;
    const shown = new Set(showing.values());
    for (const tab of [...panelGroups.keys()]) if (!shown.has(tab)) await leaveTab(tab).catch(() => undefined);
  })();
}, 5_000);

// A tab Chrome swapped for another (a page prerendered from the address bar): what the panel knew of it moves along.
ext.tabs.onReplaced?.addListener((added, removed) => {
  for (const [panel, tab] of showing) if (tab === removed) showing.set(panel, added);
  const made = panelGroups.get(removed);
  if (made) {
    panelGroups.delete(removed);
    panelGroups.set(added, made);
    void savePanelGroups();
  }
  void panelChats().then((chats) => {
    if (!(String(removed) in chats)) return;
    chats[String(added)] = chats[String(removed)]!;
    delete chats[String(removed)];
    return ext.storage.session.set({ [PANEL_CHATS]: chats });
  });
});

async function show(panel: string, tab: number): Promise<void> {
  const before = showing.get(panel);
  showing.set(panel, tab);
  if (before !== undefined && before !== tab) await leaveTab(before).catch(() => undefined);
  const session = (await panelChats())[String(tab)] ?? null;
  // A tab that has a chat already has its group (or the person moved it): only a tab without one gets "Atelier".
  if (!session) await panelGroup(tab, null, null).catch(() => undefined);
}

ext.runtime.onConnect.addListener((panel) => {
  if (panel.name !== 'panel') return;
  const id = crypto.randomUUID();
  panels.set(id, panel);
  panel.onMessage.addListener((message) => {
    const m = message as PanelToWorker;
    if ('rpc' in m) fromPanel(id, m.rpc);
    else if ('showing' in m) void show(id, m.showing.tab);
    else if ('share' in m) void shareTab(m.share.tab, m.share.session, m.share.title, panelOn.get(id) ?? 'app');
    else if ('title' in m) void retitlePanelGroup(m.title.tab, m.title.title).catch(() => undefined);
    else if ('reveal' in m) {
      if (panelOn.get(id) === 'server' && signIn) void revealOnServer(signIn.url, m.reveal);
      else port?.postMessage({ panel: { id, reveal: m.reveal } } satisfies BrowserPanelEnvelope);
    } else if ('chatsOn' in m) {
      // The person chose where the panel chats: kept for the next panels too.
      void ext.storage.local.set({ chatsOn: m.chatsOn }).then(() => openPanelOn(id, m.chatsOn));
    } else if ('retry' in m) {
      // The person asked to try again: now, not at the end of the wait between tries.
      if (panelOn.get(id) === 'server') void openPanelOn(id, 'server');
      else if (port) port.postMessage({ panel: { id, open: true } } satisfies BrowserPanelEnvelope);
      else if (signIn) void openPanelOn(id, 'server');
      else {
        retryIn = 1_000;
        connect();
      }
    }
  });
  panel.onDisconnect.addListener(() => {
    void ext.runtime.lastError;
    panels.delete(id);
    partial.delete(id);
    clearTimeout(panelRetry.get(id));
    panelRetry.delete(id);
    panelSockets.get(id)?.close(1000);
    panelSockets.delete(id);
    const tab = showing.get(id);
    showing.delete(id);
    if (tab !== undefined) void leaveTab(tab).catch(() => undefined);
    if (panelOn.get(id) === 'app') port?.postMessage({ panel: { id, close: true } } satisfies BrowserPanelEnvelope);
    panelOn.delete(id);
  });
  void panelSource().then((source) => (panels.has(id) ? openPanelOn(id, source) : undefined));
});

/** A chat (or a settings page) from a panel chatting on the server: in the server's web app, in a tab of its own. */
async function revealOnServer(server: string, reveal: { session?: string; settings?: string }): Promise<void> {
  const path = reveal.session && /^[\w-]{1,100}$/.test(reveal.session) ? `/#/chat/${reveal.session}` : reveal.settings && /^[\w-]{1,60}$/.test(reveal.settings) ? `/#/?settings=${reveal.settings}` : '/';
  await ext.tabs.create({ url: `${server}${path}`, active: true });
}

// The toolbar button opens the panel: Chrome does that itself once told; Firefox's sidebar is opened (or closed) here.
if (firefox) ext.action.onClicked.addListener(() => void ext.sidebarAction?.toggle());
else void ext.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);

// ---------------------------------------------------------------- start

// A service worker only starts for an event it listens to: these bring it up with the browser and after an install.
ext.runtime.onStartup.addListener(connect);
ext.runtime.onInstalled.addListener(connect);
ext.alarms.create('connect', { periodInMinutes: 1 });
ext.alarms.onAlarm.addListener(() => {
  connect();
  serverLink.nudge();
  void sweepOverlays();
});
connect();
