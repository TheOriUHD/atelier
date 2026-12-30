/**
 * Electron main process: window chrome, custom protocols, menus and OS integration only.
 * All application logic runs in a utility process: the embedded backend (backend.ts), or in server mode
 * a relay to the Atelier server (remote.ts).
 */
import { MacSpeech } from './speech.ts';
import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, MessageChannelMain, nativeImage, nativeTheme, net, Notification, powerMonitor, powerSaveBlocker, protocol, safeStorage, screen, session, shell, systemPreferences, utilityProcess, webContents, type UtilityProcess, type WebContents } from 'electron';
import { AppWindows } from './app-windows.ts';
import { QuickBox, quickSize } from './quick-box.ts';
import { Snip, SNIP_PAGE } from './snip.ts';
import { roundedShape } from './computer/overlay-shape.ts';
import { shortcutIcon, windowIconOption } from './app-icon.ts';
import { fileExists, repairShortcuts, shortcutPaths } from './shortcuts.ts';
import { connectIdentity } from './connect-identity.ts';
import { autoUpdater } from 'electron-updater';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, hostname, networkInterfaces, userInfo } from 'node:os';
import { basename, join, normalize, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { APP, AppTier, artifactRuntimeCsp, blobHeaders, blobResponse, ComputerApp, ComputerMode, shortcutBindings, ShortcutPrefs, toAccelerator, type BrowserMethods, type ControllerMethods, type PanelReveal, type ShortcutBindings, type ShortcutId } from '@atelier/protocol';
import type { BackendToMain, MainToBackend, MenuCommand } from './bridge.ts';

import { BROWSER_PARTITION, attachGuest, capturePage, fetchFavicon, hardenWebview, prepareBrowserSession, type BrowserEvents } from './browser.ts';
import { healthCheck, resolveConnection, scanNetwork, type Connection, type LinkProblem } from '@atelier/core/device';
import { localConfigDir, localDataDir } from './data-dir.ts';
import { readTrustedFolders, trustedPath } from '@atelier/core/device';
import { KeepAwake } from './keep-awake.ts';
import { windowsSystemAwake } from './system-awake.ts';
import { FileReads, PAGES_PRIVILEGES, PAGES_SCHEME, WorkspacePages } from './workspace-pages.ts';
import { loginItem } from './login-item.ts';
import { MacWidgets } from './mac-widgets.ts';
import { applyLending, changeLending, LendingChange, readLending } from '@atelier/core/device';
import { backendSystem } from '@atelier/core/device';
import { capturedPicture, clientSystem } from './report-info.ts';
import { loginShellPath, mergePaths } from './shell-path.ts';
import { parseShortTime, systemHourCycle, type HourCycle } from './clock.ts';
import { createBundleSwap } from './bundle-swap.ts';
import { createUpdates, inertUpdater, type Updater } from './updater.ts';
import { ComputerController } from './computer/controller.ts';
import { startBrowserBridge, type BrowserBridge, type PanelLink } from './browser/bridge.ts';
import { startArtifactPages, type ArtifactPages } from './browser/artifact-pages.ts';
import { ComputerHelper } from './computer/helper.ts';
import { createOverlay, type ScreenOverlay } from './computer/overlay.ts';
import { stepAside, stepBack } from './computer/step-aside.ts';
import { displayFor, isOn, moveAway, moveBack, type Moved } from './computer/move-away.ts';
import { collectDesktopDiagnostics } from './diagnostics.ts';
import { addContextMenu } from './context-menu.ts';
import { editorCommand } from './open-in.ts';
import { spellingLanguages } from './spelling.ts';
import { MIN_WINDOW, placeWindow, readPlace, writePlace } from './window-place.ts';
import { describe, logMain, openMainLog, readMainLogTail } from './main-log.ts';
import {
  clearConnection,
  clearToken,
  loadConnection,
  loadDevice,
  loadToken,
  loadUpdateSettings,
  saveConnection,
  saveToken,
  saveUpdateSettings,
  tokenTarget,
  trustedFoldersFile,
  trustFolder,
  lendingFile,
  computerSettingsFile,
  sshDir,
  workspaceRoot,
  type Device,
} from './user-data.ts';

const DEV_URL = process.env.ATELIER_DEV_URL;
const UI_DIR = join(import.meta.dirname, 'ui');
const isMac = process.platform === 'darwin';
/** electron-builder.yml's `appId`, which the Windows installer gives its shortcuts as their app id. */
const WINDOWS_APP_ID = 'dev.atelier.app';

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  // corsEnabled: pages may read a stored file's bytes, not just show it (Copy on an image), with the header blobResponse sets.
  { scheme: `${APP.scheme}-blob`, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  { scheme: `${APP.scheme}-artifact`, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: PAGES_SCHEME, privileges: PAGES_PRIVILEGES },
]);

// The name first: the profile folder (userData) and the single-instance lock take their name from it, not from the package's.
app.setName(APP.name);
// Windows shows an app's notifications only under the app id its Start menu shortcut carries (the installer's, from
// electron-builder's `appId`); without it every notification is dropped without a word. A build run from the checkout
// has no shortcut: Electron's own path stands in.
if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? WINDOWS_APP_ID : process.execPath);
// A second copy hands over to the first (its `second-instance` shows the window) and goes at once: quitting the gentle
// way would still run its start below, a second backend on the same data included.
if (!app.requestSingleInstanceLock()) app.exit(0);

/**
 * Co-op invites (ARCHITECTURE §24): `atelier://join#v1.<room>.<secret>.<meta>` opens the join card. macOS hands the link
 * over in `open-url`; Windows and Linux start a second copy with it in its arguments, which `second-instance` passes on.
 * Only that shape goes through: the fragment is checked character by character before it becomes a route.
 */
const INVITE_LINK = /^atelier:\/\/join\/?#(v1\.[A-Za-z0-9_.-]{1,2000})$/;
let waitingInvite: string | null = null;
function openInvite(url: string): void {
  const match = INVITE_LINK.exec(url.trim());
  if (!match) return;
  const route = `#/join/${match[1]}`;
  if (!app.isReady() || !registeredIpc) {
    // Before the first window: it opens on the join card.
    waitingInvite = route;
    return;
  }
  showRoute(route);
}
/** Atelier's window on `route`, in front; a new one when none is open. */
function showRoute(route: string): void {
  const win = appWindows.main();
  if (!win) return void createWindow(route);
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
  void win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(route)}`).catch(() => undefined);
}
app.on('open-url', (event, url) => {
  event.preventDefault();
  openInvite(url);
});
for (const arg of process.argv) if (arg.startsWith('atelier://')) waitingInvite = INVITE_LINK.test(arg) ? `#/join/${INVITE_LINK.exec(arg)![1]}` : null;
// The scheme is this app's (a development run registers the Electron binary with its script).
if (app.isPackaged) app.setAsDefaultProtocolClient('atelier');
else if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient('atelier', process.execPath, [normalize(process.argv[1])]);
const mainLog = openMainLog(logsDir());
logMain(`start ${APP.version} on ${process.platform} ${process.arch}`);
process.on('unhandledRejection', (reason) => logMain(`unhandled rejection: ${describe(reason)}`));
process.on('uncaughtExceptionMonitor', (error) => logMain(`uncaught exception: ${describe(error)}`));

/**
 * Where the main log goes: ~/Library/Logs/Atelier on macOS, the profile's logs folder elsewhere. Development and test
 * runs (the bare Electron binary, whose logs folder is Electron's) keep it in their own profile.
 */
function logsDir(): string {
  if (!app.isPackaged || process.env.ATELIER_CONFIG_DIR) return join(app.getPath('userData'), 'logs');
  try {
    app.setAppLogsPath();
    return app.getPath('logs');
  } catch {
    return join(app.getPath('userData'), 'logs');
  }
}

/** Null until the first-run choice; no backend runs before it. */
let connection: Connection | null = null;
/** The sign-in token for `connection`. It is only ever sent to that backend. */
let token: string | null = null;
/** Server mode: why the server can't be reached right now (relay's diagnosis), null while it can. Shown on the "Connecting…" screen. */
let linkProblem: LinkProblem | null = null;
let device: Device;
/** This computer's 12- or 24-hour clock, for the times the page shows; null when it can't tell (clock.ts). */
let hourCycle: HourCycle | null = null;
/** The keyboard shortcuts the page says are in force (Settings › Keyboard shortcuts); the menu's accelerators follow them. */
let shortcuts: ShortcutBindings = shortcutBindings(undefined);
/** The bindings each window last sent, and which window's the menu uses. */
const shortcutsByWindow = new Map<number, ShortcutBindings>();
let shortcutsFrom: number | null = null;
const accelerator = (id: ShortcutId) => toAccelerator(shortcuts[id]);
/** Read while Electron starts up; the backend and its runners use it to find programs (see shell-path.ts). */
const shellPath = loginShellPath();
let path = process.env.PATH;

let updates: ReturnType<typeof createUpdates>;

/** electron-updater's updater. Some runs can't build it, and a missing updater must never keep Atelier from opening. */
function loadUpdater(): Updater {
  try {
    return autoUpdater;
  } catch (error) {
    console.warn('Updates are unavailable:', error instanceof Error ? error.message : error);
    return inertUpdater();
  }
}
/** Updates come from the server this app is signed in to (updater.ts). */
const followConnection = () => {
  updates.setServer(connection?.mode === 'server' ? { url: connection.serverUrl, token } : null);
  macWidgets?.follow();
};
// A check reads one small latest*.yml, so a new version reaches people within minutes at no real cost.
const CHECK_EVERY_MS = 5 * 60_000;

const launchAtLogin = loginItem({
  platform: process.platform,
  app,
  autostartDir: join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart'),
  // An AppImage runs from a new mount point each time; the entry starts the image itself.
  executable: process.env.APPIMAGE ?? process.execPath,
  fs: { access, mkdir, writeFile, rm },
});

/** Code sessions' "Keep computer awake". */
const keepAwake = new KeepAwake(powerSaveBlocker, process.platform === 'win32' ? windowsSystemAwake(powerSaveBlocker) : undefined);
/** Co-op's rooms hold the blocker under this key, not a window's: no window has to be open for guests to work. */
const COOP_KEEP_AWAKE = -1;

