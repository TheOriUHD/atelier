/**
 * Surface-specific plumbing: how the UI reaches the backend and how blobs are addressed.
 * Desktop talks over a MessagePort brokered by the preload; web uses a reconnecting WebSocket.
 */
import { inExtension, panelLink, panelTransport } from '../panel/link.ts';
import { loadPanelBlob, panelBlobUrl } from '../panel/blobs.ts';
import { APP, linkMessage, Liveness, onWake, reachSocket, type AppTier, type BrowserStatus, type ComputerApp, type ComputerSettings, type ComputerStatus, type DeviceLending, type LinkMessage, type RpcMessage, type Transport } from '@atelier/protocol';

export type MenuCommand = 'new-chat' | 'new-temporary-chat' | 'join-coop' | 'settings' | 'toggle-sidebar' | 'command-palette' | 'next-session' | 'find' | 'lock' | 'report-issue' | 'request-feature';

/** A change to what this computer lends the server (packages/core/src/device/lending.ts). */
export type LendingChange =
  | { kind: 'scratch'; allowed: boolean }
  | { kind: 'ssh'; host: string; allowed: boolean }
  /** A personal connector that runs a program here: allowed by what runs, taken back by id. */
  | { kind: 'connector'; id: string; allowed: true; name: string; command: string; args: string[]; envKeys: string[] }
  | { kind: 'connector'; id: string; allowed: false }
  /** An address the server may reach from here (a model or image server, or a connector, on this computer or its network). */
  | { kind: 'http'; id: string; allowed: true; baseUrl: string }
  | { kind: 'http'; id: string; allowed: false }
  | { kind: 'home'; allowed: boolean };

export interface ConnectionChoice {
  mode: 'local' | 'server';
  /** Base URL of the Atelier server, for `server` mode. */
  serverUrl?: string;
}

/** Why the Atelier server can't be reached right now (the desktop relay's diagnosis). */
export interface ConnectionProblem {
  code: string;
  message: string;
  /** macOS's Local Network switch for this app would fix it; `openNetworkSettings` opens it. */
  localNetwork?: boolean;
}

/** An Atelier server that answered on the local network (packages/core/src/device/discovery.ts). */
export interface FoundServer {
  url: string;
  host: string;
  version: string | null;
  name: string | null;
}

export type UpdateChannel = 'stable' | 'beta';

/** The desktop app's update status (apps/desktop/src/updater.ts). */
export interface UpdateStatus {
  version: string;
  channel: UpdateChannel;
  /** Whether the app looks for updates by itself; off, only "Check now" does. */
  automatic: boolean;
  state:
    | { kind: 'idle' }
    | { kind: 'checking' }
    | { kind: 'available'; version: string; manual?: boolean }
    /** `version`: the one being downloaded; older apps don't send it. */
    | { kind: 'downloading'; percent: number; version?: string }
    | { kind: 'downloaded'; version: string }
    | { kind: 'saved'; version: string }
    | { kind: 'error'; message: string }
    | { kind: 'unsupported'; reason: string };
  /** When a check last found nothing newer. */
  checkedAt: number | null;
}

