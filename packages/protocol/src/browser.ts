/**
 * Atelier for Chrome and Atelier for Firefox (docs/ARCHITECTURE.md §22): the browser extension that works in web pages for
 * computer use, in tabs of its own. The core's Browser tool asks the desktop app's main process, which passes each call
 * through the native messaging host to the extension. The same methods are used on every hop.
 */

/** The native messaging host's name, as registered with each browser (Chromium's and Firefox's `NativeMessagingHosts`). */
export const BROWSER_HOST_NAME = 'dev.atelier.browser';

/**
 * The extension ids allowed to reach the host: the unpacked build's (its manifest carries a public key, so the id is the
 * same on every computer) and the Chrome Web Store's (apps/browser-extension/store/listing.md).
 */
export const BROWSER_EXTENSION_IDS = ['ehblmofeglpkfcaejllehbbhhddchefk', 'efpchbhecdgeeadmefahpgidnfplajln'] as const;

/**
 * Atelier for Firefox's add-on id (its manifest's `browser_specific_settings.gecko.id`): the same for the build on
 * addons.mozilla.org and one loaded by hand, and the one Firefox's host manifest allows (`allowed_extensions`).
 */
export const FIREFOX_EXTENSION_ID = 'atelier@atelierhq.dev';

/**
 * How the extension's browser runs input: `trusted` through Chrome's debugger (clicks and typing as from the person, in a
 * background tab too), `page` inside the page (Firefox, which has no debugger for extensions: ordinary events that most
 * sites take, but that a few ignore).
 */
export type BrowserInput = 'trusted' | 'page';

/** Protocol version, sent in the extension's hello; a mismatch is reported in Settings, not guessed around. */
export const BROWSER_PROTOCOL_VERSION = 1;

/**
 * The extension version that groups tabs by chat, shows the glow and the steps in the page, and reads long pages in parts
 * (`tabs.open` and `tabs.list` with `session`, `tabs.closeSession`, `tabs.rename`, `overlay.*`, `page.read` with `from`). An
 * older extension ignores the new parameters and doesn't know the new methods, so the core asks only one that is this
 * version or newer for them (`browserFeatures`).
 */
export const BROWSER_SESSIONS_SINCE = '0.2.0';

/**
 * The extension version with a cursor of its own, uploads, dragging, hovering, waiting, setting a field's value, a page's
 * console and requests, another window size, and elements inside frames and shadow roots (`page.hover`, `page.drag`,
 * `page.file`, `page.upload`, `page.download`, `page.wait`, `page.set`, `page.log`, `page.view`). An older one says that it
 * doesn't know them.
 */
export const BROWSER_TOOLS_SINCE = '0.6.0';

/** A chat, as the extension shows it: its tab group is named after it, and the steps panel in the page says its name. */
export interface BrowserSession {
  id: string;
  title: string;
}

/**
 * What the connected extension can do, from the version it reports. (A plain x.y.z comparison of its own: the extension
 * imports this module alone, and versions.ts would bring zod with it.)
 */
export function browserFeatures(extensionVersion: string | undefined): { sessions: boolean; tools: boolean } {
  const parts = (v: string) => v.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const have = parts(extensionVersion ?? '0');
  const atLeast = (version: string) => {
    const since = parts(version);
    let newer = 0;
    for (let i = 0; i < 3 && newer === 0; i++) newer = (have[i] ?? 0) - (since[i] ?? 0);
    return !!extensionVersion && newer >= 0;
  };
  return { sessions: atLeast(BROWSER_SESSIONS_SINCE), tools: atLeast(BROWSER_TOOLS_SINCE) };
}

/** One element of a page the model can act on, by `ref` (valid until the page changes; read again after a navigation). */
export interface BrowserElement {
  ref: number;
  /** ARIA role, or the tag where it has none: link, button, textbox, checkbox, combobox, option, heading… */
  role: string;
  /** Its accessible name: the label, text, alt or title (cut to 120 characters). */
  name: string;
  /** A field's current value, a checkbox's state, a select's chosen option. */
  value?: string;
  /** The URL a link goes to. */
  href?: string;
  /** Disabled or read-only, so it can't be used. */
  disabled?: boolean;
  /** In the viewport now; the others are scrolled into view before they are used. */
  visible: boolean;
  /** The site of the page embedded in this one that it is in (0.6.0 on). */
  frame?: string;
}