/** The Browser pane's pages talk to the window showing them. */
const browserEvents: BrowserEvents = {
  open: (host, event) => host.send('browser:open', event),
  downloadBlocked: (host, event) => host.send('browser:download-blocked', event),
};

/** Workspace files shown in the Browser pane, read by the window that opened them (workspace-pages.ts). */
const fileReads = new FileReads((host, request) => {
  const contents = webContents.fromId(host);
  if (!contents || contents.isDestroyed()) return false;
  contents.send('browser:read-file', request);
  return true;
});
const workspacePages = new WorkspacePages(fileReads.read);

/** Settings › System's data folder: the built-in backend's data, or in server mode this app's own folder. */
const dataFolder = () => (connection?.mode === 'local' ? localDataDir() : app.getPath('userData'));

/** Where "Show in Finder" may look: the folders the person trusted here and the built-in backend's scratch folders. */
async function revealableFolders(): Promise<string[]> {
  const trusted = await readTrustedFolders(trustedFoldersFile());
  // Scratch folders are made here in either mode: by this computer's own backend, or for a server's sessions.
  const scratch = await realpath(join(localDataDir(), 'scratch-workspaces')).catch(() => null);
  return scratch ? [...trusted, scratch] : trusted;
}

let backend: UtilityProcess | null = null;
let backendReady = false;
/** Renderers that asked for a port before the backend was ready. */
const waiting = new Set<WebContents>();
let blobSeq = 1;
const blobWaiters = new Map<number, (r: Extract<BackendToMain, { kind: 'blob' }>) => void>();

/** The runner builds: bundled as a resource when packaged, `runner/bin` (from `pnpm runner:build`) in development. */
function runnerDir(): string {
  // In development this file runs from apps/desktop/dist.
  return app.isPackaged ? join(process.resourcesPath, 'runner') : join(import.meta.dirname, '..', '..', '..', 'runner', 'bin');
}

/** This system's computer use helper, by its file name in `native/bin`. */
const COMPUTER_HELPER: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'atelier-computer-darwin',
  win32: `atelier-computer-windows-${process.arch === 'arm64' ? 'arm64' : 'x64'}.exe`,
  linux: `atelier-computer-linux-${process.arch === 'arm64' ? 'arm64' : 'x64'}`,
};

/** The computer use helper: `native/bin` (from `pnpm computer:build`) in development, a resource when packaged. */
const computerHelperPath = (() => {
  if (process.env.ATELIER_COMPUTER_HELPER) return process.env.ATELIER_COMPUTER_HELPER;
  const name = COMPUTER_HELPER[process.platform];
  if (!name) return null;
  return app.isPackaged ? join(process.resourcesPath, 'computer', name) : join(import.meta.dirname, '..', '..', '..', 'native', 'bin', name);
})();

/** The Mac's own dictation (speech.ts): next to the computer use helper, as `atelier-speech-darwin`. */
const speechHelperPath = (() => {
  if (process.env.ATELIER_SPEECH_HELPER) return process.env.ATELIER_SPEECH_HELPER;
  if (process.platform !== 'darwin') return null;
  return app.isPackaged ? join(process.resourcesPath, 'computer', 'atelier-speech-darwin') : join(import.meta.dirname, '..', '..', '..', 'native', 'bin', 'atelier-speech-darwin');
})();
const macSpeech = new MacSpeech(speechHelperPath, (owner, update) => webContents.fromId(owner)?.send('speech:update', update));

/**
 * Linux: the kind of desktop session, and whether there is an X server to talk to at all. The helper speaks X11 only: a
 * Wayland session works for the apps that run through XWayland (it sets DISPLAY), a session with no DISPLAY (pure
 * Wayland, a text console, ssh) has nothing to serve. A test's stand-in helper needs neither.
 */
function linuxEnvironment(): { session: 'x11' | 'wayland' | null; unavailable?: string } | undefined {
  if (process.platform !== 'linux') return undefined;
  const wayland = process.env.XDG_SESSION_TYPE === 'wayland' || (!!process.env.WAYLAND_DISPLAY && process.env.XDG_SESSION_TYPE !== 'x11');
  const session = wayland ? 'wayland' : 'x11';
  if (process.env.ATELIER_COMPUTER_HELPER || process.env.DISPLAY) return { session };
  return {
    session,
    unavailable: wayland
      ? 'This is a Wayland session without XWayland, so there is no X server for Atelier to see and control apps through.'
      : 'This session has no X server (DISPLAY is not set), so Atelier has no screen to see and control.',
  };
}

/** A test's stand-in helper answers for macOS's permissions too; the real one is checked against macOS itself. */
const macPermissions = process.platform === 'darwin' && !process.env.ATELIER_COMPUTER_HELPER;

