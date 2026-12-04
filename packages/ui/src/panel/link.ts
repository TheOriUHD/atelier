/**
 * The side panel of Atelier for Chrome and Atelier for Firefox (apps/browser-extension): this UI, built into the
 * extension, reaches the app's backend through the extension's worker and its native messaging connection to the desktop
 * app. The worker's side is apps/browser-extension/src/worker.ts; the messages are apps/browser-extension/src/panel-link.ts,
 * copied here (this package doesn't import the extension's files).
 */
import type { RpcMessage } from '@atelier/protocol';
import type { ReconnectingTransport } from '../lib/platform.ts';

type PanelReveal = { session?: string; settings?: string };
/** Where the panel chats: the desktop app on this computer, or the server the browser signed in to by itself. */
export type PanelSource = 'app' | 'server';
type PanelToWorker =
  | { rpc: unknown }
  | { showing: { tab: number } }
  | { share: { tab: number; session: string | null; title?: string } }
  | { title: { tab: number; title: string } }
  | { reveal: PanelReveal }
  | { chatsOn: PanelSource }
  | { retry: true };
type WorkerToPanel =
  | { state: 'open'; artifacts?: string; on?: PanelSource; choices?: PanelSource[] }
  | { state: 'offline' }
  | { state: 'closed'; problem?: string }
  | { rpc: unknown };

/** The panel's connection to the app: connecting, open, the app isn't reachable, or it answered without a connection. */
export type LinkState = { kind: 'connecting' } | { kind: 'open' } | { kind: 'offline' } | { kind: 'closed'; problem?: string };

