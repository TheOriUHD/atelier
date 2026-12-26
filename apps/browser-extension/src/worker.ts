// Atelier for Chrome's service worker, and Atelier for Firefox's background script (the same code, built twice:
// scripts/build.mjs): connects to the desktop app through the native messaging host and runs its calls in tabs of
// Atelier's own. It never acts in the person's tabs: every page call checks the tab is one it opened.
//
// In Chrome, input goes through its debugger on that tab (trusted clicks and typing that work while the tab is in the
// background); Chrome shows its "started debugging this browser" bar while it is attached, and it is detached again
// after 20 idle seconds. Firefox has no debugger for extensions: there input happens inside the page (kit/input.ts) and
// screenshots come from its own tabs.captureTab. Reading goes through a script in the page in both: the page kit
// (kit/index.ts, built as kit.js), put into each frame the first time it is needed there.
//
// Each chat's tabs are in a tab group of their own, named after the chat; they stay open after a reply and close when the
// chat is deleted (or when the app closes them). The tab a chat works in glows orange, shows, bottom left, what it is
// doing this moment, and has a cursor that glides to each click, drag and word (kit/overlay.ts).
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
  type BrowserElement,
  type BrowserHostInfo,
  type BrowserLogEntry,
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
import type { Kit } from './kit/index.ts';
import type { Modifiers, PageChord } from './kit/input.ts';
import type { OverlayView, Point } from './kit/overlay.ts';
import type { Snapshot } from './kit/read.ts';
import { fileName, isFile, kindOf, namedIn } from './files.ts';
import { actHere, fetchHere, giveFiles, handedOut, keepInThisTab, saveHere, whatHappened } from './main-world.ts';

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
/** … or after this long while its console is followed or it shows the page in another size, which both end with it. */
const DETACH_AFTER_WATCHING = 5 * 60_000;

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
  if (!shared.has(tab)) await awake(tab).catch(() => undefined);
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
  frames.delete(tab);
  cursors.delete(tab);
  logs.delete(tab);
  viewed.delete(tab);
  shots.delete(tab);
  typingIn.delete(tab);
  clearTimeout(thinkingTimers.get(tab));
  thinkingTimers.delete(tab);
});

// Links that would open a tab open in the same one, from the first moment of every page in Atelier's tabs.
ext.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
  if (frameId === 0) {
    frames.delete(tabId);
    shots.delete(tabId);
    typingIn.delete(tabId);
  }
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

/**
 * Chrome puts the tabs of a collapsed group to sleep after a few seconds, and nothing in them answers any more: a group is
 * open while Atelier works in it, and collapses, out of the person's way, when the turn is over.
 */
async function awake(tab: number): Promise<void> {
  const { groupId } = await ext.tabs.get(tab);
  if (groupId < 0) return;
  const group = await ext.tabGroups.get(groupId).catch(() => null);
  if (group?.collapsed) await ext.tabGroups.update(groupId, { collapsed: false }).catch(() => undefined);
}

async function tuckAway(session: string): Promise<void> {
  const group = await sessionGroup(session);
  // Not under the person's eyes: they are looking at one of its tabs.
  if (group && !(await ext.tabs.query({ active: true, windowId: group.windowId })).some((t) => t.groupId === group.id)) await ext.tabGroups.update(group.id, { collapsed: true }).catch(() => undefined);
}