/** Atelier's windows that stepped aside while it has the computer, to bring back after. */
let steppedAside: BrowserWindow[] = [];
/** Atelier's windows moved to another monitor while it works, with where they were. */
let movedAway: Moved[] = [];
// A test run with hidden windows doesn't light up the screen of the computer running it.
const screenOverlay: ScreenOverlay = process.env.ATELIER_HIDE_WINDOW ? { show() {}, hide() {}, esc() {}, paused() {}, owns: () => false } : createOverlay();
const appWindows = new AppWindows<BrowserWindow>();
/** Tasks' live views popped out, by session. */
const liveWindows = new Map<string, BrowserWindow>();
app.on('browser-window-focus', (_event, win) => appWindows.focused(win));
const atelierWindows = () => appWindows.list();
/** X11 may have no compositing manager, and a see-through window is black then; Wayland has one, but no windows over others. */
const linuxSession = linuxEnvironment()?.session;
const quickFlat = linuxSession === 'x11';
const snip = new Snip({
  displays: () => screen.getAllDisplays(),
  cursor: () => screen.getCursorScreenPoint(),
  covered: (at) => quick.covers(at),
  frozen: quickFlat,
  create: (bounds) => {
    const win = new BrowserWindow({
      ...bounds,
      transparent: !quickFlat,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      show: false,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      ...(isMac ? { type: 'panel' as const, acceptFirstMouse: true } : {}),
      webPreferences: { preload: join(import.meta.dirname, 'snip-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    // Over the rest of the screen, the Dock and the menu bar too; the bar is one level higher (createWindow).
    win.setAlwaysOnTop(true, 'pop-up-menu');
    if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.setBounds(bounds);
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(SNIP_PAGE)}`);
    return win;
  },
  picture: async (display) => {
    if (isMac && ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))) return null;
    const size = { width: Math.round(display.bounds.width * display.scaleFactor), height: Math.round(display.bounds.height * display.scaleFactor) };
    // The first time, this is what makes macOS ask.
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    if (isMac && systemPreferences.getMediaAccessStatus('screen') !== 'granted') return null;
    const source = sources.find((s) => s.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : undefined);
    return source && !source.thumbnail.isEmpty() ? source.thumbnail : null;
  },
});
const quick = new QuickBox({
  create: () => createWindow(`#/quick?solo=1${quickFlat ? '&flat=1' : ''}`, 'quick'),
  flat: quickFlat,
  ...(quickFlat ? { shape: (win: BrowserWindow, { width, height }: Electron.Rectangle) => win.setShape(roundedShape(width, height, 16)) } : {}),
  ...(process.env.ATELIER_HIDE_WINDOW || linuxSession === 'wayland' ? {} : { snip }),
  display: (at) => (at ? screen.getDisplayMatching(at) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())),
  unseen: !!process.env.ATELIER_HIDE_WINDOW,
});
/** Its page is loaded shortly after the start and after a change of server, so that the keys show the bar at once. */
let quickSoon: ReturnType<typeof setTimeout> | undefined;
function prepareQuick(): void {
  clearTimeout(quickSoon);
  quickSoon = setTimeout(() => quickKeys && connection && !process.env.ATELIER_HIDE_WINDOW && quick.prepare(), 3000);
}
function forgetQuick(): void {
  quick.forget();
  prepareQuick();
}
/** The quick question's keys, in force in every app while Atelier runs; a combination another app holds stays theirs. */
let quickKeys: string | undefined;
function registerQuickKeys(): void {
  const keys = accelerator('quick');
  if (keys === quickKeys) return;
  if (quickKeys) globalShortcut.unregister(quickKeys);
  quickKeys = keys;
  // A test run takes no keys from the computer it runs on.
  if (!keys || process.env.ATELIER_HIDE_WINDOW) return;
  try {
    if (globalShortcut.register(keys, () => quick.pressed())) prepareQuick();
    else logMain(`quick question: ${keys} is taken by another app`);
  } catch (error) {
    logMain(`quick question: ${keys} can't be used: ${describe(error)}`);
  }
}
const computer = new ComputerController({
  helper: new ComputerHelper(computerHelperPath ?? '', APP.version),
  // macOS, Windows and Linux (ARCHITECTURE §22); a test's stand-in anywhere.
  hasHelper: !!computerHelperPath && existsSync(computerHelperPath),
  settingsPath: computerSettingsFile(),
  overlay: screenOverlay,
  windows: {
    hide: (display) => {
      // Only those on the monitor it works on: a window on another monitor is in nobody's way.
      const on = display ? displayFor(screen, display, process.platform) : null;
      steppedAside = stepAside(atelierWindows().filter((win) => !on || isOn(screen, win, on)), process.platform);
      logMain(`computer use: ${steppedAside.length} window(s) stepped aside`);
    },
    moveAway: (display) => {
      const moved = moveAway(screen, atelierWindows(), displayFor(screen, display, process.platform));
      if (!moved) return false;
      movedAway = [...movedAway, ...moved];
      logMain(`computer use: ${moved.length} window(s) moved to another monitor`);
      return true;
    },
    moveBack: () => {
      moveBack(movedAway);
      movedAway = [];
    },
    attention: (message) => {
      const win = atelierWindows()[0];
      // A test run's window stays hidden, and a window in front needs nothing more.
      if (!win || process.env.ATELIER_HIDE_WINDOW || win.isFocused()) return;
      // Windows won't let an app in the background take the front (a full-screen game keeps it): the taskbar button
      // flashes, the Dock bounces, and a notification says what waits. Clicking it brings Atelier forward.
      win.flashFrame(true);
      win.once('focus', () => win.flashFrame(false));
      if (process.platform === 'darwin') app.dock?.bounce('critical');
      if (Notification.isSupported()) {
        const note = new Notification({ title: APP.name, body: message });
        note.on('click', () => {
          if (win.isDestroyed()) return;
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        });
        note.show();
      }
    },
    restore: () => {
      stepBack(steppedAside);
      steppedAside = [];
    },
    focus: () => {
      const win = atelierWindows()[0];
      // A test run's window stays hidden.
      if (!win || process.env.ATELIER_HIDE_WINDOW) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    },
  },
  event: (backendKey, sessionId, event) => {
    if (backendKey === 'local') post({ kind: 'computerEvent', sessionId, event });
  },
  changed: () => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('computer:changed');
  },
  platform: process.platform,
  environment: linuxEnvironment(),
  // Main's own view of macOS's permissions (the helper keeps the answer it got until it starts again).
  ...(macPermissions
    ? { permissions: () => ({ accessibility: systemPreferences.isTrustedAccessibilityClient(false), screenRecording: systemPreferences.getMediaAccessStatus('screen') === 'granted' }) }
    : {}),
});

/** Where System Settings shows each permission (macOS). */
const PERMISSION_PANES = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screenRecording: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
} as const;

function startBackend(): void {
  if (!connection) return;
  linkProblem = null;
  // Both find the runner: the local backend runs workspaces itself, the server relay lends it over the device link.
  const env = {
    ...process.env,
    PATH: path,
    ATELIER_RUNNER_DIR: runnerDir(),
    ATELIER_TRUSTED_FOLDERS: trustedFoldersFile(),
    // Server mode: what this computer lends the server, and where its scratch folders and ssh's askpass go.
    ATELIER_LENDING_FILE: lendingFile(),
    ATELIER_SCRATCH_DIR: join(localDataDir(), 'scratch-workspaces'),
    ATELIER_SSH_DIR: sshDir(),
  };
  const child =
    connection.mode === 'server'
      ? utilityProcess.fork(join(import.meta.dirname, 'remote.mjs'), [connection.serverUrl, JSON.stringify(device)], { serviceName: `${APP.name} Connection`, stdio: 'inherit', env })
      : utilityProcess.fork(join(import.meta.dirname, 'backend.mjs'), [], { serviceName: `${APP.name} Backend`, stdio: 'inherit', env });
  backend = child;
  backendReady = false;
  child.on('message', async (m: BackendToMain) => {
    if (m.kind === 'ready') {
      backendReady = true;
      post({ kind: 'token', token });
      for (const contents of waiting) link(contents);
      waiting.clear();
      void updates.checkAutomatically();
    } else if (m.kind === 'link') {
      linkProblem = m.problem;
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('connection:problem', linkProblem);
    } else if (m.kind === 'blob') {
      blobWaiters.get(m.id)?.(m);
      blobWaiters.delete(m.id);
    } else if (m.kind === 'coop-awake') {
      // Guests work on this computer: it stays awake while a co-op room is open (the display may still sleep).
      keepAwake.set(COOP_KEEP_AWAKE, m.sessionIds);
    } else if (m.kind === 'trusted') {
      // Only the built-in backend's own folders (a server's sessions never add to this computer's list this way).
      if (connection?.mode === 'local') void trustFolder(m.root).catch((e: unknown) => console.warn('Could not trust a folder:', e));
    } else if (m.kind === 'req' && m.op === 'computer') {
      // The desktop's own backend, or the server it is signed in to (its sessions reach this computer through the device
      // link): each under a key of its own, so one's allowed apps never count for the other.
      try {
        const key = connection?.mode === 'local' ? 'local' : connection?.mode === 'server' ? connection.serverUrl : null;
        if (!key) throw new Error('Computer use is for this computer’s own sessions.');
        const value = m.method === 'available' ? await computer.available() : await computer.handle(key, m.sessionId, m.method as keyof ControllerMethods, m.params as never);
        child.postMessage({ kind: 'res', id: m.id, ok: true, value: JSON.stringify(value) } satisfies MainToBackend);
      } catch (error) {
        child.postMessage({ kind: 'res', id: m.id, ok: false, error: error instanceof Error ? error.message : String(error) } satisfies MainToBackend);
      }
    } else if (m.kind === 'req' && m.op === 'browser') {
      // Atelier for Chrome, for the desktop's own backend, and for the server it is signed in to (its sessions reach this
      // computer through the device link, where the person turned computer use on, as the row in Settings is shown).
      try {
        if (connection?.mode !== 'local' && connection?.mode !== 'server') throw new Error('The browser is for this computer’s own sessions.');
        if (!browserBridge) throw new Error('The Atelier browser extension isn’t available in this app.');
        if (connection.mode === 'server' && !(await computer.available())) throw new Error('Computer use is turned off in the desktop app there: turn it on under Settings › Computer use.');
        const value = m.method === 'status' ? browserBridge.status() : await browserBridge.call(m.method as keyof BrowserMethods, m.params as never);
        child.postMessage({ kind: 'res', id: m.id, ok: true, value: JSON.stringify(value) } satisfies MainToBackend);
      } catch (error) {
        child.postMessage({ kind: 'res', id: m.id, ok: false, error: error instanceof Error ? error.message : String(error) } satisfies MainToBackend);
      }
    } else if (m.kind === 'req') {
      try {
        const value =
          m.op === 'encrypt'
            ? (await safeStorage.encryptStringAsync(m.value)).toString('base64')
            : (await safeStorage.decryptStringAsync(Buffer.from(m.value, 'base64'))).result;
        child.postMessage({ kind: 'res', id: m.id, ok: true, value } satisfies MainToBackend);
      } catch (error) {
        child.postMessage({ kind: 'res', id: m.id, ok: false, error: error instanceof Error ? error.message : 'safeStorage failed' } satisfies MainToBackend);
      }
    }
  });
  child.on('exit', (code) => {
    // Blob reads it never answered fail instead of hanging.
    for (const [id, resolve] of blobWaiters) resolve({ kind: 'blob', id, found: false });
    blobWaiters.clear();
    if (backend !== child) return;
    backend = null;
    // Restart after an unexpected crash. Renderer ports close with the process, and renderers ask for new ones.
    if (code !== 0 && !quitting) setTimeout(startBackend, 500);
  });
}

function stopBackend(): Promise<void> {
  const child = backend;
  backend = null;
  if (!child) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.postMessage({ kind: 'shutdown' } satisfies MainToBackend);
    setTimeout(() => child.kill(), 5000).unref();
  });
}

function post(message: MainToBackend, transfer: Electron.MessagePortMain[] = []): void {
  backend?.postMessage(message, transfer);
}

/** Hands a renderer a MessagePort to the backend, or in server mode to the relay. */
function link(contents: WebContents): void {
  if (contents.isDestroyed() || !backend) return;
  const { port1, port2 } = new MessageChannelMain();
  post({ kind: 'connect', ...(token ? { token } : {}) }, [port1]);
  contents.postMessage('backend-port', null, [port2]);
}

function connectRenderer(contents: WebContents): void {
  if (backend && backendReady) link(contents);
  else waiting.add(contents);
}

/** A stored file as main got it: all of it, or the part a `Range` header named (`range` is that header). */
type BlobBody = { body: BodyInit; mime: string; size: number; range?: string; status?: number; contentRange?: string } | undefined;

function readLocalBlob(sha256: string, range?: string): Promise<BlobBody> {
  if (!backend || !backendReady) return Promise.resolve(undefined);
  const id = blobSeq++;
  return new Promise((resolve) => {
    blobWaiters.set(id, (r) => resolve(r.found ? { body: r.bytes, mime: r.mime, size: r.size, ...(range ? { range } : {}) } : undefined));
    post({ kind: 'blob', id, sha256, ...(range ? { range } : {}) });
  });
}