export interface BrowserTab {
  tab: number;
  url: string;
  title: string;
  /** In `tabs.list` (0.3.0 on): the name of the tab group it is in, its chat's. */
  group?: string;
  /**
   * In `tabs.list` (0.4.0 on): the person's own tab, shared with the chat from Atelier's side panel. It is read and used
   * like the chat's own tabs, but it isn't Atelier's to close, and it stays out of the chat's tab group.
   */
  shared?: boolean;
  /** In `tabs.list` (0.6.0 on): the person is looking at it (the front tab of a window that isn't minimized). */
  front?: boolean;
  /** After an action (0.6.0 on): what the model should know about it, such as what covered the button or what the page asked. */
  note?: string;
}

export interface BrowserPage extends BrowserTab {
  /** The page's text, as read (`read` with `text`), from `from` on, cut to `maxChars`; `truncated` when there was more. */
  text?: string;
  truncated?: boolean;
  /** How long the whole text is, in characters (0.2.0 on): with `from`, a long page is read in parts. */
  textLength?: number;
  /** The elements that can be used (links, buttons, fields, …) in reading order, up to `maxElements`. */
  elements?: BrowserElement[];
  /** Where the page is scrolled to, and how tall it and the window are, in CSS pixels (0.6.0 on). */
  scroll?: { y: number; height: number; view: number };
}

/** One line of a page's console, or a request it made (`page.log`). */
export interface BrowserLogEntry {
  /** error, warning, log … ; for a request its status, or "failed". */
  level: string;
  text: string;
  /** Where it came from: a script and line, or the request's address. */
  source?: string;
}

export interface BrowserTarget {
  tab: number;
  /** An element from the latest `read` or `find`; or a point in the page's CSS pixels, from a screenshot. */
  ref?: number;
  x?: number;
  y?: number;
}