/** Puts a new tab in its chat's group (made, orange, in the tab's window when there is none there yet). */
async function intoGroup(tab: chrome.tabs.Tab, session?: BrowserSession): Promise<void> {
  if (!session) {
    const [group] = await ext.tabGroups.query({ title: GROUP_TITLE, windowId: tab.windowId });
    const groupId = await ext.tabs.group(group ? { tabIds: tab.id!, groupId: group.id } : { tabIds: tab.id!, createProperties: { windowId: tab.windowId } });
    if (!group) await ext.tabGroups.update(groupId, { title: GROUP_TITLE, color: 'orange' });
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
  await ext.tabGroups.update(groupId, { title, color: 'orange' });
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
  const cursor = cursors.get(overlay.tab);
  await inPage(overlay.tab, 'showOverlay', [{ ...overlay.view, ...(cursor ? { cursor } : {}) }]).catch(() => undefined);
}

async function unpaint(tab: number): Promise<void> {
  await inPage(tab, 'removeOverlay', []).catch(() => undefined);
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

/** After an action: a moment for the page to react, then the load it started, if any, and what the page said to it. */
async function settle(tab: number, note?: string): Promise<BrowserTab> {
  await sleep(250);
  if ((await ext.tabs.get(tab)).status === 'loading') await waitLoaded(tab, 10_000);
  const happened = await ext.scripting.executeScript({ target: { tabId: tab, allFrames: true }, world: 'MAIN', func: whatHappened }).catch(() => []);
  const notes = [note, ...happened.flatMap((h) => h.result?.said ?? [])].filter(Boolean);
  return { ...(await describe(tab)), ...(notes.length ? { note: notes.join('\n') } : {}) };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- the page kit

type Args<K extends keyof Kit> = Parameters<Kit[K]>;
type Answer<K extends keyof Kit> = Awaited<ReturnType<Kit[K]>>;
const NO_KIT = '__no_kit__';

/** Run in the page: the kit's function of that name, or a word that the kit isn't there yet. */
function runKit(name: string, args: unknown[], missing: string): unknown {
  const kit = (globalThis as unknown as { __atelierKit?: Record<string, (...a: unknown[]) => unknown> }).__atelierKit;
  return kit ? kit[name]!(...args) : missing;
}

/** Calls the page kit in one frame of a tab, putting it there first when it is new. */
async function inPage<K extends keyof Kit>(tab: number, name: K, args: Args<K>, frameId = 0): Promise<Answer<K>> {
  const target = { tabId: tab, frameIds: [frameId] };
  // JSON has no undefined, and a call with one is refused.
  const plain = JSON.parse(JSON.stringify(args)) as unknown[];
  const call = async () => (await ext.scripting.executeScript({ target, func: runKit, args: [name, plain, NO_KIT] }))[0]?.result;
  let result = await call();
  if (result === NO_KIT) {
    await ext.scripting.executeScript({ target, files: ['kit.js'] });
    result = await call();
  }
  return result as Answer<K>;
}

/** The same in every frame of the tab, for those that answer. */
async function inFrames<K extends keyof Kit>(tab: number, name: K, args: Args<K>): Promise<{ frameId: number; result: Answer<K> }[]> {
  const plain = JSON.parse(JSON.stringify(args)) as unknown[];
  const call = async (target: { tabId: number; allFrames?: boolean; frameIds?: number[] }) => ext.scripting.executeScript({ target, func: runKit, args: [name, plain, NO_KIT] });
  let all = await call({ tabId: tab, allFrames: true });
  const without = all.filter((a) => (a.result as unknown) === NO_KIT).map((a) => a.frameId);
  if (without.length) {
    await Promise.all(without.map((id) => ext.scripting.executeScript({ target: { tabId: tab, frameIds: [id] }, files: ['kit.js'] }).catch(() => undefined)));
    const late = await Promise.all(without.map((id) => call({ tabId: tab, frameIds: [id] }).catch(() => [])));
    all = [...all.filter((a) => !without.includes(a.frameId)), ...late.flat()];
  }
  return all.filter((a) => a.result !== undefined && (a.result as unknown) !== NO_KIT) as { frameId: number; result: Answer<K> }[];
}

// ---------------------------------------------------------------- frames

/** An element's number says its frame too: this many for each, the page itself first. */
const PER_FRAME = 100_000;
/** Each tab's frames in the order they were first read. */
const frames = new Map<number, number[]>();
/** Frames that only sell something: nothing in them is part of what the page is for. */
const ADS = /(^|\.)(doubleclick\.net|googlesyndication\.com|adservice\.google\.\w+|amazon-adsystem\.com|criteo\.(com|net)|taboola\.com|outbrain\.com|adnxs\.com|rubiconproject\.com|pubmatic\.com|casalemedia\.com|smartadserver\.com)$/;

function frameNumber(tab: number, frameId: number): number {
  let known = frames.get(tab);
  if (!known) frames.set(tab, (known = [0]));
  let at = known.indexOf(frameId);
  if (at < 0) at = known.push(frameId) - 1;
  return at;
}

/** Which frame an element is in, and its number there. */
function inFrame(tab: number, ref: number): { frameId: number; ref: number } {
  const frameId = frames.get(tab)?.[Math.floor(ref / PER_FRAME)];
  if (ref >= PER_FRAME && frameId === undefined) throw gone(ref);
  return { frameId: ref < PER_FRAME ? 0 : frameId!, ref: ref % PER_FRAME };
}

const gone = (ref: number) => new Error(`Element ${ref} isn't on the page any more: read the page again.`);

/** Where each frame's content begins in the tab's window. Asked only for work inside a frame: it takes a moment. */
async function frameOffsets(tab: number): Promise<Map<number, Point>> {
  const token = crypto.randomUUID();
  await inFrames(tab, 'listenToFrames', [token]);
  const ids = new Map((await inFrames(tab, 'speakToParent', [token])).map((a) => [a.result, a.frameId]));
  // The words take a moment from one process to the other (waited here: a page in the background has slow timers).
  await sleep(40);
  const parents = new Map<number, { parent: number; at: Point }>();
  for (const { frameId, result } of await inFrames(tab, 'framesHeard', [])) for (const [id, at] of Object.entries(result)) if (ids.has(id)) parents.set(ids.get(id)!, { parent: frameId, at });
  const offsets = new Map<number, Point>([[0, { x: 0, y: 0 }]]);
  for (const frameId of parents.keys()) {
    let x = 0;
    let y = 0;
    let at = parents.get(frameId);
    for (let depth = 0; at && depth < 10; depth++) {
      x += at.at.x;
      y += at.at.y;
      if (at.parent === 0) offsets.set(frameId, { x, y });
      at = parents.get(at.parent);
    }
  }
  return offsets;
}

/** The page with the pages embedded in it, as one: their elements (the numbers say the frame) and, when it fits, their text. */
async function readPage(tab: number, options: Parameters<Kit['snapshot']>[0]): Promise<Snapshot> {
  const all = await inFrames(tab, 'snapshot', [options]);
  const page = all.find((a) => a.frameId === 0)?.result;
  if (!page) throw new Error('This page can’t be read (the browser keeps extensions out of it).');
  const { width: _width, height: _height, ...out } = page;
  const embedded = all.filter((a) => {
    if (a.frameId === 0 || a.result.width < 60 || a.result.height < 24) return false;
    try {
      return !ADS.test(new URL(a.result.url).hostname);
    } catch {
      return true;
    }
  });
  if (!embedded.length) return page;
  const site = (url: string) => (/^https?:/.test(url) ? new URL(url).hostname : 'this page');
  const theirs = embedded.flatMap((a) => (a.result.elements ?? []).map((e): BrowserElement => ({ ...e, ref: frameNumber(tab, a.frameId) * PER_FRAME + e.ref, frame: site(a.result.url) })));
  if (out.elements && theirs.length) {
    const seen = (list: BrowserElement[], visible: boolean) => list.filter((e) => e.visible === visible);
    out.elements = [...seen(out.elements, true), ...seen(theirs, true), ...seen(out.elements, false), ...seen(theirs, false)].slice(0, options.maxElements);
  }
  if (out.text !== undefined && !out.truncated)
    for (const { result } of embedded) if (result.text && result.width >= 200 && result.height >= 100) out.text += `\n\n[Embedded from ${site(result.url)}]\n${result.text.slice(0, 3_000)}`;
  return { ...out, width: page.width, height: page.height };
}

// ---------------------------------------------------------------- the debugger

const attached = new Set<number>();
const stoppedByPerson = new Set<number>();
const idleTimers = new Map<number, ReturnType<typeof setTimeout>>();
/** Tabs whose console or requests are followed, with what came since. */
const logs = new Map<number, { console?: BrowserLogEntry[]; network?: BrowserLogEntry[]; requests: Map<string, string> }>();
/** Tabs shown in a window of another size. Both last only while the debugger is there. */
const viewed = new Set<number>();
/** What is being dragged, once the browser's own drag and drop has begun. */
const dragging = new Map<number, (data: unknown) => void>();
const MAX_LOG = 200;

if (!firefox) {
  ext.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId === undefined) return;
    attached.delete(source.tabId);
    if (reason === 'canceled_by_user') stoppedByPerson.add(source.tabId);
  });
  ext.debugger.onEvent.addListener((source, method, params) => {
    if (source.tabId === undefined) return;
    if (method === 'Fetch.requestPaused') return void answered(source.tabId, params as PausedAnswer);
    if (method === 'Input.dragIntercepted') return dragging.get(source.tabId)?.((params as { data: unknown }).data);
    const log = logs.get(source.tabId);
    if (log) noteEvent(log, method, params as never);
  });
}

type LogEvent = {
  type?: string;
  args?: { value?: unknown; description?: string }[];
  stackTrace?: { callFrames: { url: string; lineNumber: number }[] };
  exceptionDetails?: { text: string; url?: string; lineNumber: number; exception?: { description?: string } };
  entry?: { level: string; text: string; url?: string };
  requestId?: string;
  request?: { method: string; url: string };
  response?: { status: number; url: string };
  errorText?: string;
};