/** Server mode: main fetches blobs with the token, so the renderer never talks to the server itself. A `Range` goes on to the server, which answers with the piece. */
async function fetchServerBlob(serverUrl: string, sha256: string, range?: string): Promise<BlobBody> {
  const response = await fetch(`${serverUrl}/api/blobs/${sha256}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(range ? { Range: range } : {}) } }).catch(() => null);
  if (!response || (!response.ok && response.status !== 416)) return undefined;
  const contentRange = response.headers.get('content-range') ?? undefined;
  return { body: response.body ?? new Uint8Array(), mime: response.headers.get('content-type') ?? 'application/octet-stream', size: Number(contentRange?.split('/')[1] ?? response.headers.get('content-length') ?? 0), status: response.status, ...(contentRange ? { contentRange } : {}) };
}

/**
 * The same policy as the web server's /api/blobs (protocol `blobResponse`): common pictures and MP4/WebM render inline,
 * ranges are answered so a video plays and seeks, and every answer is sandboxed and nosniff. A file main read itself goes
 * through that function; one the server already answered keeps the server's status and range.
 */
function respondWithBlob(blob: NonNullable<BlobBody>): Promise<Response> | Response {
  // Atelier's own pages only: an artifact's sandbox has another origin, and the Browser pane another session.
  const extra = {
    'Access-Control-Allow-Origin': DEV_URL ? new URL(DEV_URL).origin : 'app://ui',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
  };
  if (blob.status === undefined) return blobResponse({ mime: blob.mime, size: blob.size, whole: () => blob.body, slice: () => blob.body }, blob.range, extra);
  return new Response(blob.status === 416 ? null : blob.body, { status: blob.status, headers: { ...blobHeaders(blob.mime), ...extra, ...(blob.contentRange ? { 'Content-Range': blob.contentRange } : {}) } });
}

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${APP.scheme}-blob:`,
  // Generated videos play from the blob protocol; a blob: URL is a frame a page took from one.
  `media-src 'self' blob: ${APP.scheme}-blob:`,
  "font-src 'self' data:",
  `connect-src 'self' ${APP.scheme}-blob:`,
  `frame-src blob: ${APP.scheme}-artifact: ${APP.scheme}-blob:`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

const ARTIFACT_CSP = artifactRuntimeCsp(`${APP.scheme}-artifact:`);

const MIME: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
};

function registerProtocols(): void {
  protocol.handle('app', async (request) => {
    const { pathname } = new URL(request.url);
    const safe = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(UI_DIR, safe);
    if (!file.startsWith(UI_DIR) || !extname(file)) file = join(UI_DIR, 'index.html');
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
    if (file.endsWith('.html')) headers.set('Content-Security-Policy', CSP);
    return new Response(response.body, { status: response.status, headers });
  });
  // The artifact runtime gets its own origin. It is framed with sandbox="allow-scripts" (an opaque origin),
  // so its module scripts are CORS requests from "null".
  protocol.handle(`${APP.scheme}-artifact`, async (request) => {
    const { pathname } = new URL(request.url);
    const safe = normalize(decodeURIComponent(pathname));
    if (!/^[/\\](artifact-runtime[/\\]index\.html|inline-visual\.html|assets[/\\][^/\\]+)$/.test(safe)) return new Response('Not found', { status: 404 });
    const file = join(UI_DIR, safe);
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers({ 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Access-Control-Allow-Origin': '*' });
    if (file.endsWith('.html')) headers.set('Content-Security-Policy', ARTIFACT_CSP);
    return new Response(response.body, { status: response.status, headers });
  });
  protocol.handle(`${APP.scheme}-blob`, async (request) => {
    const sha = new URL(request.url).hostname;
    if (!/^[0-9a-f]{64}$/.test(sha)) return new Response('Not found', { status: 404 });
    const range = request.headers.get('range') ?? undefined;
    const blob = connection?.mode === 'server' ? await fetchServerBlob(connection.serverUrl, sha, range) : await readLocalBlob(sha, range);
    return blob ? respondWithBlob(blob) : new Response('Not found', { status: 404 });
  });
}

/**
 * Windows and Linux draw the window buttons over the top-right corner (the title bar overlay). They are 36px tall, a
 * normal caption-button height, not the 48px of the page's header; the page keeps its own controls clear of them with
 * `--at-window-controls` (packages/ui/src/styles.css).
 */
const THEME_OVERLAY = {
  light: { color: '#00000000', symbolColor: '#52514E', height: 36 },
  dark: { color: '#00000000', symbolColor: '#C3C2B7', height: 36 },
};

const placeFile = () => join(app.getPath('userData'), 'window.json');
/** The window's size and place, for the next one: a moment after it changed, and as it closes. */
function rememberPlace(win: BrowserWindow): void {
  let soon: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(soon);
    // Hidden or on another monitor for computer use, it isn't where the person put it.
    if (win.isDestroyed() || win.isMinimized() || movedAway.some((m) => m.win === win)) return;
    writePlace(placeFile(), { ...win.getNormalBounds(), maximized: win.isMaximized() });
  };
  const changed = () => {
    clearTimeout(soon);
    soon = setTimeout(save, 800);
  };
  win.on('resize', changed);
  win.on('move', changed);
  win.on('close', save);
  win.on('closed', () => clearTimeout(soon));
}

function popup(win: BrowserWindow, items: Electron.MenuItemConstructorOptions[]): void {
  if (win.isDestroyed()) return;
  // The quick question goes away when it loses the focus; its own menu doesn't count.
  const done = quick.owns(win) ? quick.menuOpen() : undefined;
  Menu.buildFromTemplate(items).popup({ window: win, ...(done ? { callback: done } : {}) });
}

/**
 * `hash` opens a window on a route of the app ("#/code/<id>"), for "Open in new window". `live`: a task's live view
 * popped out, small and above the other windows.
 */
function createWindow(hash = '', kind: 'app' | 'live' | 'quick' = 'app'): BrowserWindow {
  const live = kind === 'live';
  const box = kind === 'quick';
  // The whole app, as opposed to one session's own window.
  const full = kind === 'app' && !hash.includes('solo=1');
  const saved = readPlace(placeFile());
  const primary = screen.getPrimaryDisplay();
  const areas = [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => d.workArea);
  const place = placeWindow(saved, areas, kind === 'app' ? appWindows.main()?.getNormalBounds() : undefined);
  const maximize = full && !!saved?.maximized && !appWindows.main();
  const win = new BrowserWindow({
    ...(live ? { width: 420, height: 300, minWidth: 240, minHeight: 170, alwaysOnTop: true, fullscreenable: false } : { ...place, minWidth: MIN_WINDOW.width, minHeight: MIN_WINDOW.height }),
    ...(box
      ? {
          ...quickSize(quickFlat),
          minWidth: 320,
          minHeight: 56,
          transparent: !quickFlat,
          // The page draws its own, around the bar.
          hasShadow: false,
          // Windows can't size a see-through window by its edges.
          resizable: process.platform !== 'win32',
          frame: false,
          alwaysOnTop: true,
          skipTaskbar: true,
          fullscreenable: false,
          minimizable: false,
          maximizable: false,
          // A panel takes the keyboard without bringing Atelier's other windows forward.
          ...(isMac ? { type: 'panel' as const } : {}),
        }
      : { titleBarStyle: 'hidden' as const }),
    show: false,
    backgroundColor: box && !quickFlat ? '#00000000' : box && nativeTheme.shouldUseDarkColors ? '#151515' : '#FCFCFB',
    ...windowIconOption(),
    ...(box ? {} : isMac ? { trafficLightPosition: live ? { x: 12, y: 11 } : { x: 16, y: 18 } } : { titleBarOverlay: live ? { ...THEME_OVERLAY.light, height: 36 } : THEME_OVERLAY.light }),
    webPreferences: {
      preload: join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      // A hidden test window (ATELIER_HIDE_WINDOW) must keep running timers and frames like a shown one.
      ...(process.env.ATELIER_HIDE_WINDOW ? { backgroundThrottling: false } : {}),
      // The Code Browser pane; each page is hardened as it attaches (browser.ts).
      webviewTag: true,
      // Read synchronously by the preload as `atelierDesktop.device` and `atelierDesktop.hourCycle`.
      additionalArguments: [`--atelier-device=${JSON.stringify(device)}`, ...(hourCycle ? [`--atelier-clock=${hourCycle}`] : [])],
    },
  });
  if (box) {
    // Over the layer that takes the drags for screenshots: a higher number is further up.
    win.setAlwaysOnTop(true, 'pop-up-menu', 1);
    if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  } else appWindows.add(win, full);
  if (full) rememberPlace(win);
  addContextMenu(win.webContents, (items) => popup(win, items), (text) => clipboard.writeText(text));
  win.webContents.on('before-input-event', (_event, input) => {
    keyRepeats = input.type === 'keyDown' && input.isAutoRepeat;
  });
  win.on('closed', () => {
    appWindows.remove(win);
    // A hidden window of the app may stay open, so `window-all-closed` wouldn't come and Atelier would run on unseen.
    if (!isMac && atelierWindows().length === 0) app.quit();
  });
  // End-to-end runs set ATELIER_HIDE_WINDOW: the page works the same unseen, and no test window takes the screen or focus.
  if (!process.env.ATELIER_HIDE_WINDOW && !box) {
    let painted = false;
    win.once('ready-to-show', () => {
      painted = true;
      if (maximize) win.maximize();
      win.show();
    });
    // A page that never paints (a GPU or driver problem, a stuck renderer) mustn't leave the app running with no window.
    setTimeout(() => {
      // Painted and gone again: the person put it away.
      if (painted || win.isDestroyed() || win.isVisible()) return;
      logMain('the window had not painted after 5 s: shown anyway');
      win.show();
    }, 5000);
  }
  // A crashed page loads again, a few times at most.
  let reloads = 0;
  win.webContents.on('render-process-gone', (_event, details) => {
    logMain(`page gone: ${details.reason} (${details.exitCode})`);
    if (details.reason !== 'clean-exit' && details.reason !== 'killed' && reloads++ < 3 && !win.isDestroyed()) setTimeout(() => !win.isDestroyed() && win.reload(), 1000);
  });
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    if (!hardenWebview(webPreferences, params)) event.preventDefault();
  });
  win.webContents.on('did-attach-webview', (_event, guest) => {
    attachGuest(guest, win.webContents, browserEvents);
    addContextMenu(guest, (items) => popup(win, items), (text) => clipboard.writeText(text));
  });
  // A reload or a crash starts the page over: it says again what it keeps awake.
  const id = win.webContents.id;
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) keepAwake.release(id);
  });
  win.webContents.on('render-process-gone', () => keepAwake.release(id));
  win.webContents.once('destroyed', () => {
    keepAwake.release(id);
    workspacePages.forget(id);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const allowed = DEV_URL ? url.startsWith(DEV_URL) : url.startsWith('app://');
    if (!allowed) {
      event.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });
  void win.loadURL((DEV_URL ?? 'app://ui/index.html') + hash);
  return win;
}

/** Windows' taskbar mark for "something needs you": the dot of the lists, 16 px, drawn here. */
function badgeDot(): Electron.NativeImage {
  const size = 32;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const cover = Math.max(0, Math.min(1, 14 - Math.hypot(x - 15.5, y - 15.5)));
      // BGRA, premultiplied: #E0A21B.
      pixels.set([0x1b, 0xa2, 0xe0, 0xff].map((c) => Math.round(c * cover)), (y * size + x) * 4);
    }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 });
}

/** The key going down is one held down: a command from it was already carried out. */
let keyRepeats = false;
/** Commands for a window whose page isn't listening yet, by its page's id. */
const commandsWaiting = new Map<number, MenuCommand>();

function sendMenu(command: MenuCommand, event?: Electron.KeyboardEvent): void {
  if (event?.triggeredByAccelerator && keyRepeats) return;
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && quick.owns(focused) && command === 'find') return focused.webContents.send('menu', command);
  // Any window with the app in it takes it, also one session's own. The quick question and a live view are only what
  // they show, and on a Mac Atelier runs on with every window closed.
  const front = focused && atelierWindows().includes(focused) && ![...liveWindows.values()].includes(focused) ? focused : null;
  if (front) return deliverMenu(front, command);
  if (quick.owns(focused)) quick.hide();
  const open = appWindows.main();
  const win = open ?? createWindow();
  if (open && !process.env.ATELIER_HIDE_WINDOW) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  deliverMenu(win, command);
}