export interface BrowserMethods {
  /** Whether an extension is connected, and which browser it is in. */
  status: { params: Record<string, never>; result: BrowserStatus };
  /**
   * Opens a tab of Atelier's own in the background and waits for the page to load. With `session` (0.2.0 on) it goes in
   * that chat's tab group, named after the chat; without, in one group called "Atelier".
   */
  'tabs.open': { params: { url: string; session?: BrowserSession }; result: BrowserTab };
  /** Atelier's own tabs; with `session` (0.2.0 on), only that chat's. */
  'tabs.list': { params: { session?: string }; result: { tabs: BrowserTab[] } };
  'tabs.close': { params: { tab: number }; result: Record<string, never> };
  /** Closes every tab of a chat (0.2.0 on): when the chat is deleted or archived. */
  'tabs.closeSession': { params: { session: string }; result: { closed: number } };
  /** The chat has a new name (0.2.0 on): its tab group takes it, unless the person renamed the group. */
  'tabs.rename': { params: { session: BrowserSession }; result: Record<string, never> };
  /**
   * A step of a chat's work in one of its tabs (0.2.0 on): that tab glows orange at its edges and shows the chat's steps
   * at its bottom left, the newest as the one under way; the chat's other tabs stop glowing. The glow goes by itself
   * after a few idle minutes, or when the desktop app disconnects.
   */
  'overlay.step': { params: { session: BrowserSession; tab: number; step: string }; result: Record<string, never> };
  /** The chat's turn ended (0.2.0 on): the glow fades; the steps say "Done", or that it waits for the person's answer. */
  'overlay.end': { params: { session: string; state: 'done' | 'waiting' }; result: Record<string, never> };
  'page.navigate': { params: { tab: number; url: string }; result: BrowserTab };
  'page.back': { params: { tab: number }; result: BrowserTab };
  /** The page's text and/or its usable elements; `from` (0.2.0 on) starts the text further in, for a long page. */
  'page.read': { params: { tab: number; text?: boolean; elements?: boolean; maxChars?: number; maxElements?: number; from?: number }; result: BrowserPage };
  /** Elements whose name, value or role contains `query` (case-insensitive). */
  'page.find': { params: { tab: number; query: string; maxElements?: number }; result: BrowserPage };
  /** `button`, `modifiers` and `accept` from 0.6.0 on; `accept`: OK, not Cancel, to what the page asks about it. */
  'page.click': { params: BrowserTarget & { count?: number; button?: 'left' | 'right' | 'middle'; modifiers?: string[]; accept?: boolean }; result: BrowserTab };
  /** Moves the pointer there and leaves it (0.6.0 on), as every method below that says so. */
  'page.hover': { params: BrowserTarget; result: BrowserTab };
  /** Drags from the target to another element or point; `touch`: a finger's swipe instead of the mouse. */
  'page.drag': { params: BrowserTarget & { to: { ref?: number; x?: number; y?: number }; touch?: boolean }; result: BrowserTab };
  /** A file for `page.upload`, in base64 pieces (the browser takes at most 1 MB in one message). */
  'page.file': { params: { tab: number; file: string; name: string; mime: string; data: string; last?: boolean }; result: Record<string, never> };
  /** Gives the page those files: in a file field, through the button that opens the file picker, or dropped on the target. */
  'page.upload': { params: Partial<BrowserTarget> & { tab: number; files: string[] }; result: BrowserTab & { how: 'chosen' | 'dropped' } };
  /**
   * Gets the file behind a link or a button (or at `url`, with the person's sign-in there), or the page as a PDF (Chrome).
   * `chat` keeps it for `page.downloaded`; `downloads` leaves it to the browser, which saves it where it saves all.
   */
  'page.download': { params: Partial<BrowserTarget> & { tab: number; url?: string; pdf?: boolean; to?: 'chat' | 'downloads' }; result: BrowserTab & { file?: { id: string; name: string; mime: string; size: number }; saving?: string } };
  /** A piece of a file `page.download` got, in base64; the last one lets go of it. */
  'page.downloaded': { params: { tab: number; file: string; at: number }; result: { data: string; last: boolean } };
  /** Until the text (or address) is there, or the text is gone; `met` false when it took longer than `ms`. */
  'page.wait': { params: { tab: number; text?: string; gone?: string; url?: string; ms?: number }; result: BrowserTab & { met: boolean } };
  /** Sets a field a person fills with a control of the browser's (a date, a time, a colour, a slider), or ticks a box. */
  'page.set': { params: BrowserTarget & { value: string }; result: BrowserTab };
  /** The page's console or its requests, since it was first asked for (Chrome only). */
  'page.log': { params: { tab: number; what: 'console' | 'network' }; result: { tab: number; entries: BrowserLogEntry[]; started: boolean } };
  /** Shows the page as in a window of this size (Chrome only); without one, as it was. */
  'page.view': { params: { tab: number; width?: number; height?: number }; result: BrowserTab };
  /** Types where a click on the target puts the cursor (or where the focus is, without a target). */
  'page.type': { params: BrowserTarget & { text: string; replace?: boolean; submit?: boolean }; result: BrowserTab };
  /** A key or a chord, `["Enter"]`, `["Meta","a"]`, pressed in the page. */
  'page.key': { params: { tab: number; keys: string[] }; result: BrowserTab };
  'page.scroll': { params: BrowserTarget & { dy: number; dx?: number }; result: BrowserTab };
  /** Chooses an option of a `<select>` by its text or value. */
  'page.select': { params: BrowserTarget & { option: string }; result: BrowserTab };
  /**
   * A JPEG of the tab as it is, at most `maxWidth` CSS pixels wide (base64). From 0.6.0 on: of one element or part of the
   * window, larger, or of the whole page (`full`).
   */
  'page.screenshot': { params: { tab: number; maxWidth?: number; ref?: number; area?: { x: number; y: number; width: number; height: number }; full?: boolean }; result: { data: string; width: number; height: number; tab: number; url: string; title: string } };
}