function noteEvent(log: { console?: BrowserLogEntry[]; network?: BrowserLogEntry[]; requests: Map<string, string> }, method: string, p: LogEvent): void {
  const add = (list: BrowserLogEntry[] | undefined, level: string, text: string, source?: string) => {
    list?.push({ level, text: text.slice(0, 1_000), ...(source ? { source: source.slice(0, 300) } : {}) });
    if (list && list.length > MAX_LOG) list.shift();
  };
  const line = (url: string | undefined, n: number) => (url ? `${url}:${n + 1}` : undefined);
  if (method === 'Runtime.consoleAPICalled') {
    const at = p.stackTrace?.callFrames[0];
    add(log.console, p.type ?? 'log', (p.args ?? []).map((a) => (a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : (a.description ?? ''))).join(' '), at && line(at.url, at.lineNumber));
  } else if (method === 'Runtime.exceptionThrown') add(log.console, 'error', p.exceptionDetails!.exception?.description ?? p.exceptionDetails!.text, line(p.exceptionDetails!.url, p.exceptionDetails!.lineNumber));
  else if (method === 'Log.entryAdded') add(log.console, p.entry!.level, p.entry!.text, p.entry!.url);
  else if (method === 'Network.requestWillBeSent') log.requests.set(p.requestId!, `${p.request!.method} ${p.request!.url}`);
  else if (method === 'Network.responseReceived') add(log.network, String(p.response!.status), log.requests.get(p.requestId!) ?? p.response!.url);
  else if (method === 'Network.loadingFailed') add(log.network, 'failed', `${log.requests.get(p.requestId!) ?? 'a request'} (${p.errorText})`);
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
  const log = logs.get(tab);
  if (log?.console) for (const domain of ['Runtime', 'Log']) await ext.debugger.sendCommand({ tabId: tab }, `${domain}.enable`);
  if (log?.network) await ext.debugger.sendCommand({ tabId: tab }, 'Network.enable');
}

/** Detaching on its own doesn't fire onDetach: forget the tab here, or the next call goes to a debugger that is gone. */
function detachLater(tab: number): void {
  clearTimeout(idleTimers.get(tab));
  idleTimers.set(
    tab,
    setTimeout(() => {
      idleTimers.delete(tab);
      attached.delete(tab);
      viewed.delete(tab);
      void ext.debugger.detach({ tabId: tab }).catch(() => undefined);
    }, logs.has(tab) || viewed.has(tab) ? DETACH_AFTER_WATCHING : DETACH_AFTER),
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

// ---------------------------------------------------------------- the pointer

/** Where the cursor stands in each tab, in the tab's window: a new page in it has it there again. */
const cursors = new Map<number, Point>();

/** Where an action lands: its frame, the point there, and the same point in the tab's window. */
interface Landing {
  frameId: number;
  local: Point & { ref?: number };
  page: Point;
  note?: string;
}

/** Finds the target (scrolled into view, its frame too) and sends the cursor there; back once it has arrived. */
async function aim(target: BrowserTarget, move = true): Promise<Landing> {
  if (target.ref === undefined && (target.x === undefined || target.y === undefined)) throw new Error('Name an element (ref) or a point (x and y).');
  const tab = target.tab;
  const { ref, ...named } = target.ref !== undefined ? inFrame(tab, target.ref) : { frameId: 0, ref: undefined };
  let { frameId } = named;
  const find = async () => {
    const at = await inPage(tab, 'place', [ref !== undefined ? { ref } : { x: target.x!, y: target.y! }], frameId).catch(() => null);
    if (!at) throw target.ref !== undefined ? gone(target.ref) : new Error(`Nothing is at ${target.x}, ${target.y}.`);
    return at;
  };
  let local = await find();
  let page: Point = local;
  if (frameId !== 0) {
    const view = await inPage(tab, 'viewportSize', []);
    for (let tries = 0; ; tries++) {
      const offset = (await frameOffsets(tab)).get(frameId);
      if (!offset) throw gone(target.ref!);
      page = { x: Math.round(local.x + offset.x), y: Math.round(local.y + offset.y) };
      if (tries > 0 || (page.x >= 0 && page.y >= 0 && page.x < view.width && page.y < view.height)) break;
      await inPage(tab, 'scrollWindow', [page.x - view.width / 2, page.y - view.height / 2]);
      local = await find();
    }
  } else if (ref === undefined && (await inPage(tab, 'isFrameAt', [local.x, local.y]))) {
    // A point inside an embedded page: Chrome's clicks go through to it, but words, and a script's events, are made in it.
    const sizes = await inFrames(tab, 'viewportSize', []);
    for (const [id, offset] of await frameOffsets(tab)) {
      const size = sizes.find((f) => f.frameId === id)?.result;
      if (id === 0 || !size || local.x < offset.x || local.y < offset.y || local.x >= offset.x + size.width || local.y >= offset.y + size.height) continue;
      frameId = id;
      local = { x: local.x - offset.x, y: local.y - offset.y };
    }
  }
  if (move) await moveTo(tab, page);
  return { frameId, local: { x: local.x, y: local.y, ...(ref !== undefined ? { ref } : {}) }, page, ...(local.covered ? { note: `Note: "${local.covered}" lies over it there, so that may have got the click. Close or move that first if nothing happened.` } : {}) };
}

async function moveTo(tab: number, to: Point, ms?: number): Promise<void> {
  cursors.set(tab, { x: to.x, y: to.y });
  await inPage(tab, 'moveCursor', ms === undefined ? [{ x: to.x, y: to.y }] : [{ x: to.x, y: to.y }, ms]).catch(() => undefined);
}

const pressed = (tab: number, down: boolean) => void inPage(tab, 'pressCursor', [down]).catch(() => undefined);

/** From here on for a moment, what the page asks is answered by Atelier (main-world.ts `actHere`). */
async function acting(tab: number, { accept = false, catching = null as Parameters<typeof actHere>[2], ms = 6_000 } = {}): Promise<void> {
  await ext.scripting.executeScript({ target: { tabId: tab, allFrames: true }, world: 'MAIN', func: actHere, args: [ms, accept, catching] }).catch(() => undefined);
}

const MODIFIERS: Record<string, { bit: number; key: keyof Modifiers }> = {
  alt: { bit: 1, key: 'altKey' },
  option: { bit: 1, key: 'altKey' },
  ctrl: { bit: 2, key: 'ctrlKey' },
  control: { bit: 2, key: 'ctrlKey' },
  meta: { bit: 4, key: 'metaKey' },
  cmd: { bit: 4, key: 'metaKey' },
  command: { bit: 4, key: 'metaKey' },
  shift: { bit: 8, key: 'shiftKey' },
};

interface ClickOptions {
  count?: number | undefined;
  button?: 'left' | 'right' | 'middle' | undefined;
  modifiers?: string[] | undefined;
  accept?: boolean | undefined;
  catching?: Parameters<typeof actHere>[2];
}

async function clickAt(target: BrowserTarget, { count = 1, button = 'left', modifiers = [], accept = false, catching = null }: ClickOptions = {}): Promise<Landing> {
  const tab = target.tab;
  const held = modifiers.map((m) => MODIFIERS[m.toLowerCase()] ?? fail(`"${m}" isn't a modifier: use alt, ctrl, meta or shift.`));
  const at = await aim(target);
  typingIn.set(tab, at.frameId);
  await acting(tab, { accept, catching, ...(catching === 'download' ? { ms: DOWNLOAD_WAIT } : {}) });
  if (button === 'right') await inPage(tab, 'noBrowserMenu', [], at.frameId);
  pressed(tab, true);
  try {
    if (firefox) {
      const where = await inPage(tab, 'pageClick', [{ ...at.local, count, button, ...(held.length ? { modifiers: Object.fromEntries(held.map((m) => [m.key, true])) } : {}) }], at.frameId);
      if (!where) throw target.ref !== undefined ? gone(target.ref) : new Error(`Nothing is at ${target.x}, ${target.y}.`);
      return at;
    }
    const { x, y } = at.page;
    const mouse = { x, y, modifiers: held.reduce((bits, m) => bits | m.bit, 0) };
    const buttons = { left: 1, right: 2, middle: 4 }[button];
    await cdp(tab, 'Input.dispatchMouseEvent', { ...mouse, type: 'mouseMoved' });
    for (let n = 1; n <= count; n++) {
      await cdp(tab, 'Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed', button, buttons, clickCount: n });
      await cdp(tab, 'Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased', button, buttons: 0, clickCount: n });
    }
    return at;
  } finally {
    setTimeout(() => pressed(tab, false), 90);
  }
}