interface DesktopBridge {
  platform: string;
  connect(): void;
  /**
   * How this app reaches a backend (ARCHITECTURE §21): its built-in one ("Run on this computer") or an
   * Atelier server. `mode` is null until the first-run choice. `set` saves the choice and reloads; a server address
   * without a scheme is tried over https://, then http://.
   */
  connection: {
    get(): Promise<{ mode: 'local' | 'server' | null; serverUrl: string | null }>;
    set(choice: ConnectionChoice): Promise<void>;
    /** Rejects with a message for the person unless a server answers at that address; nothing is switched. Absent in older shells. */
    check?(choice: ConnectionChoice): Promise<void>;
    /** Server mode: what is wrong with the way to the server right now, null while it works (or hasn't failed twice yet). */
    problem(): Promise<ConnectionProblem | null>;
    onProblem(handler: (problem: ConnectionProblem | null) => void): () => void;
    /** macOS: opens System Settings › Privacy & Security › Local Network. */
    openNetworkSettings(): Promise<void>;
    /** Back to the first-run choice; the built-in backend's data stays. Absent in desktop shells older than the UI bundle. */
    reset?(): Promise<void>;
  };
  /** Atelier servers on the local network, each reported as it answers; resolves with all of them within about 3 s. */
  discovery?: { scan(onFound: (server: FoundServer) => void): Promise<FoundServer[]> };
  /** Server mode: connects an identity provider to the signed-in account in a window of its own; resolves when that closes. */
  identities?: { connect(provider: { id: string; name: string }): Promise<{ status: 'connected' | 'cancelled' | 'failed'; code?: string; message?: string }> };
  /** The sign-in token for the current connection, kept in the OS keychain by the main process. */
  session: {
    /** `remembered` is false when this computer has no secure storage to keep it in: signed in for this run only. */
    save(token: string): Promise<{ remembered: boolean } | undefined>;
    /** Connects this computer's device link again with the kept sign-in (after a temporary password was changed). */
    relink?(): Promise<void>;
    clear(): Promise<void>;
  };
  /**
   * A forgotten screen lock PIN ("Run on this computer"): macOS's Touch ID removes the lock. `canUseSystem` is false
   * elsewhere, where the lock file in the data folder is deleted instead.
   */
  lock: {
    canUseSystem(): Promise<boolean>;
    removeWithSystem(): Promise<'removed' | 'cancelled' | 'unavailable'>;
  };
  /** This machine, registered as a device of the signed-in user (`devices.register`). */
  device: { id: string; name: string; platform: string };
  /**
   * Server mode: what this computer lets the server do here (ARCHITECTURE §21), changed only from these windows. `get`
   * is null on the app's own backend. Absent in desktop shells older than the UI bundle.
   */
  lending?: {
    get(): Promise<DeviceLending | null>;
    change(change: LendingChange): Promise<DeviceLending | null>;
    /** The person opened "Import from Claude Code": the server may read its connectors here for a while. Absent in older shells. */
    allowImport?(): Promise<void>;
  };
  /**
   * Computer use on this computer (ARCHITECTURE §22): its settings, and what the person allows on the cards. Only these
   * windows change it; `backend` is `local` for this computer's own sessions. Absent in desktop shells older than the UI.
   */
  /**
   * Dictation's microphone (ARCHITECTURE §27): the system's permission for this app. `ask` asks once where the system
   * asks apps (macOS) and says whether the app may use it; `openSettings` opens the system's microphone privacy page.
   * Absent in desktop shells older than the UI bundle.
   */
  microphone?: {
    ask(): Promise<boolean>;
    openSettings(): Promise<void>;
  };
  /**
   * Dictation with the Mac's own speech recognition (apps/desktop/src/speech.ts): `available` says whether this Mac can
   * (macOS 26 or later); `start` answers once it listens, or why not (`unsupported`: the Mac doesn't know the language).
   * Absent outside a Mac and in desktop shells older than the UI bundle.
   */
  speech?: {
    available(): Promise<{ available: boolean; locales: string[] }>;
    start(language: string): Promise<{ ok: true; id: number; locale: string } | { ok: false; code: string; message: string }>;
    audio(id: number, pcm: Uint8Array): void;
    stop(id: number): Promise<string>;
    cancel(id: number): void;
    onUpdate(listener: (update: unknown) => void): () => void;
  };
  /** Atelier for Chrome or Atelier for Firefox (ARCHITECTURE §22): whether the extension is connected (and in which browsers), and the Chrome build's folder for "Load unpacked". */
  browserExtension?: {
    status(): Promise<BrowserStatus & { extensionDir: string }>;
    reveal(): Promise<void>;
  };
  computer?: {
    status(): Promise<ComputerStatus>;
    settings(patch: Partial<Pick<ComputerSettings, 'enabled' | 'mode' | 'unhideOnFinish' | 'moveAway'>>): Promise<ComputerSettings>;
    deny(app: ComputerApp): Promise<ComputerSettings>;
    undeny(id: string): Promise<ComputerSettings>;
    revoke(backend: string, id: string): Promise<ComputerSettings>;
    apps(query: string): Promise<ComputerApp[]>;
    grant(input: { backend: string; sessionId: string; grants: { id: string; tier: AppTier }[]; always: boolean }): Promise<void>;
    allowControl(input: { backend: string; sessionId: string; always: boolean }): Promise<void>;
    stop(input: { backend: string; sessionId: string }): Promise<void>;
    requestPermission(kind: 'accessibility' | 'screenRecording'): Promise<ComputerStatus>;
    openPermissionSettings(kind: 'accessibility' | 'screenRecording'): Promise<void>;
    onChanged(listener: () => void): () => void;
  };
  /**
   * The computer's clock ("h12" 2:25 PM, "h23" 14:25), which the app's language doesn't tell: null when the desktop
   * couldn't read it, absent in desktop shells older than the UI bundle.
   */
  hourCycle?: 'h12' | 'h23' | null;
  /**
   * Native folder picker. Resolves to the folder's git top level (or the folder), not yet trusted; null when
   * cancelled. `trust` records it as trusted on this machine (after the person agreed), ready for `workspaces.addLocal`.
   */
  folders: { pick(): Promise<string | null>; trust(path: string): Promise<string> };
  /** Shows a file in Finder / Explorer; false unless it lies in a folder trusted on this machine. */
  files: {
    reveal(path: string): Promise<boolean>;
    /** Opens a trusted folder in Cursor or VS Code; false when it isn't trusted or the editor didn't start. */
    openIn(editor: 'cursor' | 'vscode', path: string): Promise<boolean>;
    saveBlob(sha256: string, name: string): Promise<boolean>;
    /** A native picker starting in ~/.ssh, for an SSH key; the path chosen (with ~ for the home folder), null when cancelled. */
    pickKey(): Promise<string | null>;
  };
  /**
   * Updates from the Atelier server this app is signed in to (none in "Run on this computer" mode). `download`
   * is macOS's: it saves the new disk image to Downloads. `install` restarts into a downloaded update on
   * Windows and Linux.
   */
  updates: {
    status(): Promise<UpdateStatus>;
    check(): Promise<void>;
    setChannel(channel: UpdateChannel): Promise<void>;
    setAutomatic(automatic: boolean): Promise<void>;
    download(): Promise<void>;
    install(): Promise<void>;
    onStatus(handler: (status: UpdateStatus) => void): () => void;
  };
  /** Settings › System: launch at login (answers what the system says after a change) and this computer's data folder. */
  system: {
    get(): Promise<{ openAtLogin: boolean; dataFolder: string }>;
    setOpenAtLogin(open: boolean): Promise<boolean>;
    showDataFolder(): Promise<void>;
  };
  /**
   * "Copy diagnostics": versions, the end of the main log and this computer's identifying words (so they can be hidden),
   * all raw; the window redacts before copying. Absent in desktop shells older than the UI bundle.
   */
  diagnostics?: {
    get(lines?: number): Promise<{ arch: string; electron: string; chrome: string; packaged: boolean; log: string[]; privateStrings: string[]; appFolders: string[] }>;
  };
  /**
   * Issue reports: this computer (system, hardware, monitors) and the window's picture right now. Absent in desktop
   * shells older than the UI bundle.
   */
  reports?: {
    system(): Promise<import('@atelier/protocol').ReportSystem>;
    capture(): Promise<{ mime: 'image/png'; dataBase64: string; width: number; height: number } | null>;
  };
  /**
   * Keeps the computer from sleeping while any of these sessions runs ("Keep computer awake" in a Code session's More
   * menu); an empty list lets it sleep again.
   */
  keepAwake: { set(sessionIds: string[]): void };
  /** The Code Browser pane's pages (`<webview>`s the main process hardens; apps/desktop/src/browser.ts). */
  browser: {
    /** A page asked for a new window; the pane showing it opens `url` as a tab. */
    onOpen(handler: (event: { webContentsId: number; url: string }) => void): () => void;
    /** A page started a download, which was refused. */
    onDownloadBlocked(handler: (event: { webContentsId: number; filename: string }) => void): () => void;
    /** A page's icon as a data URL, fetched in the pane's own session; null if it isn't a small image. */
    favicon(url: string): Promise<string | null>;
    /** A picture (JPEG) of one of this window's pages; null if it can't be taken. Absent in older desktop shells. */
    capture?(webContentsId: number): Promise<{ dataBase64: string; width: number; height: number } | null>;
    /**
     * The origin a workspace's files are served under to the pane in this window (`atelier-files://<grant>/`). Absent
     * in desktop shells older than the UI bundle.
     */
    serve?(workspaceId: string): Promise<string>;
    /** Who reads those files when a page asks: base64 bytes, or null when the file can't be read. */
    setFileReader?(reader: (request: { workspaceId: string; path: string }) => Promise<string | null>): void;
  };
  /** Brings this window to the front (after a notification was clicked). */
  focusWindow(): void;
  /** The number on the Dock or taskbar icon; 0 clears it. Absent in older shells. */
  setBadge?(count: number): void;
  /** The quick question's window, asked from inside it. Absent in older shells. */
  quick?: {
    /** The box's height as its content needs it. */
    resize(height: number): void;
    /** The bar follows the pointer (its place on the screen) while it is dragged; null: let go. Absent in older shells. */
    move?(at: { x: number; y: number } | null): void;
    /** It shows a chat now (or no longer). */
    conversation(on: boolean): void;
    hide(): void;
    /** Opens it, or puts it away: for a system that gives an app no key of its own. Absent in older shells. */
    toggle?(): void;
    /** Opens the chat in Atelier's own window and puts this one away. */
    openInApp(sessionId: string): void;
    onFresh(handler: () => void): () => void;
    onShown(handler: () => void): () => void;
    /** A box the person dragged over the screen, or why there is no picture of it. */
    onShot(handler: (shot: { png: Uint8Array<ArrayBuffer> } | { problem: string }) => void): () => void;
    /** macOS: where Atelier is allowed to see the screen. */
    allowScreen(): void;
  };
  /** Another window of the app on a route ("#/code/<id>"). */
  openWindow(hash: string): Promise<boolean>;
  /**
   * A task's live view popped out: a small window that stays on top, one per session. Absent in desktop shells older
   * than the UI bundle.
   */
  openLiveView?(sessionId: string): Promise<boolean>;
  onMenu(handler: (command: MenuCommand) => void): () => void;
  /**
   * The keyboard shortcuts in force (Settings › Shortcuts), so the native menu's accelerators follow them; null
   * is a shortcut turned off. Absent in desktop shells older than the UI bundle, which keep the default accelerators.
   */
  setShortcuts?(bindings: Record<string, string | null>): void;
  setTheme(theme: 'light' | 'dark'): void;
  openExternal(url: string): void;
}