export interface BrowserStatus {
  connected: boolean;
  /** "Google Chrome 132", "Brave 1.74", "Firefox 158" … as the extension reports it. */
  browser?: string;
  extensionVersion?: string;
  /** How it runs input (absent from extensions before 0.3.0, which are all Chrome's: trusted). */
  input?: BrowserInput;
  /** Other browsers connected at the same time: Atelier uses the one the person used last (and a chat's tabs stay where they are). */
  others?: { browser: string; extensionVersion: string }[];
  /** Why it isn't connected, in the person's words ("The extension isn't installed", "Atelier for Chrome is out of date"). */
  problem?: string;
  /** The extension installs connected (0.5.0 on), so a server offers a browser linked both directly and through this app once. */
  installIds?: string[];
}

export type BrowserMethod = keyof BrowserMethods;

/** A request on the native messaging channel and over the host's socket. */
export interface BrowserRequest {
  id: number;
  method: BrowserMethod;
  params: unknown;
}

export interface BrowserResponse {
  id: number;
  result?: unknown;
  error?: string;
}

/** The extension's first message once connected; `engine` and `input` from 0.3.0 on, `installId` from 0.5.0. */
export interface BrowserHello {
  hello: { protocol: number; extensionVersion: string; browser: string; engine?: 'chromium' | 'gecko'; input?: BrowserInput; installId?: string };
}

/**
 * The desktop app's answer to the extension's hello (0.5.0 on): this computer, so the extension signed in to a server by
 * itself names itself after it ("Chrome on Ada's MacBook") and tells that server it sits here (`deviceId`, the app's own
 * device id), and the server the app is signed in to, if any (the side panel's "Chats on" default).
 */
export interface BrowserHostInfo {
  host: { deviceId: string; computer: string; server: string | null };
}

/** Sent by the extension (0.3.0 on) when one of its browser's windows gets the focus: the browser the person is using now. */
export interface BrowserFocus {
  focus: true;
}

// ---------------------------------------------------------------- the side panel (0.4.0 on)

/**
 * The extension's side panel (Chrome's side panel, Firefox's sidebar): Atelier's chat next to the page. Each open panel
 * is a connection of its own to the desktop app's backend (or, in server mode, to the server it is signed in to), the
 * same as one of the app's windows, carried on the extension's native messaging connection as `panel` messages:
 *
 *   extension → app   { panel: { id, open: true } }        a panel opened: the app opens a backend connection for it
 *                     { panel: { id, message } }           a JSON-RPC message from the panel (panelMayCall)
 *                     { panel: { id, reveal } }            show this chat (or a settings page) in the app's window
 *                     { panel: { id, close: true } }       the panel closed
 *   app → extension   { panel: { id, opened: true } }      ready: its calls go through
 *                     { panel: { id, message } }           a JSON-RPC message to the panel (answers and events)
 *                     { panel: { id, part, last? } }       a message too long for one native message, in pieces
 *                     { panel: { id, closed: true, problem? } }   no connection (the app isn't signed in), or it ended
 *
 * The browser takes at most 1 MB in one message from the app, and a chat's snapshot can be longer: the app sends such a
 * message as its JSON text in parts of PANEL_PART characters, and the extension puts them together.
 *
 * An app older than this ignores `panel` messages: the panel says so when no `opened` comes.
 */
export interface BrowserPanelEnvelope {
  panel: {
    id: string;
    open?: true;
    opened?: true;
    /**
     * With `opened`: where the app serves the pages that show artifacts and inline visuals to the panel
     * (`http://127.0.0.1:<port>/`). Extension pages may not run their scripts, so the app serves them, as it does to its window.
     */
    artifacts?: string;
    close?: true;
    closed?: true;
    problem?: string;
    message?: unknown;
    part?: string;
    last?: true;
    reveal?: PanelReveal;
  };
}

/** What the panel asks the app's window to show: a chat, or a page of its settings. */
export interface PanelReveal {
  session?: string;
  settings?: string;
}

/**
 * A stored file (a picture, a video) for the panel, which can't reach the app's `atelier-blob:` files: a JSON-RPC
 * request the app answers itself with `{ mime, dataBase64 }`, never passed to the backend.
 */