function fail(message: string): never {
  throw new Error(message);
}

async function click(target: BrowserTarget, options?: ClickOptions): Promise<BrowserTab> {
  // A page load that ends in nothing is a file the browser saves: the page stays, and nothing on it says so.
  const before = (await describe(target.tab)).url;
  let dropped = '';
  const onError = (d: { tabId: number; frameId: number; url: string; error: string }) => {
    if (d.tabId === target.tab && /ABORTED|2152398850/.test(d.error)) dropped = d.url;
  };
  ext.webNavigation.onErrorOccurred.addListener(onError);
  try {
    const { note } = await clickAt(target, options);
    const after = await settle(target.tab, note);
    if (!dropped || after.url !== before) return after;
    const saved = `That loaded a file (${dropped.slice(0, 200)}), which the browser saves on the person's computer. To have it in this chat, use download with the same ref.`;
    return { ...after, note: after.note ? `${after.note}\n${saved}` : saved };
  } finally {
    ext.webNavigation.onErrorOccurred.removeListener(onError);
  }
}

/** Drags with the mouse, or a finger: at a hand's pace, the cursor along with it. */
async function drag(tab: number, from: Landing, to: Landing, touch: boolean): Promise<void> {
  const far = Math.hypot(to.page.x - from.page.x, to.page.y - from.page.y);
  const ms = Math.round(touch ? Math.min(420, 160 + far * 0.4) : Math.min(1_100, 280 + far * 0.9));
  await acting(tab);
  pressed(tab, true);
  try {
    if (firefox) {
      if (from.frameId !== to.frameId) throw new Error('In Firefox a drag has to stay within one embedded page.');
      const moment = (what: 'down' | 'lift' | 'move' | 'up', p: Point) => inPage(tab, 'pageDrag', [what, { x: p.x, y: p.y }, touch], from.frameId);
      const beats = Math.max(8, Math.round(ms / 30));
      await moment('down', from.local);
      await sleep(120);
      await moment('lift', from.local);
      void moveTo(tab, to.page, ms);
      for (let i = 1; i <= beats; i++) {
        const pace = sleep(ms / beats);
        await moment('move', { x: Math.round(from.local.x + ((to.local.x - from.local.x) * i) / beats), y: Math.round(from.local.y + ((to.local.y - from.local.y) * i) / beats) });
        await pace;
      }
      await moment('up', to.local);
      return;
    }
    const steps = Math.max(8, Math.round(ms / 22));
    const way = Array.from({ length: steps }, (_, i) => ({ x: Math.round(from.page.x + ((to.page.x - from.page.x) * (i + 1)) / steps), y: Math.round(from.page.y + ((to.page.y - from.page.y) * (i + 1)) / steps) }));
    if (touch) {
      const finger = (type: string, points: Point[]) => cdp(tab, 'Input.dispatchTouchEvent', { type, touchPoints: points });
      await finger('touchStart', [from.page]);
      void moveTo(tab, to.page, ms);
      for (const p of way) await Promise.all([finger('touchMove', [p]), sleep(ms / steps)]);
      await finger('touchEnd', []);
      return;
    }
    // Something the page made draggable starts the browser's own drag and drop, which would hang on the real mouse: it is
    // taken over here, and goes on with the drag's own events.
    const data = new Promise<unknown>((resolve) => dragging.set(tab, resolve));
    let carried: unknown;
    void data.then((d) => (carried = d));
    await cdp(tab, 'Input.setInterceptDrags', { enabled: true });
    const mouse = (type: string, p: Point, buttons: number) => cdp(tab, 'Input.dispatchMouseEvent', { type, ...p, button: 'left', buttons, clickCount: 1 });
    const carry = (type: string, p: Point) => cdp(tab, 'Input.dispatchDragEvent', { type, ...p, data: carried });
    try {
      await mouse('mouseMoved', from.page, 0);
      await mouse('mousePressed', from.page, 1);
      await sleep(120);
      void moveTo(tab, to.page, ms);
      let entered = false;
      for (const p of way) {
        const pace = sleep(ms / steps);
        if (!carried) await mouse('mouseMoved', p, 1);
        else {
          if (!entered) await carry('dragEnter', p);
          entered = true;
          await carry('dragOver', p);
        }
        await pace;
      }
      if (carried) {
        await carry('dragOver', to.page);
        await carry('drop', to.page);
      }
      await mouse('mouseReleased', to.page, 0);
    } finally {
      dragging.delete(tab);
      await cdp(tab, 'Input.setInterceptDrags', { enabled: false }).catch(() => undefined);
    }
  } finally {
    pressed(tab, false);
  }
}

/**
 * The frame that words and keys go to, which is where the last click was. Chrome's debugger types only into the page
 * itself, not into one embedded from another site: there they are made in the page, as everywhere in Firefox.
 */
const typingIn = new Map<number, number>();