const menuCommand = (command: MenuCommand) => (_item: Electron.MenuItem, _win: Electron.BaseWindow | undefined, event: Electron.KeyboardEvent) => sendMenu(command, event);

function deliverMenu(win: BrowserWindow, command: MenuCommand): void {
  const { id } = win.webContents;
  // A page says its shortcuts once it listens (menu:shortcuts).
  if (shortcutsByWindow.has(id)) return win.webContents.send('menu', command);
  commandsWaiting.set(id, command);
  win.once('closed', () => commandsWaiting.delete(id));
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: APP.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { label: 'Settings…', accelerator: accelerator('settings'), click: menuCommand('settings') },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Chat', accelerator: accelerator('new-chat'), click: menuCommand('new-chat') },
        { label: 'New Temporary Chat', accelerator: accelerator('new-temporary-chat'), click: menuCommand('new-temporary-chat') },
        { label: 'Quick Question', ...(quickKeys ? { accelerator: quickKeys, registerAccelerator: false } : {}), click: () => quick.toggle() },
        { type: 'separator' as const },
        // For a link that didn't open Atelier by itself: paste it.
        { label: 'Join a Co-op Session…', click: menuCommand('join-coop') },
        // Only the built-in backend has a screen lock; a server's sign-in is its own.
        ...(connection?.mode === 'local' ? [{ type: 'separator' as const }, { label: 'Lock Atelier', accelerator: accelerator('lock'), click: menuCommand('lock') }] : []),
        ...(isMac ? [] : [{ label: 'Settings…', accelerator: accelerator('settings'), click: menuCommand('settings') }, { type: 'separator' as const }, { role: 'quit' as const }]),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar', accelerator: accelerator('toggle-sidebar'), click: menuCommand('toggle-sidebar') },
        { label: 'Search', accelerator: accelerator('search'), click: menuCommand('command-palette') },
        { label: 'Next Chat That Needs You', accelerator: accelerator('next-session'), click: menuCommand('next-session') },
        { label: 'Find in This Chat…', accelerator: accelerator('find'), click: menuCommand('find') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        // The same without Shift, and on the number pad, as in a browser.
        ...(['CommandOrControl+=', 'CommandOrControl+numadd'] as const).map((keys) => ({ role: 'zoomIn' as const, accelerator: keys, visible: false, acceleratorWorksWhenHidden: true })),
        { role: 'zoomOut', accelerator: 'CommandOrControl+numsub', visible: false, acceleratorWorksWhenHidden: true },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }, { role: 'reload' as const }]),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        // The report shortcut attaches a picture of the window as it was when pressed (the window takes it).
        { label: 'Report an Issue…', accelerator: accelerator('report-issue'), click: menuCommand('report-issue') },
        { label: 'Request a Feature…', click: menuCommand('request-feature') },
        { type: 'separator' },
        { label: 'Atelier Documentation', click: () => void shell.openExternal('https://docs.atelierhq.dev') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const Theme = z.enum(['light', 'dark']);
const UpdateChannel = z.enum(['stable', 'beta']);
const ExternalUrl = z.string().regex(/^https?:\/\//);
const Token = z.string().min(1).max(512);
const ConnectingProvider = z.object({ id: z.string().min(1).max(100), name: z.string().min(1).max(100) });
/** Permissions the renderer may get; everything else (camera, location, …) is denied. */
const SaveBlob = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), name: z.string().min(1).max(255) });

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'notifications']);
/**
 * Dictation's microphone: sound only (never the camera), for Atelier's own pages in their main frame, never an
 * artifact's frame or a page in the Browser pane (its own session refuses everything).
 */
function dictationMicrophone(request: Electron.MediaAccessPermissionRequest): boolean {
  const types = request.mediaTypes ?? [];
  if (!types.length || types.some((t) => t !== 'audio') || request.isMainFrame === false) return false;
  try {
    // `origin` is "null" for a scheme the URL standard doesn't know, such as app:.
    const url = new URL(request.requestingUrl);
    return (url.protocol === 'app:' && url.host === 'ui') || (!!DEV_URL && url.origin === new URL(DEV_URL).origin);
  } catch {
    return false;
  }
}
const SessionIds = z.array(z.string().min(1).max(100)).max(1000);
const WorkspaceId = z.string().min(1).max(200);
// base64 of the backend's 16 MiB cap, with room for padding.
const FileAnswer = z.object({ id: z.number().int().positive(), dataBase64: z.string().max(23_000_000).nullable() });

function registerComputerIpc(): void {
  // Only this computer's windows change what computer use may do here (cards and Settings › Computer use).
  const Backend = z.string().min(1).max(2048);
  const SessionId = z.string().min(1).max(100);
  ipcMain.handle('computer:status', () => computer.status());
  ipcMain.handle('browserExtension:status', () => ({ ...(browserBridge?.status() ?? { connected: false, problem: 'The Atelier browser extension isn’t available in this app.' }), extensionDir: browserExtensionDir }));
  ipcMain.handle('browserExtension:reveal', () => shell.showItemInFolder(join(browserExtensionDir, 'manifest.json')));
  ipcMain.handle('computer:settings', (_e, input: unknown) => {
    const patch = z.object({ enabled: z.boolean().optional(), mode: ComputerMode.optional(), unhideOnFinish: z.boolean().optional(), moveAway: z.boolean().optional() }).strict().parse(input);
    return computer.settings((s) => ({ ...s, ...patch }));
  });
  ipcMain.handle('computer:deny', (_e, input: unknown) => {
    const denied = ComputerApp.parse(input);
    return computer.settings((s) => ({ ...s, denied: [...s.denied.filter((d) => d.id !== denied.id), denied] }));
  });
  ipcMain.handle('computer:undeny', (_e, input: unknown) => {
    const id = z.string().min(1).max(300).parse(input);
    return computer.settings((s) => ({ ...s, denied: s.denied.filter((d) => d.id !== id) }));
  });
  ipcMain.handle('computer:revoke', (_e, input: unknown) => {
    const { backend: key, id } = z.object({ backend: Backend, id: z.string().min(1).max(300) }).parse(input);
    return computer.settings((s) => ({ ...s, always: { ...s.always, [key]: (s.always[key] ?? []).filter((g) => g.app.id !== id) } }));
  });
  ipcMain.handle('computer:apps', (_e, input: unknown) => computer.installed(z.string().max(200).parse(input ?? '')));
  ipcMain.handle('computer:grant', (_e, input: unknown) => {
    const g = z.object({ backend: Backend, sessionId: SessionId, grants: z.array(z.object({ id: z.string().min(1).max(300), tier: AppTier })).max(20), always: z.boolean() }).parse(input);
    return computer.grant(g.backend, g.sessionId, g.grants, g.always);
  });
  ipcMain.handle('computer:allowControl', (_e, input: unknown) => {
    const c = z.object({ backend: Backend, sessionId: SessionId, always: z.boolean() }).parse(input);
    return computer.allowControl(c.backend, c.sessionId, c.always);
  });
  ipcMain.handle('computer:stop', (_e, input: unknown) => {
    const c = z.object({ backend: Backend, sessionId: SessionId }).parse(input);
    return computer.stop(c.backend, c.sessionId);
  });
  // macOS asks once; after that the switch is in System Settings.
  ipcMain.handle('computer:requestPermission', async (_e, input: unknown) => {
    const kind = z.enum(['accessibility', 'screenRecording']).parse(input);
    if (kind === 'accessibility' && macPermissions) systemPreferences.isTrustedAccessibilityClient(true);
    else await computer.requestPermission(kind);
    return computer.status();
  });
  ipcMain.handle('computer:openPermissionSettings', (_e, input: unknown) => {
    const kind = z.enum(['accessibility', 'screenRecording']).parse(input);
    if (process.platform === 'darwin') void shell.openExternal(PERMISSION_PANES[kind]);
  });
}

/** System Settings' and Windows Settings' microphone privacy pages. */
const MICROPHONE_SETTINGS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
};

/** Dictation with the Mac's own speech recognition (speech.ts): one helper per dictation, for the window that asked. */
function registerSpeechIpc(): void {
  const watched = new Set<number>();
  // Asked once at launch (loading the Speech framework takes a moment), so the first press needn't wait for it.
  void macSpeech.available();
  ipcMain.handle('speech:available', () => macSpeech.available());
  // A result, not a throw: the window needs the helper's code (`unsupported`: dictate through the backend instead).
  ipcMain.handle('speech:start', async (event, input: unknown) => {
    const language = z.string().regex(/^(auto|[a-z]{2,3})$/).parse(input);
    const owner = event.sender.id;
    if (!watched.has(owner)) {
      watched.add(owner);
      const sender = event.sender;
      // A page that goes (closed, reloaded, crashed) takes its dictations with it.
      sender.once('destroyed', () => {
        watched.delete(owner);
        macSpeech.closeOwner(owner);
      });
      sender.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) macSpeech.closeOwner(owner);
      });
      sender.on('render-process-gone', () => macSpeech.closeOwner(owner));
    }
    try {
      return { ok: true as const, ...(await macSpeech.start(owner, language)) };
    } catch (e) {
      return { ok: false as const, code: (e as { code?: string }).code ?? 'failed', message: e instanceof Error ? e.message : 'The Mac’s dictation failed.' };
    }
  });
  ipcMain.on('speech:audio', (event, id: unknown, pcm: unknown) => {
    if (typeof id === 'number' && pcm instanceof Uint8Array && pcm.byteLength <= 64_000) macSpeech.audio(event.sender.id, id, pcm);
  });
  ipcMain.handle('speech:stop', (event, id: unknown) => (typeof id === 'number' ? macSpeech.stop(event.sender.id, id) : ''));
  ipcMain.on('speech:cancel', (event, id: unknown) => {
    if (typeof id === 'number') macSpeech.cancel(event.sender.id, id);
  });
}