export const PANEL_BLOB_METHOD = 'panel.blob';
/** The largest file the panel gets this way (its base64, in parts, has to fit the browser's 64 MB extension message). */
export const PANEL_BLOB_MAX = 32 * 1024 * 1024;

/** Characters of a message's JSON in one part (escaped, at most 6 bytes each: well under the browser's 1 MB). */
export const PANEL_PART = 120_000;

/**
 * The panel is the app's own chat, so it calls what a chat window calls. What it may not: anything about the account and
 * its sign-in, the server, other people, the person's providers, keys and settings, folders, terminals, git and
 * plugins. Those stay in the app, where the person sees them; the app refuses them from the browser.
 */
const PANEL_DENIED_PREFIXES = [
  'auth.', 'lock.', 'network.', 'account.', 'devices.', 'users.', 'invites.', 'audit.', 'server.', 'oidc.', 'secrets.',
  'chatgpt.', 'copilot.', 'shares.', 'claudeCode.', 'openrouter.', 'privacy.', 'ssh.', 'github.',
  'codespaces.', 'git.', 'terminals.', 'developer.', 'push.',
];
const PANEL_ALLOWED_IN_DENIED = new Set([
  'auth.status', 'lock.status', 'account.get', 'chatgpt.status', 'copilot.status', 'claudeCode.status',
  'openrouter.status',
]);
const PANEL_DENIED = new Set([
  'scheduled.create', 'scheduled.update', 'scheduled.run',
  'app.launch', 'instructions.set', 'settings.set', 'settings.reset', 'prefs.reset',
  'providers.detect', 'providers.test', 'providers.save', 'providers.remove',
  'imageProviders.detect', 'imageProviders.test', 'imageProviders.tryImage', 'imageProviders.trySound', 'imageProviders.save', 'imageProviders.remove', 'imageProviders.parseWorkflow',
  'personalProviders.detect', 'personalProviders.test', 'personalProviders.save', 'personalProviders.remove', 'personalProviders.probeTools',
  'personalImageProviders.detect', 'personalImageProviders.test', 'personalImageProviders.save', 'personalImageProviders.remove',
  'models.probeTools', 'plugins.setEnabled', 'plugins.install', 'plugins.uninstall', 'skills.install', 'skills.uninstall',
  'workspaces.addLocal', 'workspaces.addSsh', 'workspaces.addCodespace', 'workspaces.trust', 'workspaces.remove',
  'connectors.save', 'connectors.remove', 'connectors.import', 'mcp.import', 'memory.import',
  'decisions.testService', 'decisions.saveService', 'decisions.removeService', 'decisions.resetComparison', 'limits.everyone',
]);

/** Whether the side panel may call this backend method. */
export function panelMayCall(method: string): boolean {
  if (PANEL_DENIED.has(method)) return false;
  if (PANEL_ALLOWED_IN_DENIED.has(method)) return true;
  return !PANEL_DENIED_PREFIXES.some((prefix) => method.startsWith(prefix));
}

/**
 * What a sign-in of the browser extension itself (client kind `extension`) may call on a server: what its side panel may,
 * and signing itself out. The server refuses the rest.
 */
export function extensionMayCall(method: string): boolean {
  return method === 'auth.logout' || panelMayCall(method);
}

/** The tab a side-panel chat is about, as its hidden note tells the model. */
export interface PanelTab {
  tab: number;
  url: string;
  title: string;
}

/**
 * The note that goes with each message sent from the side panel (a context part: the model reads it, the transcript
 * doesn't show it): which of the person's tabs they are looking at, now shared with the chat.
 */
export function panelNote(tab: PanelTab): string {
  const title = tab.title.replace(/\s+/g, ' ').trim().slice(0, 200) || 'untitled';
  return [
    `The person is writing from Atelier's side panel in their browser, next to their own tab ${tab.tab}: "${title}" (${tab.url.slice(0, 500)}).`,
    `They shared that tab with this chat. When they mean "this page" or what they are looking at, use the Browser tool on tab ${tab.tab} (read it first; act in it when they ask you to) instead of opening the page again in a tab of your own. It is their tab: don't close it.`,
  ].join(' ');
}