interface Port {
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

/** The browser's extension API (Firefox's `browser`, Chrome's `chrome`), as much of it as the panel uses. */
export interface ExtensionApi {
  runtime: { connect(info: { name: string }): Port; getURL(path: string): string; openOptionsPage(): Promise<void>; getPlatformInfo(): Promise<{ os: string }> };
  tabs: {
    query(query: { active?: boolean; currentWindow?: boolean; windowId?: number }): Promise<ExtensionTab[]>;
    get(tab: number): Promise<ExtensionTab>;
    create(properties: { url: string; active?: boolean }): Promise<ExtensionTab>;
    onActivated: { addListener(listener: (info: { tabId: number; windowId: number }) => void): void };
    onUpdated: { addListener(listener: (tab: number, change: { title?: string; url?: string; favIconUrl?: string }, value: ExtensionTab) => void): void };
    onRemoved: { addListener(listener: (tab: number) => void): void };
  };
  windows: { getCurrent(): Promise<{ id?: number }> };
  storage: {
    session: { get(key: string | string[]): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> };
    local: { get(key: string | string[]): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> };
    onChanged: { addListener(listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void };
  };
}

export interface ExtensionTab {
  id?: number;
  windowId?: number;
  title?: string;
  url?: string;
  favIconUrl?: string;
}

export const extensionApi = (): ExtensionApi => {
  const g = globalThis as { browser?: ExtensionApi; chrome?: ExtensionApi };
  return (g.browser ?? g.chrome)!;
};

/** Whether this page is the extension's side panel (its own origin), not the app's window or the web app. */
export const inExtension = typeof location !== 'undefined' && (location.protocol === 'chrome-extension:' || location.protocol === 'moz-extension:');

/** How long the app has to answer the first time before the panel says the app is too old to know the panel. */
const OPEN_TIMEOUT_MS = 6_000;

const stateListeners = new Set<(state: LinkState) => void>();
let state: LinkState = { kind: 'connecting' };
let port: Port | null = null;
let send: (message: PanelToWorker) => void = () => {};

function setState(next: LinkState): void {
  state = next;
  if (next.kind === 'open') hasOpened = true;
  stateListeners.forEach((fn) => fn(next));
}

let hasOpened = false;
/** Where the app serves the artifact pages (`http://127.0.0.1:<port>/`, or the server's own); null from an app that doesn't. */
let artifactBase: string | null = null;
/** Which connection the panel chats on, and which it could (both: the person can choose). */
let on: PanelSource = 'app';
let choices: PanelSource[] = [];
const switchListeners = new Set<() => void>();
/** The tab the panel shows, told again to a worker that started anew (it groups the tab, and ungroups it when the panel closes). */
let shown: number | null = null;

export const panelLink = {
  state: () => state,
  /** Whether the app has opened the connection at least once (the chat has been shown). */
  hasOpened: () => hasOpened,
  artifactBase: () => artifactBase,
  on: () => on,
  choices: () => choices,
  /** The person chose where the panel chats (kept for the next panels). */
  chatsOn: (source: PanelSource) => {
    setState({ kind: 'connecting' });
    send({ chatsOn: source });
  },
  /** The panel now chats on the other connection: what it showed was the other backend's. */
  onSwitch(listener: () => void): () => void {
    switchListeners.add(listener);
    return () => void switchListeners.delete(listener);
  },
  /** The extension's own settings page: signing this browser in to a server. */
  openSettings: () => void extensionApi().runtime.openOptionsPage().catch(() => undefined),
  onState(listener: (state: LinkState) => void): () => void {
    stateListeners.add(listener);
    return () => void stateListeners.delete(listener);
  },
  retry: () => {
    setState({ kind: 'connecting' });
    send({ retry: true });
  },
  showing: (tab: number) => {
    shown = tab;
    send({ showing: { tab } });
  },
  share: (tab: number, session: string | null, title?: string) => send({ share: { tab, session, ...(title ? { title } : {}) } }),
  title: (tab: number, title: string) => send({ title: { tab, title } }),
  reveal: (reveal: PanelReveal) => send({ reveal }),
};

const OLDER_APP = 'This Atelier app is older than the browser panel: update the Atelier app (Settings › System).';

/** The refusal an app older than this panel sends for a call it doesn't let the panel make (today's app words it differently). */
export function olderApp(rpc: unknown): boolean {
  const error = (rpc as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return error?.code === -32601 && typeof error.message === 'string' && /isn't available from the browser's side panel/.test(error.message);
}

/** The backend connection over the worker: queued until the app has opened it, reopened when the worker comes back. */
export function panelTransport(): ReconnectingTransport {
  const messageHandlers = new Set<(m: RpcMessage) => void>();
  const closeHandlers = new Set<() => void>();
  const reconnectHandlers = new Set<() => void>();
  const statusHandlers = new Set<(c: boolean) => void>();
  const add = <T>(set: Set<T>, h: T) => (set.add(h), () => void set.delete(h));
  const queue: RpcMessage[] = [];
  let open = false;
  let openedOnce = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const down = (next: LinkState) => {
    if (open) {
      open = false;
      closeHandlers.forEach((fn) => fn());
      statusHandlers.forEach((fn) => fn(false));
    }
    setState(next);
  };

  const connect = () => {
    const current = extensionApi().runtime.connect({ name: 'panel' });
    port = current;
    send = (message) => current.postMessage(message);
    if (shown !== null) current.postMessage({ showing: { tab: shown } } satisfies PanelToWorker);
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!open && state.kind === 'connecting') setState({ kind: 'closed', problem: 'This Atelier app doesn’t know the browser panel yet: update the Atelier app.' });
    }, OPEN_TIMEOUT_MS);
    current.onMessage.addListener((raw) => {
      const message = raw as WorkerToPanel;
      if ('rpc' in message) {
        // An app from before this panel (0.10.16-beta.1) answers most of its calls with this refusal: the chat would
        // show no models and nothing else. Say what helps instead.
        if (olderApp(message.rpc)) return down({ kind: 'closed', problem: OLDER_APP });
        return messageHandlers.forEach((fn) => fn(message.rpc as RpcMessage));
      }
      if (message.state === 'open') {
        clearTimeout(timer);
        artifactBase = message.artifacts ?? null;
        const switched = openedOnce && (message.on ?? 'app') !== on;
        on = message.on ?? 'app';
        choices = message.choices ?? [on];
        if (switched) switchListeners.forEach((fn) => fn());
        open = true;
        setState({ kind: 'open' });
        for (const m of queue.splice(0)) current.postMessage({ rpc: m });
        statusHandlers.forEach((fn) => fn(true));
        if (openedOnce) reconnectHandlers.forEach((fn) => fn());
        openedOnce = true;
      } else if (message.state === 'offline') down({ kind: 'offline' });
      else if (message.state === 'closed') down({ kind: 'closed', ...(message.problem ? { problem: message.problem } : {}) });
    });
    // The worker stopped (an update of the extension, or the browser let it go): connect to the new one.
    current.onDisconnect.addListener(() => {
      if (port !== current) return;
      port = null;
      down({ kind: 'connecting' });
      setTimeout(connect, 500);
    });
  };
  connect();
  return {
    send: (m) => (open && port ? port.postMessage({ rpc: m }) : queue.push(m)),
    onMessage: (h) => add(messageHandlers, h),
    onClose: (h) => add(closeHandlers, h),
    onReconnect: (h) => add(reconnectHandlers, h),
    onStatus: (h) => add(statusHandlers, h),
  };
}