/** Dictation's microphone (ARCHITECTURE §27): macOS asks the person once, for Atelier; Windows has a switch per app. */
function registerMicrophoneIpc(): void {
  ipcMain.handle('microphone:ask', async () => {
    // Chromium's made-up microphone (tests) never touches the real one, so there is nothing to ask the system.
    if (process.platform !== 'darwin' && process.platform !== 'win32') return true;
    if (app.commandLine.hasSwitch('use-fake-device-for-media-stream')) return true;
    const status = systemPreferences.getMediaAccessStatus('microphone');
    if (status === 'granted') return true;
    if (process.platform === 'darwin' && status === 'not-determined') return systemPreferences.askForMediaAccess('microphone');
    // Windows reports "denied" when microphone access is off for desktop apps; anything else lets Chromium try.
    return status !== 'denied' && status !== 'restricted';
  });
  ipcMain.handle('microphone:openSettings', () => {
    const url = MICROPHONE_SETTINGS[process.platform];
    if (url) void shell.openExternal(url);
  });
}

let registeredIpc = false;

function registerIpc(): void {
  registeredIpc = true;
  registerComputerIpc();
  registerMicrophoneIpc();
  registerSpeechIpc();
  ipcMain.on('connect-backend', (event) => connectRenderer(event.sender));
  // Settings › Keyboard shortcuts changed (or a window opened): the menu takes the page's bindings. Each window's are
  // kept, so that a window closed while it recorded a shortcut (its menu keys let go) hands the menu back to another's.
  const applyShortcuts = (next: ShortcutBindings) => {
    const same = JSON.stringify(next) === JSON.stringify(shortcuts);
    const held = quickKeys;
    shortcuts = next;
    // Also when the page reports the defaults the menu started with: nothing has claimed the quick question's keys yet.
    registerQuickKeys();
    if (!same || quickKeys !== held) buildMenu();
  };
  ipcMain.on('menu:shortcuts', (event, input: unknown) => {
    const parsed = ShortcutPrefs.safeParse(input);
    // The quick question's page loads unseen and starts with the defaults: they mustn't replace the person's own keys.
    if (!parsed.success || quick.owns(BrowserWindow.fromWebContents(event.sender))) return;
    const id = event.sender.id;
    if (!shortcutsByWindow.has(id)) {
      event.sender.once('destroyed', () => {
        shortcutsByWindow.delete(id);
        const other = [...shortcutsByWindow.values()].at(-1);
        if (shortcutsFrom === id && other) applyShortcuts(other);
        if (shortcutsFrom === id) shortcutsFrom = null;
      });
    }
    const next = shortcutBindings(parsed.data);
    shortcutsByWindow.set(id, next);
    shortcutsFrom = id;
    applyShortcuts(next);
    const waiting = commandsWaiting.get(id);
    commandsWaiting.delete(id);
    if (waiting) event.sender.send('menu', waiting);
  });
  ipcMain.on('theme', (event, input: unknown) => {
    const theme = Theme.safeParse(input);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!theme.success || !win) return;
    // The quick question's window stays see-through around its bar.
    if (!quick.owns(win) || quickFlat) win.setBackgroundColor(theme.data === 'dark' ? '#151515' : '#FCFCFB');
    if (!isMac && !quick.owns(win)) win.setTitleBarOverlay(THEME_OVERLAY[theme.data]);
  });
  ipcMain.on('keep-awake:set', (event, input: unknown) => {
    const ids = SessionIds.safeParse(input);
    if (ids.success) keepAwake.set(event.sender.id, ids.data);
  });
  ipcMain.handle('browser:serve', (event, input: unknown) => {
    // Only the app's windows read workspaces; a page in the pane has no bridge, but never trust that alone.
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Not a window of the app');
    return workspacePages.origin(event.sender.id, WorkspaceId.parse(input));
  });
  ipcMain.on('browser:file', (event, input: unknown) => {
    const answer = FileAnswer.safeParse(input);
    if (answer.success) fileReads.answer(event.sender.id, answer.data.id, answer.data.dataBase64);
  });
  ipcMain.handle('browser:favicon', (_e, input: unknown) => fetchFavicon(session.fromPartition(BROWSER_PARTITION), z.string().max(2048).parse(input)));
  ipcMain.handle('browser:capture', (event, input: unknown) => capturePage(webContents.fromId(z.number().int().parse(input)), event.sender));
  ipcMain.on('open-external', (_e, input: unknown) => {
    const url = ExternalUrl.safeParse(input);
    if (url.success) void shell.openExternal(url.data);
  });
  ipcMain.handle('connection:get', () => ({ mode: connection?.mode ?? null, serverUrl: connection?.mode === 'server' ? connection.serverUrl : null }));
  // What this computer lets the server it's signed in to do here; only these windows change it (lending.ts).
  ipcMain.handle('lending:get', async () => (connection?.mode === 'server' ? readLending(lendingFile(), connection.serverUrl) : null));
  ipcMain.handle('lending:change', async (_e, input: unknown) => {
    if (connection?.mode !== 'server') return null;
    const change = LendingChange.parse(input);
    const next = await changeLending(lendingFile(), connection.serverUrl, (current) => applyLending(current, change));
    post({ kind: 'lending' });
    return next;
  });
  ipcMain.handle('lending:allowImport', () => {
    if (connection?.mode === 'server') post({ kind: 'importing' });
  });
  ipcMain.handle('connection:problem', () => linkProblem);
  // macOS asks once whether an app may reach the local network, and answers every later request with a silent failure
  // when it was refused; its switch for the app is the only way to change that.
  ipcMain.handle('connection:openNetworkSettings', async () => {
    if (process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork');
  });
  /**
   * Settings › Connection: whether a server answers at an address, before the app logs out of the one it uses. Resolves to
   * an error message for the user, or null; nothing is switched or saved.
   */
  ipcMain.handle('connection:check', async (_event, input: unknown): Promise<string | null> => {
    try {
      await resolveConnection(input, healthCheck());
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  });
  /** Resolves to an error message for the user, or switches backends and reloads the window. */
  ipcMain.handle('connection:set', async (_event, input: unknown): Promise<string | null> => {
    let next: Connection;
    try {
      // A server must answer before the app switches to it; an address without a scheme tries https://, then http://.
      next = await resolveConnection(input, healthCheck());
    } catch (error) {
      return (error as Error).message;
    }
    await saveConnection(next);
    await clearToken();
    connection = next;
    token = null;
    followConnection();
    buildMenu();
    await stopBackend();
    // A second switch may have finished while this one waited; its backend already matches `connection`.
    if (!backend) startBackend();
    // Every window follows the new connection, not only the one that chose it.
    forgetQuick();
    for (const win of atelierWindows()) win.webContents.reload();
    return null;
  });
  /** Settings › Account's "Sign out" / "Change setup…": back to the first-run choice. The built-in backend's data stays. */
  ipcMain.handle('connection:reset', async () => {
    await clearConnection();
    await clearToken();
    connection = null;
    token = null;
    linkProblem = null;
    followConnection();
    buildMenu();
    await stopBackend();
    forgetQuick();
    for (const win of atelierWindows()) win.webContents.reload();
  });
  // The first-run choice's "Found on your network"; each server is sent to the page as it answers.
  ipcMain.handle('discovery:scan', (event) =>
    scanNetwork({
      interfaces: networkInterfaces(),
      fetch,
      onFound: (server) => {
        if (!event.sender.isDestroyed()) event.sender.send('discovery:found', server);
      },
    }),
  );
  ipcMain.handle('session:save', async (_e, input: unknown) => {
    const value = Token.parse(input);
    if (!connection) throw new Error('Choose a connection first.');
    // Where this computer has no secure storage (Windows without a usable user key, Linux without a keyring), the
    // sign-in still works for this run; it just isn't kept for the next start.
    let remembered = true;
    try {
      await saveToken(tokenTarget(connection), value);
    } catch (error) {
      remembered = false;
      console.warn('The sign-in could not be stored:', error instanceof Error ? error.message : error);
      await clearToken().catch(() => undefined);
    }
    // Ports handed out from now on carry it; the current one is already signed in.
    token = value;
    post({ kind: 'token', token });
    followConnection();
    // The check at start skipped a signed-out server.
    void updates.checkAutomatically();
    return { remembered };
  });
  // The same sign-in again, after something the server waited for (a temporary password changed): the device link
  // retries it.
  ipcMain.handle('session:relink', () => {
    if (token) post({ kind: 'token', token });
  });
  ipcMain.handle('session:clear', async () => {
    await clearToken();
    token = null;
    post({ kind: 'token', token });
    followConnection();
  });
  // Settings › Account › Connected sign-ins.
  ipcMain.handle('identities:connect', (event, input: unknown) => {
    const provider = ConnectingProvider.parse(input);
    if (connection?.mode !== 'server' || !token) throw new Error('Sign in to a server first.');
    const parent = BrowserWindow.fromWebContents(event.sender);
    return connectIdentity({ serverUrl: connection.serverUrl, token, provider, ...(parent ? { parent } : {}), hidden: !!process.env.ATELIER_HIDE_WINDOW });
  });
  // A forgotten screen lock PIN: macOS's Touch ID proves the person owns this OS account, who could delete the lock file anyway.
  ipcMain.handle('lock:canUseSystem', () => connection?.mode === 'local' && isMac && systemPreferences.canPromptTouchID());
  ipcMain.handle('lock:removeWithSystem', async (): Promise<'removed' | 'cancelled' | 'unavailable'> => {
    if (connection?.mode !== 'local' || !isMac || !systemPreferences.canPromptTouchID()) return 'unavailable';
    try {
      await systemPreferences.promptTouchID('remove the Atelier screen lock');
    } catch {
      return 'cancelled';
    }
    post({ kind: 'removeScreenLock' });
    return 'removed';
  });
  // Settings › System.
  ipcMain.handle('updates:status', () => updates.status());
  ipcMain.handle('updates:check', () => updates.check());
  ipcMain.handle('updates:setChannel', (_e, input: unknown) => updates.setChannel(UpdateChannel.parse(input)));
  ipcMain.handle('updates:setAutomatic', (_e, input: unknown) => updates.setAutomatic(z.boolean().parse(input)));
  ipcMain.handle('updates:download', () => updates.download());
  ipcMain.handle('updates:install', () => updates.install());
  ipcMain.handle('system:get', async () => ({ openAtLogin: await launchAtLogin.get(), dataFolder: dataFolder() }));
  // "Copy diagnostics": the versions and log tail only main has, and this computer's words for the window to hide. The
  // window redacts and copies; nothing is sent anywhere.
  ipcMain.handle('diagnostics:get', (_e, input: unknown) =>
    collectDesktopDiagnostics(input, {
      versions: process.versions,
      arch: process.arch,
      packaged: app.isPackaged,
      readLog: readMainLogTail,
      username: () => userInfo().username,
      hostname,
      home: homedir,
      folders: () => [dataFolder(), app.getPath('userData'), app.getPath('logs')],
    }),
  );
  // Issue reports (ARCHITECTURE §26): this computer for the diagnostics, and the window's picture at the moment the
  // person pressed the report shortcut. The window shows both before anything is sent.
  ipcMain.handle('reports:system', async () =>
    clientSystem(
      await backendSystem(dataFolder()),
      await Promise.race([app.getGPUInfo('complete').catch(() => null), new Promise((resolve) => setTimeout(() => resolve(null), 3000))]),
      screen.getAllDisplays(),
      screen.getPrimaryDisplay().id,
    ),
  );
  ipcMain.handle('reports:capture', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win && !win.isDestroyed() ? capturedPicture(await win.webContents.capturePage()) : null;
  });
  ipcMain.handle('system:setOpenAtLogin', (_e, input: unknown) => launchAtLogin.set(z.boolean().parse(input)));
  ipcMain.handle('system:showDataFolder', async () => {
    const error = await shell.openPath(dataFolder());
    if (error) throw new Error(error);
  });
  // Work's output files: reveal one in the file manager, but only inside a folder the person trusted here or a scratch folder.
  // Saves a stored file (a privacy export) where the person chooses; `<a download>` can't reach the blob scheme.
  ipcMain.handle('files:saveBlob', async (event, input: unknown): Promise<boolean> => {
    const { sha256, name } = SaveBlob.parse(input);
    const win = BrowserWindow.fromWebContents(event.sender);
    const blob = connection?.mode === 'server' ? await fetchServerBlob(connection.serverUrl, sha256) : await readLocalBlob(sha256);
    if (!win || !blob) return false;
    const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('downloads'), basename(name)) });
    if (canceled || !filePath) return false;
    await writeFile(filePath, Buffer.from(await new Response(blob.body).arrayBuffer()));
    return true;
  });
  ipcMain.handle('files:reveal', async (_e, input: unknown): Promise<boolean> => {
    const path = await trustedPath(input, await revealableFolders());
    if (path) shell.showItemInFolder(path);
    return !!path;
  });
  // "Open in › Cursor / VS Code": the folder of a session, only when it lies in a folder trusted on this machine.
  ipcMain.handle('files:openIn', async (_e, input: unknown): Promise<boolean> => {
    const { editor, path } = z.object({ editor: z.enum(['cursor', 'vscode']), path: z.string().max(4096) }).parse(input);
    const folder = await trustedPath(path, await revealableFolders());
    if (!folder) return false;
    const { file, args, shell: byShell, env } = editorCommand(process.platform, editor, folder);
    return new Promise((resolve) => execFile(file, args, { windowsHide: true, shell: byShell, env: { ...process.env, ...env } }, (error) => resolve(!error)));
  });
  // "Open in › New window": a window with only that session in it (`?solo=1`: no sidebar).
  ipcMain.handle('window:open', (_e, input: unknown): boolean => {
    createWindow(z.string().regex(/^#\/(code|work|chat)\/[A-Za-z0-9_-]{1,64}(\?solo=1)?$/).parse(input));
    return true;
  });
  // A task's live view popped out: one small window per session, above the others, brought forward when open already.
  ipcMain.handle('window:live', (_e, input: unknown): boolean => {
    const sessionId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).parse(input);
    const open = liveWindows.get(sessionId);
    if (open && !open.isDestroyed()) {
      open.show();
      return true;
    }
    const win = createWindow(`#/live/${sessionId}?solo=1`, 'live');
    win.setAlwaysOnTop(true, 'floating');
    liveWindows.set(sessionId, win);
    win.on('closed', () => liveWindows.delete(sessionId));
    return true;
  });
  // A notification was clicked: bring its window to the front.
  ipcMain.on('window:focus', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (isMac) app.focus({ steal: true });
  });
  // The quick question's window, which only it may size or put away.
  const fromQuick = (event: Electron.IpcMainEvent) => quick.owns(BrowserWindow.fromWebContents(event.sender));
  ipcMain.on('quick:resize', (event, value: unknown) => {
    const height = z.number().min(0).max(5000).safeParse(value);
    if (fromQuick(event) && height.success) quick.resize(height.data);
  });
  ipcMain.on('quick:move', (event, value: unknown) => {
    const side = z.number().min(-100_000).max(100_000);
    const at = z.object({ x: side, y: side }).nullable().safeParse(value);
    if (fromQuick(event) && at.success) quick.move(at.data);
  });
  ipcMain.on('quick:conversation', (event, on: unknown) => fromQuick(event) && quick.conversation(on === true));
  ipcMain.on('quick:toggle', () => quick.toggle());
  ipcMain.on('quick:hide', (event) => fromQuick(event) && quick.hide());
  ipcMain.on('quick:allowScreen', (event) => fromQuick(event) && isMac && void shell.openExternal(PERMISSION_PANES.screenRecording));
  ipcMain.on('snip:click', (event) => snip.owns(BrowserWindow.fromWebContents(event.sender)) && quick.hide());
  ipcMain.on('snip:area', (event, value: unknown) => {
    const side = z.number().min(0).max(20_000);
    const area = z.object({ x: side, y: side, width: side, height: side }).safeParse(value);
    const from = BrowserWindow.fromWebContents(event.sender);
    if (area.success && snip.owns(from)) void quick.screenshot((aside) => snip.take(from, area.data, aside));
  });
  ipcMain.on('quick:open', (event, input: unknown) => {
    const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).safeParse(input);
    if (!fromQuick(event) || !id.success) return;
    forgetQuick();
    showRoute(`#/chat/${id.data}`);
  });
  // How many chats need the person. Windows has no numbers on its taskbar icons: a dot there, the number read out.
  ipcMain.on('window:badge', (_event, value: unknown) => {
    const count = z.number().int().min(0).max(9999).catch(0).parse(value);
    if (process.platform !== 'win32') return void app.setBadgeCount(count);
    for (const win of appWindows.list()) win.setOverlayIcon(count ? badgeDot() : null, count ? `${count} ${count === 1 ? 'chat needs' : 'chats need'} you` : '');
  });
  // An SSH key: any file, starting in ~/.ssh (its dot-folder shown). Only the path comes back: the file isn't read here.
  ipcMain.handle('files:pickKey', async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, { title: 'Choose an SSH key', defaultPath: join(homedir(), '.ssh'), properties: ['openFile', 'showHiddenFiles'] });
    const picked = result.filePaths[0];
    if (result.canceled || !picked) return null;
    const home = homedir();
    return picked.startsWith(`${home}/`) ? `~/${picked.slice(home.length + 1)}` : picked;
  });
  ipcMain.handle('folders:pick', async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, { title: 'Open a folder', properties: ['openDirectory', 'createDirectory'] });
    const picked = result.filePaths[0];
    // Not trusted yet: the app asks "Trust this workspace?" first, then calls `folders:trust`.
    return result.canceled || !picked ? null : workspaceRoot(picked);
  });
  ipcMain.handle('folders:trust', async (_event, path: unknown): Promise<string> => {
    if (typeof path !== 'string' || !path) throw new Error('No folder.');
    return trustFolder(path);
  });
}