async function press(tab: number, keys: string[]): Promise<void> {
  const chord = parseChord(keys);
  if (reachesTheBrowser(chord)) throw new Error(`${keys.join('+')} would reach the browser itself (a tab, a window, the address bar), not the page: use open, navigate or close instead.`);
  const { key, modifiers } = chord;
  const frameId = typingIn.get(tab) ?? 0;
  if (firefox || frameId) {
    const pageChord: PageChord = { key: key.key, code: key.code, keyCode: key.windowsVirtualKeyCode, ...(key.text ? { text: key.text } : {}), alt: !!(modifiers & 1), ctrl: !!(modifiers & 2), meta: !!(modifiers & 4), shift: !!(modifiers & 8) };
    await inPage(tab, 'pagePress', [pageChord], frameId);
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
/** Files on their way to a page, by tab and file, until the upload that takes them. */
const uploads = new Map<string, { name: string; mime: string; data: string; at: number }>();
/** Of base64: 25 MB of file. */
const MAX_UPLOAD = 35_000_000;
const MAX_WAIT = 30_000;

// ---------------------------------------------------------------- downloads

interface Got {
  name: string;
  mime: string;
  bytes: Uint8Array;
}
/** Files got for a chat, until the app has taken them. */
const got = new Map<string, Got & { at: number }>();
/** Clicks waiting for the file they load, by tab, and the tabs where one is being read. */
const waiting = new Map<number, (file: Got | Error) => void>();
const paused = new Set<number>();
const MAX_DOWNLOAD = 40_000_000;
/** A multiple of three, so the pieces' base64 can be put together. */
const DOWNLOAD_PIECE = 3_000_000;
/** How long a click may take to bring its file: some are made on the server first. */
const DOWNLOAD_WAIT = 25_000;

const tooLarge = (size: number) => new Error(`It is ${Math.round(size / 1_000_000)} MB, more than the ${MAX_DOWNLOAD / 1_000_000} MB that fit in a chat: with to: "downloads" the browser saves it on the person's computer.`);

function decode(data: string): Uint8Array {
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

function encode(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(text);
}

/** The file at an address, with the person's sign-in there. `perhaps`: null when it turns out to be a page. */
async function fetchFile(tab: number, url: string): Promise<Got>;
async function fetchFile(tab: number, url: string, perhaps: true): Promise<Got | null>;
async function fetchFile(tab: number, url: string, perhaps = false): Promise<Got | null> {
  const page = (await describe(tab)).url;
  // From the page when it is its own site (some sites look where a request comes from), else from here.
  if (/^https?:/.test(page) && new URL(page).origin === new URL(url).origin) {
    const [here] = await ext.scripting.executeScript({ target: { tabId: tab }, world: 'MAIN', func: fetchHere, args: [url, MAX_DOWNLOAD] }).catch(() => []);
    const answer = here?.result;
    if (answer && 'data' in answer) {
      const mime = kindOf(answer.mime);
      if (perhaps && !isFile(mime, answer.disposition)) return null;
      return { name: fileName(namedIn(answer.disposition), answer.url, mime), mime: mime || 'application/octet-stream', bytes: decode(answer.data) };
    }
  }
  const answer = await fetch(url, { credentials: 'include' }).catch((e: unknown) => fail(`The file didn't load: ${e instanceof Error ? e.message : String(e)}.`));
  if (!answer.ok) throw new Error(`The site answered ${answer.status} instead of a file.`);
  const mime = kindOf(answer.headers.get('content-type'));
  const disposition = answer.headers.get('content-disposition');
  if (perhaps && !isFile(mime, disposition)) return null;
  const said = Number(answer.headers.get('content-length') ?? 0);
  if (said > MAX_DOWNLOAD) throw tooLarge(said);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  if (bytes.length > MAX_DOWNLOAD) throw tooLarge(bytes.length);
  return { name: fileName(namedIn(disposition), answer.url, mime), mime: mime || 'application/octet-stream', bytes };
}

interface PausedAnswer {
  requestId: string;
  request: { url: string };
  responseStatusCode?: number;
  responseHeaders?: { name: string; value: string }[];
}

/** Chrome: a page load a waited-for click began. A page goes on as usual; a file is read here instead of saved. */
async function answered(tab: number, { requestId, request, responseStatusCode = 0, responseHeaders = [] }: PausedAnswer): Promise<void> {
  const header = (name: string) => responseHeaders.find((h) => h.name.toLowerCase() === name)?.value ?? null;
  const mime = kindOf(header('content-type'));
  const disposition = header('content-disposition');
  const done = waiting.get(tab);
  const redirect = responseStatusCode >= 300 && responseStatusCode < 400;
  if (!done || redirect || responseStatusCode >= 400 || !isFile(mime, disposition)) return void (await cdp(tab, 'Fetch.continueRequest', { requestId }).catch(() => undefined));
  paused.add(tab);
  try {
    const said = Number(header('content-length') ?? 0);
    if (said > MAX_DOWNLOAD) throw tooLarge(said);
    const { stream } = (await cdp(tab, 'Fetch.takeResponseBodyAsStream', { requestId })) as { stream: string };
    const pieces: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { data, base64Encoded, eof } = (await cdp(tab, 'IO.read', { handle: stream, size: 1_000_000 })) as { data: string; base64Encoded?: boolean; eof: boolean };
      const piece = base64Encoded ? decode(data) : new TextEncoder().encode(data);
      pieces.push(piece);
      size += piece.length;
      if (size > MAX_DOWNLOAD) throw tooLarge(size);
      if (eof) break;
    }
    await cdp(tab, 'IO.close', { handle: stream }).catch(() => undefined);
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const piece of pieces) {
      bytes.set(piece, at);
      at += piece.length;
    }
    done({ name: fileName(namedIn(disposition), request.url, mime), mime: mime || 'application/octet-stream', bytes });
  } catch (error) {
    done(error instanceof Error ? error : new Error(String(error)));
  } finally {
    paused.delete(tab);
    // Read already: the browser needn't save it too, and the page stays where it is.
    await cdp(tab, 'Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => undefined);
  }
}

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
        const front = t.active && (await ext.windows.get(t.windowId).then((w) => w.state !== 'minimized', () => false)) ? { front: true } : {};
        if (shared.has(id)) {
          tabs.push({ ...(await describe(id)), ...front, shared: true });
          continue;
        }
        const group = t.groupId >= 0 ? await ext.tabGroups.get(t.groupId).then((g) => g.title, () => undefined) : undefined;
        tabs.push({ ...(await describe(id)), ...front, ...(group ? { group } : {}) });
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
    if (state === 'done') void tuckAway(session);
    // The page as the person has it, not as the model last looked at it.
    if (state === 'done' && viewed.delete(overlay.tab)) await cdp(overlay.tab, 'Emulation.clearDeviceMetricsOverride').catch(() => undefined);
    return {};
  },

  'page.navigate': async ({ tab, url }, source) => {
    await own(tab, source);
    await acting(tab, { ms: 15_000 });
    await ext.tabs.update(tab, { url });
    await new Promise((r) => setTimeout(r, 100));
    await waitLoaded(tab);
    return describe(tab);
  },

  'page.back': async ({ tab }, source) => {
    await own(tab, source);
    await acting(tab, { ms: 15_000 });
    await ext.tabs.goBack(tab);
    await new Promise((r) => setTimeout(r, 100));
    await waitLoaded(tab);
    return describe(tab);
  },

  'page.read': async ({ tab, text = true, elements = true, maxChars, maxElements, from }, source) => {
    await own(tab, source);
    const { width: _w, height: _h, ...page } = await readPage(tab, { text, elements, maxChars: maxChars ?? READ_DEFAULTS.maxChars, maxElements: maxElements ?? READ_DEFAULTS.maxElements, from });
    return { tab, ...page };
  },

  'page.find': async ({ tab, query, maxElements }, source) => {
    await own(tab, source);
    const { width: _w, height: _h, ...page } = await readPage(tab, { text: false, elements: true, maxChars: 0, maxElements: maxElements ?? 40, query });
    return { tab, ...page };
  },

  'page.click': async ({ count, button, modifiers, accept, ...target }, source) => {
    await own(target.tab, source);
    return click(await onScreen(target), { count, button, modifiers, accept });
  },

  'page.hover': async (asked, source) => {
    await own(asked.tab, source);
    const target = await onScreen(asked);
    const at = await aim(target);
    if (firefox) await inPage(target.tab, 'pageHover', [at.local], at.frameId);
    else await cdp(target.tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...at.page });
    // Many menus and tooltips wait for the pointer to rest.
    await sleep(350);
    return settle(target.tab);
  },

  'page.drag': async ({ to: goal, touch, ...asked }, source) => {
    await own(asked.tab, source);
    const target = await onScreen(asked);
    const to = await onScreen({ tab: asked.tab, ...goal });
    const from = await aim(target);
    // Where it goes is found after what is dragged was scrolled to, and mustn't scroll that away again.
    const end = await aim(to, false);
    const start = await aim(target, false);
    if (Math.abs(start.page.x - from.page.x) + Math.abs(start.page.y - from.page.y) > 2) {
      const view = await inPage(target.tab, 'viewportSize', []);
      if (start.page.y < 0 || start.page.y >= view.height) throw new Error('The two are too far apart to be in the window together: drag to a point (x and y) on the way, scroll, and go on from there.');
      await moveTo(target.tab, start.page);
    }
    await drag(target.tab, start, end, !!touch);
    return settle(target.tab);
  },

  'page.file': async ({ tab, file, name, mime, data, last }, source) => {
    await own(tab, source);
    const key = `${tab}:${file}`;
    const known = uploads.get(key) ?? { name, mime, data: '', at: Date.now() };
    known.data += data;
    known.at = Date.now();
    if (known.data.length > MAX_UPLOAD) {
      uploads.delete(key);
      throw new Error(`${name} is too large for an upload through the browser (${Math.round(MAX_UPLOAD / 1_400_000)} MB at most).`);
    }
    uploads.set(key, known);
    if (last) for (const [k, u] of uploads) if (Date.now() - u.at > 5 * 60_000) uploads.delete(k);
    return {};
  },

  'page.upload': async ({ tab, files, ...asked }, source) => {
    await own(tab, source);
    const target = await onScreen({ tab, ...asked });
    const given = files.map((f) => uploads.get(`${tab}:${f}`) ?? fail('The file didn’t arrive: try the upload again.'));
    for (const f of files) uploads.delete(`${tab}:${f}`);
    const named = target.ref !== undefined || (target.x !== undefined && target.y !== undefined);
    const token = crypto.randomUUID();
    let at: Landing | null = null;
    let kind: 'field' | 'opens' | 'area' = 'field';
    let frameId: number;
    if (named) {
      // The field itself is often invisible: then there is no place to go to.
      const place = target.ref !== undefined ? inFrame(tab, target.ref) : null;
      const what = await inPage(tab, 'uploadTarget', [place ? { ref: place.ref } : { x: target.x!, y: target.y! }, token], place?.frameId ?? 0);
      if (what.kind === 'none') throw target.ref !== undefined ? gone(target.ref) : new Error(`Nothing is at ${target.x}, ${target.y}.`);
      kind = what.kind;
      frameId = place?.frameId ?? 0;
      at = await aim(target).catch(() => null);
    } else {
      const all = await inFrames(tab, 'uploadTarget', [null, token]);
      const found = all.filter((a) => a.result.kind === 'field');
      if (found.length !== 1) throw new Error(found.length || all.some((a) => a.result.kind === 'none' && a.result.fields > 1) ? 'The page has several file fields: name the one (ref).' : 'The page shows no file field: name the button that opens the file picker, or the area to drop files on (ref, or x and y from a screenshot).');
      frameId = found[0]!.frameId;
    }
    const give = async (to: Parameters<typeof giveFiles>[0], frame: number) => {
      const [answer] = await ext.scripting.executeScript({ target: { tabId: tab, frameIds: [frame] }, world: 'MAIN', func: giveFiles, args: [to, given.map(({ name, mime, data }) => ({ name, mime, data }))] });
      return answer?.result ?? { problem: 'the page didn’t answer' };
    };
    let answer: Awaited<ReturnType<typeof give>> = { problem: 'there is nothing to give it to' };
    if (kind === 'field') answer = await give({ token }, frameId);
    if (kind === 'area' && at) {
      pressed(tab, true);
      answer = await give({ drop: { x: at.local.x, y: at.local.y } }, frameId);
      pressed(tab, false);
    }
    // A button that opens the file picker, or an area that only takes clicks: clicked, and the picker's field gets the files.
    if (kind === 'opens' || (kind === 'area' && 'problem' in answer)) {
      await clickAt(target, { catching: 'picker' });
      answer = { problem: 'clicking it opened no file picker: read the page again, there may be a file field or an area to drop files on now' };
      for (let i = 0; i < 15 && 'problem' in answer; i++) {
        await sleep(100);
        const pickers = await ext.scripting.executeScript({ target: { tabId: tab, allFrames: true }, world: 'MAIN', func: whatHappened }).catch(() => []);
        const caught = pickers.find((p) => p.result?.picker);
        if (caught) {
          answer = await give({}, caught.frameId);
          break;
        }
      }
    }
    if ('problem' in answer) throw new Error(`The page didn't take the file${files.length > 1 ? 's' : ''}: ${answer.problem}.`);
    return { ...(await settle(tab, answer.note)), how: answer.how };
  },

  'page.download': async ({ tab, url, pdf, to = 'chat', ...asked }, source) => {
    await own(tab, source);
    const keep = async (file: Got): Promise<Result<'page.download'>> => {
      const id = crypto.randomUUID();
      got.set(id, { ...file, at: Date.now() });
      for (const [k, f] of got) if (Date.now() - f.at > 10 * 60_000) got.delete(k);
      return { ...(await describe(tab)), file: { id, name: file.name, mime: file.mime, size: file.bytes.length } };
    };
    if (pdf) {
      if (firefox) throw new Error('Firefox lets no extension make a PDF of a page: take a screenshot of the whole page (full), or ask the person to print it.');
      const { data } = (await cdp(tab, 'Page.printToPDF', { printBackground: true, preferCSSPageSize: true })) as { data: string };
      const { title } = await describe(tab);
      return keep({ name: `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'page'}.pdf`, mime: 'application/pdf', bytes: decode(data) });
    }
    if (url) {
      if (!/^https?:/i.test(url)) throw new Error('Only http and https addresses can be downloaded.');
      if (to === 'chat') return keep(await fetchFile(tab, url));
      await acting(tab, { catching: 'let' });
      await ext.scripting.executeScript({ target: { tabId: tab }, world: 'MAIN', func: saveHere, args: [url] });
      await sleep(1_200);
      return { ...(await describe(tab)), saving: fileName(null, url, '') };
    }
    const target = await onScreen({ tab, ...asked });
    if (target.ref === undefined && target.x === undefined) throw new Error('Name the link or button (ref) that downloads it, or its address (url).');
    if (to === 'downloads') {
      const { note } = await clickAt(target, { catching: 'let' });
      return { ...(await settle(tab, note)), saving: '' };
    }
    const before = (await describe(tab)).url;
    const href = target.ref !== undefined ? await inPage(tab, 'linkOf', [inFrame(tab, target.ref).ref], inFrame(tab, target.ref).frameId) : null;
    // Firefox can't be asked what a click would load: what a plain link leads to is fetched instead of clicked.
    if (firefox && href) {
      const file = await fetchFile(tab, href, true);
      if (file) return keep(file);
    }
    const caught = new Promise<Got | Error>((resolve) => waiting.set(tab, resolve));
    let answer: Got | Error | undefined;
    void caught.then((a) => (answer = a));
    if (!firefox) await cdp(tab, 'Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Response' }] });
    try {
      const { note } = await clickAt(target, { catching: 'download' });
      for (const until = Date.now() + DOWNLOAD_WAIT; !answer && Date.now() < until; ) {
        await sleep(150);
        const handed = (await ext.scripting.executeScript({ target: { tabId: tab, allFrames: true }, world: 'MAIN', func: handedOut, args: [MAX_DOWNLOAD] }).catch(() => [])).find((h) => h.result)?.result;
        if (handed && 'tooLarge' in handed) throw tooLarge(handed.tooLarge);
        if (handed && 'data' in handed) return await keep({ name: fileName(handed.name, '', kindOf(handed.mime)), mime: kindOf(handed.mime) || 'application/octet-stream', bytes: decode(handed.data) });
        if (handed) return await keep({ ...(await fetchFile(tab, handed.url)), ...(handed.name ? { name: handed.name } : {}) });
        const now = await ext.tabs.get(tab);
        // It went to a page: no file is coming.
        if (now.status === 'complete' && now.url !== before && !paused.has(tab)) break;
      }
      if (answer instanceof Error) throw answer;
      if (answer) return await keep(answer);
      const now = await settle(tab, note);
      throw new Error(`No file came of it${now.url !== before ? `: it opened ${now.url}. Read that page, the download may be there` : ': read the page, it may ask something first'}.${now.note ? ` ${now.note}` : ''}`);
    } finally {
      waiting.delete(tab);
      if (!firefox) await cdp(tab, 'Fetch.disable').catch(() => undefined);
    }
  },

  'page.downloaded': async ({ tab, file, at }, source) => {
    await own(tab, source);
    const known = got.get(file) ?? fail('That file isn’t here any more: download it again.');
    const piece = known.bytes.subarray(at, at + DOWNLOAD_PIECE);
    const last = at + piece.length >= known.bytes.length;
    if (last) got.delete(file);
    return { data: encode(piece), last };
  },

  'page.wait': async ({ tab, text, gone: away, url, ms = 10_000 }, source) => {
    await own(tab, source);
    if (text === undefined && away === undefined && url === undefined) {
      await sleep(Math.min(ms, MAX_WAIT));
      return { ...(await describe(tab)), met: true };
    }
    const until = Date.now() + Math.min(ms, MAX_WAIT);
    const there = async (words: string) => (await inFrames(tab, 'hasText', [words]).catch(() => [])).some((f) => f.result);
    for (;;) {
      const now = await describe(tab);
      const met = (url === undefined || now.url.includes(url)) && (text === undefined || (await there(text))) && (away === undefined || !(await there(away)));
      if (met || Date.now() >= until) return { ...now, met };
      await sleep(250);
    }
  },

  'page.set': async ({ value, ...target }, source) => {
    await own(target.tab, source);
    if (target.ref === undefined) throw new Error('Name the field (ref) to set.');
    const { frameId, ref } = inFrame(target.tab, target.ref);
    await aim(target).catch(() => undefined);
    await acting(target.tab);
    const done = await inPage(target.tab, 'setValue', [ref, value], frameId);
    if (!done) throw gone(target.ref);
    if ('problem' in done) throw new Error(`Element ${target.ref} can't be set: ${done.problem}.`);
    return settle(target.tab, done.value === value ? undefined : `It holds "${done.value}" now.`);
  },

  'page.log': async ({ tab, what }, source) => {
    await own(tab, source);
    if (firefox) throw new Error('Firefox shows a page’s console and requests to no extension: only Chrome does.');
    const log = logs.get(tab) ?? { requests: new Map<string, string>() };
    logs.set(tab, log);
    const started = !log[what];
    if (started) {
      log[what] = [];
      if (!attached.has(tab)) await cdp(tab, 'Emulation.setFocusEmulationEnabled', { enabled: true });
      else for (const domain of what === 'console' ? ['Runtime', 'Log'] : ['Network']) await cdp(tab, `${domain}.enable`);
      // What the console already held comes right after.
      await sleep(300);
    } else detachLater(tab);
    return { tab, entries: log[what]!.splice(0), started };
  },

  'page.view': async ({ tab, width, height }, source) => {
    await own(tab, source);
    if (firefox) throw new Error('Firefox lets no extension show a page in another window size: only Chrome does.');
    if (width) {
      viewed.add(tab);
      await cdp(tab, 'Emulation.setDeviceMetricsOverride', { width: Math.round(Math.max(240, Math.min(width, 3_840))), height: Math.round(Math.max(240, Math.min(height ?? 900, 2_400))), deviceScaleFactor: 0, mobile: width < 600 });
    } else {
      viewed.delete(tab);
      await cdp(tab, 'Emulation.clearDeviceMetricsOverride');
    }
    return settle(tab);
  },

  'page.type': async ({ text, replace, submit, ...asked }, source) => {
    await own(asked.tab, source);
    const target = await onScreen(asked);
    const { tab } = target;
    const place = target.ref !== undefined ? inFrame(tab, target.ref) : null;
    const landed = place || (target.x !== undefined && target.y !== undefined) ? await clickAt(target) : null;
    const frameId = landed?.frameId ?? typingIn.get(tab) ?? 0;
    if (replace) await inPage(tab, 'selectAll', [place?.ref ?? null], frameId);
    await acting(tab);
    if (firefox || frameId) {
      if (!(await inPage(tab, 'pageInsertText', [text, place?.ref ?? null], frameId))) throw new Error('Nothing to type into: click a field first (or name it with ref).');
    } else await cdp(tab, 'Input.insertText', { text });
    if (submit) await press(tab, ['Enter']);
    return settle(tab, landed?.note);
  },

  'page.key': async ({ tab, keys }, source) => {
    await own(tab, source);
    await acting(tab);
    await press(tab, keys);
    return settle(tab);
  },

  'page.scroll': async ({ dy, dx = 0, ...asked }, source) => {
    await own(asked.tab, source);
    const target = await onScreen(asked);
    const named = target.ref !== undefined || (target.x !== undefined && target.y !== undefined);
    const view = named ? null : await inPage(target.tab, 'viewportSize', []);
    const at = await aim(named ? target : { tab: target.tab, x: Math.round(view!.width / 2), y: Math.round(view!.height / 2) }, named);
    if (firefox) await inPage(target.tab, 'pageScroll', [{ ...at.local, dy, dx }], at.frameId);
    else await cdp(target.tab, 'Input.dispatchMouseEvent', { type: 'mouseWheel', ...at.page, deltaX: dx, deltaY: dy });
    return settle(target.tab);
  },

  'page.select': async ({ option, ...target }, source) => {
    await own(target.tab, source);
    if (target.ref === undefined) throw new Error('Name the list (ref) to choose from.');
    const { frameId, ref } = inFrame(target.tab, target.ref);
    await aim(target).catch(() => undefined);
    const chosen = await inPage(target.tab, 'chooseOption', [ref, option], frameId);
    if (chosen === null) throw new Error(`Element ${target.ref} isn't a list with an option "${option}": read the page again.`);
    return settle(target.tab);
  },

  'page.screenshot': async ({ tab, maxWidth = 1280, ref, area, full }, source) => {
    await own(tab, source);
    const view = await inPage(tab, 'viewportSize', []);
    let part = { x: 0, y: 0, width: view.width, height: view.height };
    if (ref !== undefined) {
      const at = inFrame(tab, ref);
      const box = await inPage(tab, 'boxOf', [at.ref], at.frameId);
      if (!box) throw gone(ref);
      const offset = at.frameId ? ((await frameOffsets(tab)).get(at.frameId) ?? { x: 0, y: 0 }) : { x: 0, y: 0 };
      // A little of what is around it.
      part = { x: box.x + offset.x - 12, y: box.y + offset.y - 12, width: box.width + 24, height: box.height + 24 };
    } else if (area) {
      const from = inWindow(tab, area.x, area.y);
      const to = inWindow(tab, area.x + area.width, area.y + area.height);
      part = { ...from, width: to.x - from.x, height: to.y - from.y };
    }
    if (ref !== undefined || area) {
      const x = Math.max(0, part.x);
      const y = Math.max(0, part.y);
      part = { x, y, width: Math.min(view.width, part.x + part.width) - x, height: Math.min(view.height, part.y + part.height) - y };
      if (part.width < 1 || part.height < 1) throw new Error('That part isn’t in the window: scroll to it first.');
    }
    if (full) part = { x: 0, y: 0, width: view.pageWidth, height: Math.min(view.pageHeight, MAX_PAGE_SHOT) };
    // One part is shown larger, so small print can be read.
    const scale = Math.min(ref !== undefined || area ? 2 : 1, maxWidth / part.width);
    const onPage = full ? part : { ...part, x: part.x + view.scrollX, y: part.y + view.scrollY };
    // The glow, the pill and the cursor aren't part of the page: the model sees it without them.
    await inPage(tab, 'hideOverlay', [true]).catch(() => undefined);
    let data: string;
    try {
      if (firefox) {
        const capture = ext.tabs.captureTab;
        if (!capture) throw new Error('This browser can’t take a picture of a tab: read the page instead.');
        const url = await capture(tab, { format: 'jpeg', quality: 70, scale, ...(full || ref !== undefined || area ? { rect: onPage } : {}) });
        data = url.slice(url.indexOf(',') + 1);
      } else data = ((await cdp(tab, 'Page.captureScreenshot', { format: 'jpeg', quality: 70, clip: { ...onPage, scale }, ...(full ? { captureBeyondViewport: true } : {}) })) as { data: string }).data;
    } finally {
      await inPage(tab, 'hideOverlay', [false]).catch(() => undefined);
    }
    shots.set(tab, { x: part.x, y: part.y, scale, ofPage: !!full });
    return { data, width: Math.round(part.width * scale), height: Math.round(part.height * scale), ...(await describe(tab)) };
  },
};