declare global {
  interface Window {
    atelierDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window !== 'undefined' ? window.atelierDesktop : undefined;
export const surface: 'desktop' | 'web' = desktop ? 'desktop' : 'web';
export const os: string = desktop?.platform ?? (navigator.userAgent.includes('Mac') ? 'darwin' : navigator.userAgent.includes('Win') ? 'win32' : 'linux');
export const isMac = os === 'darwin';
/** What the system calls the place files are shown in. */
export const FILE_MANAGER = isMac ? 'Finder' : os === 'win32' ? 'Explorer' : 'file manager';
export const REVEAL_LABEL = isMac ? 'Show in Finder' : os === 'win32' ? 'Show in Explorer' : 'Show in folder';

export function blobUrl(sha256: string): string {
  // The browser extension's side panel gets files from the app (panel/blobs.ts).
  if (inExtension) return panelBlobUrl(sha256);
  return surface === 'desktop' ? `${APP.scheme}-blob://${sha256}` : new URL(`api/blobs/${sha256}`, document.baseURI).toString();
}

/** The stored file an address made by `blobUrl` points at (the desktop's scheme or the server's /api/blobs), if it is one. */
export function blobOfUrl(src: string): string | null {
  return /^(?:[a-z]+-blob:\/\/|[^?#]*\/api\/blobs\/)([0-9a-f]{64})(?:[?#/]|$)/i.exec(src)?.[1] ?? null;
}

/** Saves a stored file under `name`: a Save dialog on the desktop, a download in the browser. */
export async function saveBlob(sha256: string, name: string): Promise<void> {
  if (desktop) {
    await desktop.files.saveBlob(sha256, name);
    return;
  }
  const link = document.createElement('a');
  link.href = inExtension ? ((await loadPanelBlob(sha256)) ?? '#') : blobUrl(sha256);
  link.download = name;
  link.click();
}

/** The sandboxed artifact page. Packaged desktop builds serve it from its own scheme; dev and web use a sibling path. */
export function artifactRuntimeUrl(): string {
  // The side panel: the app serves these pages on 127.0.0.1 (apps/desktop/src/browser/artifact-pages.ts).
  // An app too old to serve them leaves the frame on a page of the extension that isn't there.
  if (inExtension) return new URL('artifact-runtime/index.html', panelLink.artifactBase() ?? `${location.origin}/no-artifact-pages/`).toString();
  return location.protocol === 'app:'
    ? `${APP.scheme}-artifact://ui/artifact-runtime/index.html`
    : new URL('artifact-runtime/index.html', document.baseURI).toString();
}

export interface ReconnectingTransport extends Transport {
  /** Fires after the connection is re-established (not on the first connect). */
  onReconnect(handler: () => void): () => void;
  onStatus(handler: (connected: boolean) => void): () => void;
}

function hub() {
  const messageHandlers = new Set<(m: RpcMessage) => void>();
  const closeHandlers = new Set<() => void>();
  const reconnectHandlers = new Set<() => void>();
  const statusHandlers = new Set<(c: boolean) => void>();
  const add = <T>(set: Set<T>, h: T) => (set.add(h), () => void set.delete(h));
  return {
    messageHandlers,
    closeHandlers,
    reconnectHandlers,
    statusHandlers,
    api: {
      onMessage: (h: (m: RpcMessage) => void) => add(messageHandlers, h),
      onClose: (h: () => void) => add(closeHandlers, h),
      onReconnect: (h: () => void) => add(reconnectHandlers, h),
      onStatus: (h: (c: boolean) => void) => add(statusHandlers, h),
    },
  };
}

/** How long an attempt to connect may hang before a wake-up starts another. */
const STUCK_MS = 3_000;

/**
 * Calls `look` at the moments a connection may have come back or died unseen: a new network, the window in view or in use
 * again, the computer awake (`woke`: what was on its way before is likely lost).
 */
function atWakeUps(look: (woke: boolean) => void): void {
  window.addEventListener('online', () => look(true));
  window.addEventListener('focus', () => look(false));
  document.addEventListener('visibilitychange', () => document.hidden || look(false));
  onWake(() => look(true));
}

/** Exported for tests. */
export function desktopTransport(bridge: Pick<DesktopBridge, 'connect'>): ReconnectingTransport {
  const h = hub();
  let port: MessagePort | null = null;
  const queue: RpcMessage[] = [];
  let connectedOnce = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Server mode: the relay on the other end says whether the server can be reached. */
  let relay = false;
  const connect = () => {
    timer = undefined;
    bridge.connect();
  };
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || (event.data as { type?: string } | null)?.type !== 'atelier:backend-port' || !event.ports[0]) return;
    const current = (port = event.ports[0]);
    relay = false;
    current.onmessage = (e: MessageEvent<RpcMessage | LinkMessage>) => {
      const about = linkMessage(e.data);
      // A port counts as healthy once the backend answers on it; until then each retry waits longer.
      if (about?.link !== 'down') attempt = 0;
      if (about) {
        relay = true;
        if (port === current && (about.link === 'up' || about.link === 'down')) h.statusHandlers.forEach((fn) => fn(about.link === 'up'));
        return;
      }
      h.messageHandlers.forEach((fn) => fn(e.data as RpcMessage));
    };
    // The backend process restarted, or in server mode the relay's socket dropped: ask for a new port.
    current.addEventListener('close', () => {
      if (port !== current) return;
      port = null;
      h.closeHandlers.forEach((fn) => fn());
      h.statusHandlers.forEach((fn) => fn(false));
      timer = setTimeout(connect, Math.min(10_000, 250 * 2 ** attempt++));
    });
    current.postMessage({ link: 'hello' } satisfies LinkMessage);
    for (const m of queue.splice(0)) current.postMessage(m);
    h.statusHandlers.forEach((fn) => fn(true));
    if (connectedOnce) h.reconnectHandlers.forEach((fn) => fn());
    connectedOnce = true;
  });
  bridge.connect();
  atWakeUps((woke) => {
    if (port) return relay ? port.postMessage({ link: 'check', woke } satisfies LinkMessage) : undefined;
    if (!timer) return;
    clearTimeout(timer);
    attempt = 0;
    connect();
  });
  return {
    send: (m) => (port ? port.postMessage(m) : queue.push(m)),
    ...h.api,
  };
}

/** Exported for tests. */
export function webSocketTransport(): ReconnectingTransport {
  const h = hub();
  const url = new URL('api/ws', document.baseURI);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket: WebSocket | null = null;
  let open = false;
  let connectedOnce = false;
  let attempt = 0;
  let startedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const queue: RpcMessage[] = [];

  const status = (up: boolean) => h.statusHandlers.forEach((fn) => fn(up));
  const post = (m: RpcMessage) => {
    live.sent(m);
    socket!.send(JSON.stringify(m));
  };
  const live = new Liveness({
    send: post,
    sending: () => socket?.bufferedAmount ?? 0,
    reach: (signal) => reachSocket(() => new WebSocket(url), signal),
    dead: () => {
      attempt = 0;
      drop();
      connect();
    },
    silent: (on) => status(!on),
    watched: () => !document.hidden,
  });

  /** The current socket is over: calls that waited for an answer fail, new ones wait for the next socket. */
  const drop = () => {
    const last = socket;
    const was = open;
    socket = null;
    open = false;
    live.stop();
    last?.close();
    if (was) h.closeHandlers.forEach((fn) => fn());
    status(false);
  };

  const connect = () => {
    clearTimeout(timer);
    timer = undefined;
    startedAt = Date.now();
    const current = (socket = new WebSocket(url));
    current.onopen = () => {
      if (socket !== current) return;
      open = true;
      attempt = 0;
      live.start();
      for (const m of queue.splice(0)) post(m);
      status(true);
      if (connectedOnce) h.reconnectHandlers.forEach((fn) => fn());
      connectedOnce = true;
    };
    current.onmessage = (e: MessageEvent<string>) => {
      if (socket !== current) return;
      let m: RpcMessage;
      try {
        m = JSON.parse(e.data) as RpcMessage;
      } catch {
        return; // Ignore malformed frames.
      }
      if (!live.heard(m)) h.messageHandlers.forEach((fn) => fn(m));
    };
    current.onclose = () => {
      if (socket !== current) return;
      drop();
      timer = setTimeout(connect, Math.min(10_000, 250 * 2 ** attempt++));
    };
  };
  connect();
  atWakeUps((woke) => {
    if (open) return live.ask(woke);
    // An attempt that just began goes on; one that hangs (its network is gone) makes room for another.
    if (!timer && Date.now() - startedAt < STUCK_MS) return;
    attempt = 0;
    const stuck = socket;
    socket = null;
    stuck?.close();
    connect();
  });
  return {
    send: (m) => (open && socket ? post(m) : queue.push(m)),
    ...h.api,
  };
}

let transport: ReconnectingTransport | null = null;
export function getTransport(): ReconnectingTransport {
  // The browser extension's side panel reaches the backend through the extension (src/panel/link.ts).
  transport ??= desktop ? desktopTransport(desktop) : inExtension ? panelTransport() : webSocketTransport();
  return transport;
}

export function openExternal(url: string): void {
  if (desktop) desktop.openExternal(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}