let quitting = false;

app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit') logMain(`${details.type} process gone: ${details.reason} (${details.exitCode})${details.name ? ` ${details.name}` : ''}`);
});

app.whenReady().then(async () => {
  if (!isMac) {
    for (const part of [session.defaultSession, session.fromPartition(BROWSER_PARTITION)]) {
      const languages = spellingLanguages(app.getPreferredSystemLanguages(), part.availableSpellCheckerLanguages);
      if (languages.length) part.setSpellCheckerLanguages(languages);
    }
  }
  // Awake again: the way to the server is looked at now, not at the next try.
  powerMonitor.on('resume', () => {
    if (connection?.mode === 'server') post({ kind: 'wake' });
  });
  const started = Date.now();
  try {
    await startApp();
    logMain(`ready in ${Date.now() - started} ms`);
    // ChatGPT Chat, removed on 5 December 2026, kept its own chatgpt.com sign-in in this partition: it goes too.
    void rm(join(app.getPath('userData'), 'Partitions', 'atelier-chatgpt-chat'), { recursive: true, force: true }).catch(() => undefined);
  } catch (error) {
    // Better a message and an exit than a process with no window.
    logMain(`start failed: ${describe(error)}`);
    dialog.showErrorBox(`${APP.name} couldn’t start`, `${error instanceof Error ? error.message : String(error)}\n\nDetails are in ${mainLog}.`);
    app.exit(1);
  }
});

/**
 * Windows: Atelier's shortcuts get their icon and target back when something broke them, and after an update they're
 * rewritten anyway, so Windows reads the icon again; their icon is a copy outside the install folder (shortcuts.ts,
 * app-icon.ts). Tests point it at a folder of their own.
 */
async function repairOwnShortcuts(): Promise<void> {
  const testDir = process.env.ATELIER_SHORTCUT_TEST_DIR;
  if (process.platform !== 'win32' || (!app.isPackaged && !testDir)) return;
  const exe = process.env.ATELIER_SHORTCUT_TEST_EXE ?? process.execPath;
  const marker = join(app.getPath('userData'), 'shortcuts-version');
  const checked = (await readFile(marker, 'utf8').catch(() => '')).trim();
  const paths = testDir ? [join(testDir, 'Atelier.lnk')] : shortcutPaths(process.env, app.getPath('desktop'));
  const icon = (await shortcutIcon().catch((e: unknown) => logMain(`shortcut icon copy failed: ${describe(e)}`))) ?? exe;
  const repaired = repairShortcuts(paths, exe, icon, {
    exists: fileExists,
    read: (path) => {
      try {
        const link = shell.readShortcutLink(path);
        return { target: link.target, ...(link.icon ? { icon: link.icon } : {}), ...(link.iconIndex !== undefined ? { iconIndex: link.iconIndex } : {}) };
      } catch {
        return null;
      }
    },
    update: (path, link) => {
      try {
        // The app id too: a shortcut without the one the app registers (setAppUserModelId) keeps its notifications from showing.
        return shell.writeShortcutLink(path, 'update', { ...link, appUserModelId: WINDOWS_APP_ID });
      } catch {
        return false;
      }
    },
    refreshIcons: () => execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'ie4uinit.exe'), ['-show'], () => {}),
  }, checked !== app.getVersion());
  if (repaired.length) logMain(`shortcuts rewritten: ${repaired.join(', ')}`);
  await writeFile(marker, app.getVersion()).catch(() => {});
}