/** The tallest picture of a whole page, in CSS pixels. */
const MAX_PAGE_SHOT = 12_000;
/** What each tab's latest screenshot showed: a point in it isn't a point of the window when it was scaled or cut. */
const shots = new Map<number, { x: number; y: number; scale: number; ofPage: boolean }>();

/** A point of the latest screenshot, in the tab's window. */
function inWindow(tab: number, x: number, y: number): Point {
  const shot = shots.get(tab);
  return shot ? { x: Math.round(shot.x + x / shot.scale), y: Math.round(shot.y + y / shot.scale) } : { x, y };
}

/** The target as it stands in the window: its point is one of the latest screenshot (which may have been of the whole page). */
async function onScreen<T extends { tab: number; ref?: number; x?: number; y?: number }>(target: T): Promise<T> {
  if (target.ref !== undefined || target.x === undefined || target.y === undefined) return target;
  const at = inWindow(target.tab, target.x, target.y);
  if (!shots.get(target.tab)?.ofPage) return { ...target, ...at };
  const view = await inPage(target.tab, 'viewportSize', []);
  const y = at.y - view.scrollY;
  if (y >= 0 && y < view.height) return { ...target, x: at.x - view.scrollX, y };
  await inPage(target.tab, 'scrollWindow', [0, y - view.height / 2]);
  const now = await inPage(target.tab, 'viewportSize', []);
  return { ...target, x: at.x - now.scrollX, y: at.y - now.scrollY };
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