/** Atelier for Chrome and Atelier for Firefox: the Chrome build's folder (for "Load unpacked") and the native host, started with the app. */
let browserBridge: BrowserBridge | null = null;
const browserExtensionDir = app.isPackaged ? join(process.resourcesPath, 'browser-extension') : join(import.meta.dirname, '..', '..', 'browser-extension', 'dist');
/**
 * The browser extension's side panel: a connection of its own to the backend (or in server mode to the relay), signed in
 * as this app is, like one of its windows. The bridge refuses what the panel may not call (panelMayCall).
 */
function openPanel(deliver: (message: unknown) => void, ended: () => void): PanelLink | string {
  if (connection?.mode !== 'local' && connection?.mode !== 'server') return 'Open the Atelier app and choose where it runs first.';
  if (!backend || !backendReady) return 'Atelier is starting: try again in a moment.';
  if (!token) return 'Sign in to the Atelier app first.';
  const { port1, port2 } = new MessageChannelMain();
  post({ kind: 'connect', token }, [port1]);
  let open = true;
  port2.on('message', (event) => deliver(event.data));
  port2.on('close', () => {
    if (!open) return;
    open = false;
    ended();
  });
  port2.start();
  return {
    post: (message) => open && port2.postMessage(message),
    close: () => {
      if (!open) return;
      open = false;
      port2.close();
    },
  };
}

/** The side panel's "Open in Atelier" and "Settings": the app's window comes forward on that chat or settings page. */
function revealFromPanel(reveal: PanelReveal): void {
  if (!app.isReady() || !registeredIpc) return;
  const route = reveal.session ? `#/chat/${reveal.session}` : reveal.settings ? `#/?settings=${reveal.settings}` : '#/';
  const win = appWindows.main();
  if (!win) return void createWindow(route);
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
  app.focus({ steal: true });
  void win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(route)}`).catch(() => undefined);
}

/** A stored file for the side panel (it can't reach the blob scheme): from the backend, or in server mode from the server. */
async function readBlobForPanel(sha256: string): Promise<{ mime: string; bytes: Uint8Array } | undefined> {
  const blob = connection?.mode === 'server' ? await fetchServerBlob(connection.serverUrl, sha256) : await readLocalBlob(sha256);
  if (!blob) return undefined;
  return { mime: blob.mime, bytes: new Uint8Array(await new Response(blob.body).arrayBuffer()) };
}

/** The artifact and inline visual pages for side panels, served on 127.0.0.1 from the first panel on (artifact-pages.ts). */
let artifactPages: Promise<ArtifactPages | undefined> | null = null;
function artifactBase(): Promise<string | undefined> {
  artifactPages ??= startArtifactPages(UI_DIR).catch((error) => {
    logMain(`The side panel's artifact pages couldn't start: ${describe(error)}`);
    artifactPages = null;
    return undefined;
  });
  return artifactPages.then((pages) => pages?.base);
}

function startBrowser(): void {
  try {
    browserBridge = startBrowserBridge({
      configDir: localConfigDir(),
      executable: process.execPath,
      hostJs: app.isPackaged ? join(process.resourcesPath, 'browser', 'browser-host.cjs') : join(import.meta.dirname, 'browser-host.cjs'),
      // A test run with a config folder of its own leaves the person's browsers alone.
      register: !process.env.ATELIER_CONFIG_DIR || process.env.ATELIER_BROWSER_REGISTER === '1',
      log: logMain,
      openPanel,
      revealFromPanel,
      readBlob: readBlobForPanel,
      artifactBase,
      // This computer, for the extension signed in to a server by itself (its name, and that it sits here).
      host: () => (device ? { deviceId: device.id, computer: device.name, server: connection?.mode === 'server' ? connection.serverUrl : null } : undefined),
      // The device link says again which browsers this computer relays.
      onConnections: () => {
        if (connection?.mode === 'server') post({ kind: 'browsers' });
      },
    });
  } catch (error) {
    logMain(`Atelier for Chrome couldn't start: ${describe(error)}`);
  }
}

/** The Mac's desktop widgets, in a build that has their extension (`package:mac`; macOS takes them from signed apps only). */
let macWidgets: MacWidgets | null = null;
function startMacWidgets(): void {
  const contents = join(process.resourcesPath, '..');
  // A test run with a config folder of its own leaves the person's widgets alone, unless it names a group of its own.
  const group = process.env.ATELIER_WIDGETS_GROUP;
  if (process.platform !== 'darwin' || !app.isPackaged || (process.env.ATELIER_CONFIG_DIR && !group) || !existsSync(join(contents, 'PlugIns', 'AtelierWidgets.appex'))) return;
  macWidgets = new MacWidgets({
    group: group ?? 'WG7XM5NA8P.dev.atelier',
    helper: join(contents, 'MacOS', 'atelier-widgets-reload'),
    open: openPanel,
    signedIn: () => !!token,
    account: () => (token && connection ? createHash('sha256').update(`${tokenTarget(connection)} ${token}`).digest('hex') : null),
    log: logMain,
  });
  void macWidgets.start();
}

async function startApp(): Promise<void> {
  // A packaged app has its icon in the bundle; run from the bare Electron binary (development), the Dock would show
  // Electron's.
  if (process.env.ATELIER_HIDE_WINDOW) app.dock?.hide();
  if (!app.isPackaged) {
    try {
      app.dock?.setIcon(join(import.meta.dirname, '..', 'resources', 'icon.png'));
    } catch {
      // No icon file (a stripped build): keep Electron's.
    }
  }
  registerProtocols();
  buildMenu();
  startBrowser();
  startMacWidgets();
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(permission === 'media' ? dictationMicrophone(details as Electron.MediaAccessPermissionRequest) : ALLOWED_PERMISSIONS.has(permission)),
  );
  prepareBrowserSession(session.fromPartition(BROWSER_PARTITION), browserEvents);
  session.fromPartition(BROWSER_PARTITION).protocol.handle(PAGES_SCHEME, (request) => workspacePages.handle(request));
  [device, connection, hourCycle] = await Promise.all([
    loadDevice(),
    loadConnection(),
    systemHourCycle({
      platform: process.platform,
      force24: () => isMac && systemPreferences.getUserDefault('AppleICUForce24HourTime', 'boolean'),
      force12: () => isMac && systemPreferences.getUserDefault('AppleICUForce12HourTime', 'boolean'),
      systemLocale: () => app.getSystemLocale(),
      country: () => app.getLocaleCountryCode(),
      shortTime: () =>
        new Promise((resolve) =>
          execFile('reg', ['query', 'HKCU\\Control Panel\\International', '/v', 'sShortTime'], { windowsHide: true, timeout: 3000 }, (error, stdout) =>
            resolve(error ? null : parseShortTime(stdout)),
          ),
        ),
      env: process.env,
    }).catch(() => null),
    shellPath.then((p) => void (path = mergePaths(p, process.env.PATH))),
  ]);
  buildMenu();
  if (connection) token = await loadToken(tokenTarget(connection));
  const updateSettings = await loadUpdateSettings();
  updates = createUpdates({
    updater: loadUpdater(),
    platform: process.platform,
    arch: process.arch,
    version: app.getVersion(),
    channel: updateSettings.channel,
    saveChannel: (channel) => saveUpdateSettings({ channel }),
    automatic: updateSettings.automatic,
    saveAutomatic: (automatic) => saveUpdateSettings({ automatic }),
    fetch: (url, init) => net.fetch(url, init),
    downloads: app.getPath('downloads'),
    reveal: (file) => shell.showItemInFolder(file),
    onStatus: (status) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('updates:status', status);
    },
    // `off` (end-to-end runs) keeps the app from asking the public feed anything.
    publicFeed: process.env.ATELIER_UPDATE_FEED === 'off' ? null : process.env.ATELIER_UPDATE_FEED || APP.updateFeed,
    publicKey: APP.updatePublicKey || null,
    // macOS replaces its own app bundle (bundle-swap.ts); a copy that isn't installed in a writable place offers the disk image.
    swap: process.platform === 'darwin' && app.isPackaged ? createBundleSwap(process.execPath, join(app.getPath('userData'), 'update-staging')) : null,
    quit: () => app.quit(),
  });
  followConnection();
  setInterval(() => void updates.checkAutomatically(), CHECK_EVERY_MS);
  startBackend();
  registerIpc();
  // A co-op invite that started the app opens its join card.
  createWindow(waitingInvite ?? '');
  waitingInvite = null;
  // After the window: a slow disk mustn't hold up the start.
  setTimeout(() => void repairOwnShortcuts().catch((e: unknown) => logMain(`shortcut check failed: ${describe(e)}`)), 3000);
  app.on('activate', () => {
    if (!appWindows.main()) createWindow();
  });
}

/** Opening Atelier again shows its window: restored, shown if it never was, or made again if there is none. */
app.on('second-instance', (_event, argv) => {
  logMain('opened again');
  const invite = argv.find((arg) => arg.startsWith('atelier://'));
  if (invite) {
    openInvite(invite);
    return;
  }
  const win = appWindows.main();
  if (!win) {
    if (app.isReady() && registeredIpc) createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible() && !process.env.ATELIER_HIDE_WINDOW) win.show();
  win.focus();
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});

// An update that is ready replaces the app bundle as the app goes (macOS), so the next start is the new version.
app.on('will-quit', () => updates?.installOnQuit());

app.on('before-quit', () => {
  // With no line like this, the app didn't quit: it crashed.
  logMain('quitting');
  quitting = true;
  keepAwake.stop();
  macWidgets?.stop();
  // Gives back the mouse and keyboard and shows the apps it hid.
  void computer.dispose();
  macSpeech.closeAll();
  post({ kind: 'shutdown' });
});
