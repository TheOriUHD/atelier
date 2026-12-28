import type { BrowserCall } from '../tools/browser.ts';
/**
 * The whole app backend, shared by the Electron utility process and the web server. `platform`
 * injects the only surface-specific pieces; everything else is identical on desktop and web.
 */
import { renderPdfPages, parsePageList } from '../files/pdf-pages.ts';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, hostname, userInfo } from 'node:os';
import { z } from 'zod';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { flavorOfSep, pathOps } from '../paths.ts';
import {
  accountParticipant,
  isCoopMirror,
  ADMIN_PROCEDURES,
  SharePort,
  type NetworkShare,
  type DecisionServiceConfig,
  type DecisionServiceDraft,
  APP,
  DEVICE_LINK_PROTOCOL,
  McpImportList,
  SshProbe,
  type DeviceService,
  extensionMayCall,
  isExtensionPlatform,
  appError,
  chatGptPlanLabel,
  contract,
  effectiveSafeguards,
  LOCKED_PROCEDURES,
  OIDC_PATH,
  PROVIDER_LABELS,
  PUBLIC_PROCEDURES,
  isLoopbackHost,
  mcpToolName,
  imagePreset,
  isDeviceOnlyPlatform,
  isPersonalProviderId,
  DetectedImageServer,
  type ImageModelInfo,
  LocalServer,
  parseModelRef,
  serveRpc,
  sessionEffort,
  type AppContract,
  type BlobSource,
  type ControllerEvent,
  type ControllerMethods,
  type Handlers,
  type HandlerContext,
  type McpServerStatus,
  type ModelInfo,
  type Usage,
  type PermissionMode,
  type RpcServerConnection,
  type SafeguardCategories,
  type CoopTrack,
  type Message,
  type PaneAnswer,
  type PaneAsk,
  type SessionSummary,
  type Settings,
  type SettingsSnapshot,
  type SshAnswer,
  type SshConnectionView,
  type Transport,
  type UserSummary,
  REPORTS_URL,
  reportTextProblem,
  type Todo,
  THIS_COMPUTER,
  type DeviceNotice,
  MAX_SAVED_PROMPTS,
  needingYou,
} from '@atelier/protocol';
import { AccountError, AccountService, type Authenticated, type ClientInfo } from '../accounts/account-service.ts';
import { TerminalSignIns } from '../accounts/terminal-sign-in.ts';
import { ShareError, shareAddresses, shareName, startShareServer, type ShareBackend, type ShareServer } from '../network/share-server.ts';
import { DeviceRepo, toDeviceSummary } from '../accounts/device-repo.ts';
import { AuditLog } from '../audit/audit-log.ts';
import { auditEntry, isSkip, type AuditEnv } from '../audit/audit-rules.ts';
import { Oidc } from '../accounts/oidc.ts';
import { Passkeys } from '../accounts/passkeys.ts';
import { PrefsRepo, PrefsValidationError } from '../accounts/prefs-repo.ts';
import { ScreenLock, ScreenLockError } from '../accounts/screen-lock.ts';
import { importClaudeCode } from '../mcp/import.ts';
import { McpManager } from '../mcp/manager.ts';
import { PersonalConnectorError, PersonalConnectors } from '../mcp/personal.ts';
import { assertPublicHost } from '../tools/address-guard.ts';
import { downloadAudio, downloadImage, downloadVideo } from '../images/download.ts';
import { createImageAdapter } from '../images/index.ts';
import { generatedImagesFor } from '../images/library.ts';
import { ImageProviderRegistry } from '../images/registry.ts';
import { ImageService, type ImageSessionFacts } from '../images/service.ts';
import { VideoService } from '../images/video-service.ts';
import { AudioService } from '../images/audio-service.ts';
import { openSocket } from '../images/socket.ts';
import { connectorContext } from '../permissions/engine.ts';
import { hostRunnerBinary } from '../workspaces/runner-client.ts';
import { codeContext } from '../workspaces/code-context.ts';
import { projectHooks, projectRules, rememberProjectRule, type ProjectSettings } from '../workspaces/project-rules.ts';
import { isTrusted, onThisMachine, type Workspace } from '../workspaces/workspace.ts';
import { WorkspaceError, WorkspaceManager } from '../workspaces/workspace-manager.ts';
import { TerminalManager, type CommandNews } from '../workspaces/terminals.ts';
import { sinceCommand, type TerminalOutcome } from '../tools/panes.ts';
import { sandboxShell } from '../workspaces/sandbox.ts';
import { SshError, sshConfigHosts } from '../workspaces/ssh.ts';
import { SshAccess, sshSecretId } from '../workspaces/ssh-access.ts';
import * as git from '../workspaces/git.ts';
import { DeviceLinkError, DeviceLinks, type LinkSocket } from '../workspaces/device-links.ts';
import { deviceFetch } from '../workspaces/device-fetch.ts';
import { deviceSocket } from '../workspaces/device-socket.ts';
import { computerDeviceFor } from '../workspaces/computer-device.ts';
import { browserDeviceFor, onDevice, usableBrowsers, type BrowserCandidate } from '../workspaces/browser-device.ts';
import { findFiles, gitDiff, gitStatus, grepFiles, listDir, readFile as readWorkspaceFile, sessionDiff } from '../workspaces/workspace-view.ts';
import { FileBytesError, fileBytes } from '../workspaces/file-bytes.ts';
import { ChatService, ModelHiddenError, type ExtensionCatalog } from '../agent/chat-service.ts';
import { CoopService, type ParticipantInfo } from '../coop/service.ts';
import { coopHandlers } from '../coop/handlers.ts';
import { CoopHost } from '../coop/host.ts';
import { CoopGateway } from '../coop/gateway.ts';
import { withPeerModels } from '../coop/peer-model.ts';
import { lentTools } from '../coop/lent-tools.ts';
import { relayTransport } from '../coop/transport.ts';
import { DEFAULT_COOP_RELAY, generateStaticKey, parseStaticKey, serializeStaticKey } from '../coop/channel.ts';
import { coopAllows } from '../coop/rules.ts';
import { isSideChat, sideChatTitle } from '../agent/side-chat.ts';
import { addTrack, mergeTrack, removeTrack, TrackError, trackBranch, trackDiff, type TrackRecord } from '../coop/tracks.ts';
import { LoopLimitError } from '../agent/loops.ts';
import { PracticeService } from '../scheduled/practice.ts';
import { PushService } from '../scheduled/push.ts';
import { Attention } from '../personal/attention.ts';
import { LiveProgress, standing } from '../personal/live-progress.ts';
import { ChatReminders } from '../personal/chat-reminders.ts';
import { answerableAway, pendingLine } from '../personal/pending-line.ts';
import { PersonalRepo } from '../personal/personal-repo.ts';
import { PhonePush, PUSH_RELAY, type PhoneAbout } from '../personal/phone-push.ts';
import { WidgetError, WidgetService } from '../widgets/service.ts';
import { ScheduledService, ScheduleError, short } from '../scheduled/service.ts';
import { isTimeZone } from '../scheduled/when.ts';
import { UsageLimits } from '../usage/limits.ts';
import { priceUnpriced } from '../usage/backfill.ts';
import { sessionUsage, statsSummary, usageSummary } from '../usage/usage.ts';
import { buildChatExcerpt } from '../reports/chat-excerpt.ts';
import { collectBackendDiagnostics } from '../reports/collect.ts';
import { ReportSendError, submitReport } from '../reports/submit.ts';
import { reportScreenshot } from '../reports/screenshots.ts';
import { GitHub, GitHubError } from '../cloud/github.ts';
import { Codespaces } from '../cloud/codespaces.ts';
import { collectUnusedBlobs, conversationIds, deleteConversations, exportStream } from '../privacy/privacy.ts';
import { Checkpoints } from '../checkpoints/checkpoints.ts';
import { ArtifactRepo } from '../artifacts/artifact-repo.ts';
import { FileRepo } from '../files/file-repo.ts';
import { canExtractText } from '../files/text-extract.ts';
import { NodeWorkspaceFs } from '../fs/workspace-fs.ts';
import { hostReader, instructionGlobals } from '../instructions/instructions.ts';
import { discoverSkills, type ExtensionSource } from '../extensions/skills.ts';
import { discoverCommands } from '../extensions/commands.ts';
import { discoverAgents } from '../extensions/agents.ts';
import { pluginHooks, pluginSources, type Plugin } from '../extensions/plugins.ts';
import { DeviceHomes, hostHome, type HomeSource } from '../extensions/home.ts';
import { installedSkills, installSkills, uninstallSkill, type InstallTarget } from '../extensions/skill-install.ts';
import { InstallError } from '../extensions/github.ts';
import { atelierPlugins, browseMarketplace, installPlugin, uninstallPlugin, type PluginTarget } from '../extensions/marketplaces.ts';
import { hostFs, projectRoots, watchHost, workspaceFs } from '../extensions/sources.ts';
import { RequestInspector } from '../developer/inspector.ts';
import { plainHttpFetch } from '../providers/plain-http.ts';
import { loadTemplateOverrides } from '../prompts/templates.ts';
import { ProjectRepo } from '../projects/project-repo.ts';
import { createAdapter } from '../providers/index.ts';
import { ProviderRegistry } from '../providers/registry.ts';
import { PersonalImageRepo, type PersonalImageAccess } from '../images/personal.ts';
import { PersonalProviderRepo, type PersonalAccess } from '../providers/personal.ts';
import type { ProviderFetch } from '../providers/types.ts';
import { isPersonalSecret, SecretStore, type Cipher } from '../secrets/secret-store.ts';
import { createExcerptReader } from '../search/excerpt.ts';
import { resolveSearchConfig, SearchService } from '../search/service.ts';
import { MapService } from '../shown/places.ts';
import { LinkCards } from '../shown/link-cards.ts';
import { ChatGptAuth } from '../providers/chatgpt-auth.ts';
import { CopilotAuth } from '../providers/copilot-auth.ts';
import { ClaudeCode } from '../claude-code/service.ts';
import { randomUUID as newShareId } from 'node:crypto';
import { isLocalServer } from '../providers/scheduler.ts';
import { ShareHost, type ShareRecord } from '../sharing/host.ts';
import { redeemShareCode, SharedLink, type SharedLinkRecord } from '../sharing/recipient.ts';
import { joinShare, openShareRoom } from '../sharing/relay.ts';
import { createRoom as createRelayRoom, deleteRoom as deleteRelayRoom } from '../coop/channel.ts';
import { OpenRouterConnect } from '../providers/openrouter-auth.ts';
import { costOf, listPrice } from '../providers/prices.ts';
import { GroupRepo } from '../sessions/group-repo.ts';
import { SessionRepo, connectorsOff, type SessionRow } from '../sessions/session-repo.ts';
import { TEMPORARY_MAX_IDLE_MS } from '../sessions/temporary.ts';
import { SettingsService, SettingsValidationError } from '../settings/settings-service.ts';
import { BlobAccess } from '../store/blob-access.ts';
import { BlobStore } from '../store/blobs.ts';
import { MemoryEditingOffError, MemoryInvalidError, MemoryNotFoundError, MemoryService, ModelChoiceError } from '../memory/memory-service.ts';
import { openDatabase } from '../store/db.ts';
import { AutoUpdate } from '../server-updates/auto-update.ts';
import { ServerUpdateError, serverUpdatesFromEnv, type ServerUpdates } from '../server-updates/server-updates.ts';
import { coopRooms, usageEvents, users } from '../store/schema.ts';
import { isNull } from 'drizzle-orm';
import { newId } from '../util/ids.ts';
import { getAt, leafPaths } from '../util/json-path.ts';
import { interpolate, secretRefs } from '../util/interpolate.ts';
import { BuiltinSpeech, DictationError, DictationService } from '../dictation/index.ts';
import { DecisionError, DecisionService } from '../decisions/service.ts';
import { searchTopic, worthRemembering } from '../decisions/helpers.ts';

export interface Logger {
  info(message: string, data?: Record<string, unknown>): void;
  error(message: string, error?: unknown): void;
}

export interface Platform {
  surface: 'desktop' | 'web';
  /** Global config dir: `~/.atelier` on desktop, `/data` on the server. */
  configDir: string;
  /** Database and blob storage. */
  dataDir: string;
  cipher: Cipher;
  env: Record<string, string | undefined>;
  logger: Logger;
  /** Network access for provider adapters; wrapped for the request inspector. */
  fetch?: ProviderFetch;
  /**
   * Network access that looks like a browser's, for search engines' result pages: the desktop passes Chromium's own
   * stack (Node's `fetch` is treated as a bot by some engines). Plain `fetch` when absent.
   */
  webFetch?: ProviderFetch;
  /** Required to create the first account (servers print it to their log); absent when the owner is local. */
  setupToken?: string;
  /** Directory with the runner builds, when this backend may run commands on its own machine (desktop). */
  runnerDir?: string;
  /** The server's own version and updates (Settings › Admin › Server); built from `env` on the web surface when absent. */
  serverUpdates?: ServerUpdates | null;
  /** The desktop: a folder on this machine became one of the person's, so the app may show and open it (Show in Finder). */
  folderTrusted?(root: string): void;
  /**
   * The desktop app's own backend may be shared on the network (Settings › Connection), serving the web app from `uiDir`
   * (its build; null serves the API only).
   */
  share?: { uiDir: string | null };
  /** The desktop: the co-op sessions with a room open, for which the computer stays awake (guests work on it). */
  coopAwake?(sessionIds: string[]): void;
  /**
   * The desktop: computer use on this computer (ARCHITECTURE §22), through the app's main process, which decides what
   * each session may do there. `onEvent` hears when the person held Esc or took the mouse back.
   */
  /** The desktop: Atelier for Chrome on this computer (ARCHITECTURE §22), through the app's main process. */
  browser?: { call: BrowserCall };
  computer?: {
    available(): Promise<boolean>;
    call<M extends keyof ControllerMethods>(sessionId: string, method: M, params: ControllerMethods[M]['params']): Promise<ControllerMethods[M]['result']>;
    onEvent(handler: (sessionId: string, event: ControllerEvent) => void): void;
    /** What the person calls this computer, for a card answered from another of their apps. */
    name?(): string;
  };
}

/** Who is on the other end of a transport, as far as the surface can tell before any RPC. */
export interface ConnectOptions {
  /** Bearer token from a cookie, header or the desktop's secure storage. */
  token?: string;
  client: ClientInfo;
  /** Web: the origin the client reached this server at, where connectors' OAuth sign-ins come back to. */
  origin?: string;
}

export interface Backend {
  connect(transport: Transport, options: ConnectOptions): () => void;
  /** Resolves a bearer token for HTTP routes (blob downloads); null when it isn't a valid sign-in. */
  authenticate(token: string): Promise<Authenticated | null>;
  accounts: AccountService;
  /** Passkey sign-in and registration ceremonies, for the web server's routes. */
  passkeys: Passkeys;
  oidc: Oidc;
  /**
   * A desktop device lending its runner over the device link (ARCHITECTURE §21). Null when the token isn't a
   * usable sign-in; otherwise where the socket's text frames and its close go.
   */
  linkDevice(socket: LinkSocket, token: string, device: { id: string; name: string; platform: string }): Promise<{ receive(text: string): void; closed(): void } | null>;
  /** Ends a sign-in and signs out every connection using it (HTTP logout on the web). */
  logout(sessionId: string): Promise<void>;
  /** "Run on this computer": turns the screen lock off after the desktop verified the person's OS account. */
  removeScreenLock(): Promise<void>;
  /**
   * The web server's `/oauth/callback`: finishes a connector's OAuth sign-in, or connecting OpenRouter. `userId` is
   * whose sign-in the request's cookie carries, if any. Returns why it failed, or null.
   */
  finishSignIn(params: URLSearchParams, userId: string | null): Promise<string | null>;
  readBlob(sha256: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | undefined>;
  /**
   * `readBlob` for a signed-in account: undefined unless something that account may see refers to the blob (store/blob-access.ts).
   * "This computer" has one person, so nothing is checked there.
   */
  readBlobFor(userId: string, sha256: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | undefined>;
  /**
   * A stored file as `blobResponse` (protocol) serves it, for a signed-in account: its type and size from the record, the whole of
   * it as a stream and any range read from disk. Undefined when there is no such file or nothing that account may see refers to it.
   */
  blobSource(userId: string, sha256: string): Promise<BlobSource | undefined>;
  /**
   * Stops everything. `exiting`: the process ends right after, so the file watchers are left to it. Closing one over a
   * folder of many (symlinked) skills blocks the process for seconds, and the app waits for that process to end before it
   * goes back to its first-run choice.
   */
  dispose(options?: { exiting?: boolean }): Promise<void>;
}

/** A terminal's lines the assistant is told with news of a command. */
const NEWS_LINES = 60;
/** What a shell sent, without its colours and cursor moves; a line written over keeps what came last. */
const plainOutput = (raw: string): string =>
  raw
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b(\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(\x07|\x1b\\)|[@-Z\\-_=>])/g, '')
    .split(/\r*\n/)
    .map((line) => line.split('\r').findLast((l) => l.trim()) ?? '')
    .join('\n');

/** How long a window has to say what its panes show. */
const PANE_ASK_MS = 12_000;

interface Connection {
  rpc: RpcServerConnection<AppContract>;
  subscriptions: Set<string>;
  client: ClientInfo;
  /** Resolves once the connect-time token has been checked. */
  ready: Promise<void>;
  auth: Authenticated | null;
  /** Set when a desktop app registered the device this connection comes from. */
  deviceId: string | null;
  origin: string | undefined;
  /** Set by `app.launch`: which install of a phone app this is and which start of it (see `phoneHeld`). */
  launch?: { key: string; id: string };
  /** Set by `panes.able`: this app shows panes and answers for them. */
  panes?: boolean;
}

/** What co-op refuses a person, said to them as it is (agent/coop-turns.ts answerWithProblem, chat-service.ts). */
const COOP_REFUSALS = /^(That isn’t a model|That model is a guest|The host doesn’t share|The host hasn’t agreed|Asking for a model by name|That emoji isn’t|Ask for a second opinion|Message not found|You have \d+ messages waiting)/;

/** Said when a shared connector at a loopback address can't be reached: on a server that address is the server itself. */
const LOOPBACK_ON_SERVER =
  'That address is the Atelier server itself. A connector on your own computer goes under Customize › Connectors › Your connectors, added in the desktop app on that computer.';

/** A session's overrides with its image model set, or gone again on null. */
function withImageModel(overrides: Record<string, unknown>, imageModel: string | null | undefined): Record<string, unknown> {
  if (imageModel === undefined) return overrides;
  const { imageModel: _old, ...rest } = overrides;
  return imageModel === null ? rest : { ...rest, imageModel };
}

/**
 * What a device on the network may not do on a desktop app's own backend shared there (Settings › Connection): sign in
 * without the password, the screen lock and the sharing itself, which belong to whoever sits at that computer; accounts,
 * because it has one person; and adding folders, whose paths would be that computer's, picked on another.
 */
const NOT_OVER_NETWORK: ReadonlySet<keyof AppContract['procedures']> = new Set<keyof AppContract['procedures']>([
  'auth.setup',
  'auth.setupLocal',
  'auth.localSignIn',
  'auth.signup',
  'auth.checkInvite',
  'auth.acceptInvite',
  'lock.unlock',
  'lock.lock',
  'lock.set',
  'lock.clear',
  'lock.setAutoLock',
  'network.status',
  'network.set',
  'network.signOutAll',
  'users.create',
  'users.update',
  'users.resetPassword',
  'users.delete',
  'invites.list',
  'invites.create',
  'invites.revoke',
  'workspaces.addLocal',
]);

/** What a server takes from its people's desktop devices (ARCHITECTURE §21, device services). */
const SERVER_DEVICE_SERVICES: readonly DeviceService[] = ['runner', 'scratch', 'ssh', 'mcp', 'home', 'http', 'ws', 'computer', 'browser'];


/** How long one computer-use call through a person's desktop may take: a batch of steps waits on apps there. */
const COMPUTER_CALL_MS = 5 * 60_000;
/** One Atelier for Chrome call there: a page that loads slowly, or a screenshot of a big one. */
const BROWSER_CALL_MS = 2 * 60_000;

/** A chat always works in Auto mode: there is no mode to pick there (Code has them), whatever the session or the admin's default says. */
export const workingMode = (mode: PermissionMode, mergedChat: boolean): PermissionMode => (mergedChat ? 'auto' : mode);

export async function createBackend(platform: Platform): Promise<Backend> {
  const db = openDatabase(join(platform.dataDir, 'atelier.db'));
  const blobs = new BlobStore(db, join(platform.dataDir, 'blobs'));
  const blobAccess = new BlobAccess(db);
  const fs = new NodeWorkspaceFs();
  const settings = new SettingsService(fs, platform.configDir);
  await settings.load();
  settings.watch();
  const secrets = new SecretStore(db, platform.cipher);
  // Requests that carry a `pin` (the addresses the address guard checked: WebFetch, search excerpts, personal connectors,
  // hosted image results) connect to exactly those; every other request is the platform's `fetch`.
  const httpFetch = platform.fetch ?? plainHttpFetch((url, init) => fetch(url, init), { pinnedOnly: true });
  const sessions = new SessionRepo(db);
  const groups = new GroupRepo(db);
  const artifacts = new ArtifactRepo(db);
  const files = new FileRepo(db, blobs);
  const projects = new ProjectRepo(db);
  let promptOverrides = await loadTemplateOverrides(fs, join(platform.configDir, 'prompts'));

  // The desktop app's own backend has one person and is reachable only through the app's MessagePorts, not a socket.
  const local = platform.surface === 'desktop' && !platform.setupToken;
  // The admin activity log is for shared servers: a backend with one person has nobody to account to, and writes nothing.
  const audit = new AuditLog(db, { enabled: () => !local, onError: (message, error) => platform.logger.error(message, error) });
  /** Chat and Cowork are one: every chat but a temporary one, and old Cowork tasks, work as tasks when they need to. */
  const mergedChat = (session: { mode: string; temporary?: unknown }) => (session.mode === 'chat' || session.mode === 'work') && !session.temporary;
  const accounts = new AccountService(db, () => settings.effective.server.signup, audit);
  // Terminals signing in through the browser (servers only; a desktop's own backend has nobody to approve them).
  const terminalSignIns = new TerminalSignIns(accounts, local ? null : audit);
  const screenLock = new ScreenLock(join(platform.dataDir, 'screen-lock.json'));
  if (local) await screenLock.load();
  // A device coming or going changes which of its user's workspaces are available, and what its windows offer.
  const links = new DeviceLinks(
    (userId) => {
      emitToUser(userId, 'devices.changed', {});
      void workspaceManager
        .list(userId)
        .then((list) => emitToUser(userId, 'workspaces.changed', list))
        .catch((e: unknown) => platform.logger.error('workspace update broadcast failed', e));
      void registry.devicesChanged(userId).catch((e: unknown) => platform.logger.error('personal provider update failed', e));
      void imageRegistry.devicesChanged(userId).catch((e: unknown) => platform.logger.error('personal image provider update failed', e));
      // Their connectors that run there (or failed for want of it), and the config from its home folder.
      personal.devicesChanged(userId);
      deviceHomes.forget(userId);
      emitToUser(userId, 'extensions.changed', {});
    },
    (userId, deviceId) => {
      deviceHomes.forget(userId, deviceId);
      emitToUser(userId, 'extensions.changed', {});
    },
  );
  /**
   * Which of a person's computers a session's computer use reaches on a server (`computerDeviceFor`): the one its folder
   * is on (Remote Control runs there, wherever it is written from), else the one they last wrote from.
   */
  const lastDevice = new Map<string, string>();
  const lastDeviceOf = new Map<string, string>();
  const computerDevice = async (session: { id: string; userId: string | null; workspaceId: string | null }, service: DeviceService = 'computer'): Promise<{ device: string | null; folderDevice: string | null }> => {
    const userId = session.userId;
    if (!userId) return { device: null, folderDevice: null };
    const folderDevice = session.workspaceId ? await workspaceManager.deviceOf(userId, session.workspaceId) : null;
    const lends = (id: string) => !!links.info(userId, id)?.services.includes(service);
    const device = computerDeviceFor({ folderDevice, lastInSession: lastDevice.get(session.id), lastAnywhere: lastDeviceOf.get(userId), devices: links.devices(userId), lends });
    return { device, folderDevice };
  };
  /**
   * Which of a person's browsers a session's Browser tool works in on a server (`browserDeviceFor`): the one the model
   * named, else the one it works in, else the one on the device the latest message came from, else the last used, else
   * any online. Never an error while one is online.
   */
  const namedBrowser = new Map<string, string>();
  const lastBrowser = new Map<string, string>();
  const lastBrowserOf = new Map<string, string>();
  const browserCandidates = (userId: string): BrowserCandidate[] =>
    links.devices(userId).flatMap((id) => {
      if (!links.info(userId, id)?.services.includes('browser')) return [];
      const hello = links.hello(userId, id);
      const ext = hello?.extension;
      return [
        ext
          ? { deviceId: id, direct: true, remote: ext.remote, installIds: [ext.installId], ...(ext.hostDeviceId ? { hostDeviceId: ext.hostDeviceId } : {}) }
          : { deviceId: id, direct: false, remote: true, installIds: hello?.browserInstalls ?? [] },
      ];
    });
  const browserChoice = (sessionId: string, userId: string) => ({
    candidates: browserCandidates(userId),
    named: namedBrowser.get(sessionId),
    inSession: lastBrowser.get(sessionId),
    ownDevice: lastDevice.get(sessionId),
    lastAnywhere: lastBrowserOf.get(userId),
  });
  /** How a browser is named to the model and the person: the extension's own device name, or the desktop's computer. */
  const browserName = async (userId: string, c: BrowserCandidate) => {
    const name = await deviceName(userId, c.deviceId);
    return c.direct ? name : `Browser on ${name}`;
  };
  /** A message or action from a window: which app it came from, and on a server which of the person's computers. */
  const heard = (sessionId: string, from: Pick<Connection, 'client' | 'auth' | 'deviceId' | 'panes'>) => {
    chat.heardFrom(sessionId, from.client.clientKind);
    if (from.panes) panesSeen.add(sessionId);
    // A desktop app's windows reach a server over /api/ws like the web app: its sign-in says it is a desktop's, and the
    // device it registered (`devices.register`) which computer; the extension says both when it connects.
    const kind = from.auth?.clientKind ?? from.client.clientKind;
    const deviceId = from.deviceId ?? from.client.deviceId;
    if (platform.surface !== 'web' || (kind !== 'desktop' && kind !== 'extension') || !deviceId) return;
    lastDevice.set(sessionId, deviceId);
    void sessions.getRow(sessionId).then((row) => row?.userId && lastDeviceOf.set(row.userId, deviceId));
  };  /** A device's name, for what its person reads ("offline on MacBook", "from MacBook"). */
  const deviceName = async (userId: string, deviceId: string) => (await devices.list(userId, null, () => false)).find((d) => d.id === deviceId)?.name ?? 'your computer';
  const deviceHomes = new DeviceHomes(links, deviceName);
  /** Waits up to three seconds for one of the person's desktops to allow the address it lends as `id`. */
  const lentSoon = async (userId: string, id: string) => {
    for (let i = 0; i < 30; i++) {
      if (links.devices(userId).some((d) => links.info(userId, d)?.lending.http.some((a) => a.id === id))) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const github = new GitHub({ fetch: httpFetch, secrets, clientId: () => settings.effective.cloud.github.clientId ?? null });
  const codespaces = new Codespaces({ fetch: httpFetch, github, ...(platform.env.ATELIER_GH ? { gh: platform.env.ATELIER_GH } : {}) });
  const sandboxReach = sandboxShell(platform.env, platform.dataDir);
  const workspaceManager = new WorkspaceManager({
    db,
    ...(platform.folderTrusted ? { trusted: platform.folderTrusted } : {}),
    // Only the desktop runs folders on its own machine (and reaches SSH hosts); a server's runner builds go to codespaces.
    runnerBinary: platform.surface === 'desktop' && platform.runnerDir ? hostRunnerBinary(platform.runnerDir) : null,
    runnerDir: platform.runnerDir ?? null,
    scratchDir: join(platform.dataDir, 'scratch-workspaces'),
    // Chats' sandboxes: in the server's sandbox container, or on this computer for the desktop's own backend.
    ...(platform.surface === 'web' ? (sandboxReach ? { sandboxShell: sandboxReach } : {}) : { chatSandboxDir: join(platform.dataDir, 'chat-sandboxes') }),
    sshShell: (userId, host) => sshAccess.shell(userId, host),
    deviceSsh: (userId, deviceId, host) => sshAccess.onDevice(userId, deviceId, host),
    codespaceShell: (userId, name) => codespaces.shell(userId, name),
    codespaceWake: async (userId, name, waking) => void (await codespaces.wake(userId, name, waking)),
    codespaceWaking: (workspaceId, waking) => void chat.workspaceWaking(workspaceId, waking),
    links,
    logger: platform.logger,
  });
  // Folders added before the desktop kept its list in step (an agent's move): it learns of them once, at start.
  if (platform.folderTrusted) void workspaceManager.localRoots().then((roots) => roots.forEach((root) => platform.folderTrusted!(root)), () => undefined);
  const terminals = new TerminalManager<Connection>({
    data: (owner, terminalId, data) => owner.rpc.emit('terminals.data', { terminalId, data }),
    exit: (owner, terminalId, code) => owner.rpc.emit('terminals.exit', { terminalId, code }),
    news: (news) =>
      void (async () => {
        const text = await terminalText(news);
        chat.noteTerminal(news.sessionId, { pane: `terminal/${news.key}`, title: news.title, command: news.command, by: news.by, state: news.state, text });
      })().catch(() => undefined),
  });
  /** A terminal's last lines as its window draws them; without one, what the shell sent, roughly as text. */
  const terminalText = async (news: CommandNews): Promise<string> => {
    const shown = news.state !== 'closed' && paneWindows.has(news.sessionId) ? await askPanes(news.sessionId, { op: 'read', pane: `terminal/${news.key}`, lines: NEWS_LINES }) : null;
    return sinceCommand(shown?.ok ? (shown.text ?? '') : plainOutput(news.output).split('\n').slice(-NEWS_LINES).join('\n'), news.command);
  };
  /** Bash with `terminal` (tools/panes.ts): in the tab named, or a new one with that title. */
  const runInPane = async (sessionId: string, command: string, terminal: string): Promise<TerminalOutcome> => {
    const named = /^terminal\/(\w+)$/.exec(terminal)?.[1];
    let title = terminal.slice(0, 60);
    let key = named;
    if (named) {
      const open = await askPanes(sessionId, { op: 'list' });
      title = (open.ok && open.panes?.find((p) => p.pane === terminal)?.title) || 'Terminal';
    } else {
      const opened = await askPanes(sessionId, { op: 'terminal', title });
      if (!opened.ok) throw new Error(opened.error);
      key = opened.panes?.[0]?.pane.split('/')[1];
    }
    if (!key) throw new Error('No terminal opened.');
    let id = terminals.at({ sessionId, key });
    // The tab is there before its shell.
    for (let i = 0; !named && !id && i < 50; i++) {
      await new Promise((r) => setTimeout(r, 200));
      id = terminals.at({ sessionId, key });
    }
    if (!id) throw new Error(named ? `${terminal} is closed. Give a short title instead to open a new terminal.` : 'The terminal opened, but its shell didn’t start.');
    if (!named && !(await terminals.prompt(id))) throw new Error('The terminal opened, but its shell didn’t get to a prompt, so nothing was typed there.');
    const news = await terminals.run(id, command, title, !named);
    return { pane: `terminal/${key}`, title, state: news.state, text: await terminalText(news) };
  };
  const prefs = new PrefsRepo(db);
  // Questions an SSH connection puts to the person (a new host's key, a password): shown in their windows, answered by id.
  const sshWaiting = new Map<string, { userId: string; resolve(answer: SshAnswer): void; reject(error: Error): void }>();
  const sandboxesMaking = new Map<string, Promise<Workspace>>();
  // On a server, SSH hosts are reached from the person's desktop: its ssh probes there, the questions are asked here.
  const throughDevice = <T>(asked: Promise<unknown>, parse: (value: unknown) => T): Promise<T> =>
    asked.then(parse, (e: unknown) => Promise.reject(e instanceof DeviceLinkError ? new SshError(e.message) : e));
  const sshAccess = new SshAccess({
    ssh: platform.env.ATELIER_SSH ?? 'ssh',
    dir: join(platform.dataDir, 'ssh'),
    device: {
      probe: (userId, deviceId, connection, answers) => throughDevice(links.request(userId, deviceId, { op: 'ssh.probe', connection, answers }, 60_000), (v) => SshProbe.parse(v)),
      test: (userId, deviceId, connection, answers) => throughDevice(links.request(userId, deviceId, { op: 'ssh.test', connection, answers }, 60_000), (v) => z.string().parse(v)),
    },
    connections: async (userId) => (await prefs.get(userId)).ssh.connections,
    secrets: { get: (id) => secrets.get(id), set: (secret) => secrets.set(secret), delete: (id) => secrets.delete(id) },
    prompt: (userId, prompt) =>
      new Promise<SshAnswer>((resolve, reject) => {
        const timer = setTimeout(() => {
          sshWaiting.delete(prompt.id);
          emitToUser(userId, 'ssh.promptClosed', { id: prompt.id });
          reject(new Error('Nobody answered the connection prompt in time.'));
        }, 5 * 60_000);
        sshWaiting.set(prompt.id, {
          userId,
          resolve: (answer) => (clearTimeout(timer), resolve(answer)),
          reject: (error) => (clearTimeout(timer), reject(error)),
        });
        emitToUser(userId, 'ssh.prompt', prompt);
      }),
  });
  const devices = new DeviceRepo(db);
  const passkeys = new Passkeys(db, accounts);
  const oidc = new Oidc({ db, accounts, secrets, log: (message, reason) => platform.logger.error(message, reason) });

  const connections = new Set<Connection>();
  /** The window that shows a session's panes, the latest that said so (`panes.ready`), and the sessions one ever did for. */
  const paneWindows = new Map<string, Connection>();
  const panesSeen = new Set<string>();
  const paneAsks = new Map<string, { connection: Connection; resolve(answer: PaneAnswer): void }>();
  const askPanes = async (sessionId: string, ask: PaneAsk): Promise<PaneAnswer> => {
    // A session's first message is answered while its window still opens.
    for (let i = 0; i < 20 && !paneWindows.has(sessionId); i++) await new Promise((r) => setTimeout(r, 250));
    const connection = paneWindows.get(sessionId);
    if (!connection) return { ok: false, error: 'No Atelier window shows this conversation right now, so its panes can’t be read. Ask the person to open it.' };
    const askId = newId();
    return new Promise((resolve) => {
      const timer = setTimeout(() => done({ ok: false, error: 'The Atelier window didn’t answer. It may be asleep or loading: try once more.' }), PANE_ASK_MS);
      const done = (answer: PaneAnswer) => {
        clearTimeout(timer);
        paneAsks.delete(askId);
        resolve(answer);
      };
      paneAsks.set(askId, { connection, resolve: done });
      connection.rpc.emit('panes.ask', { askId, sessionId, ask });
    });
  };
  /** Co-op (ARCHITECTURE §24): who else takes part in a session, and what they may do. */
  const coop = new CoopService({
    db,
    sessionRow: async (id) => (await sessions.getRow(id)) ?? null,
    account: async (userId) => {
      try {
        const user = await accounts.get(userId);
        return { name: user.name, avatar: user.avatar };
      } catch {
        return null;
      }
    },
    emit: (sessionId, event) => chat.notify(sessionId, event),
    changed: (sessionId, userIds) => void notifyParticipants(sessionId, userIds),
    watchers: (sessionId) => new Set([...connections].flatMap((c) => (c.subscriptions.has(sessionId) && c.auth ? [c.auth.user.id] : []))),
    // A guest picks from the host's own visible models while the host shares them (never another guest's).
    hostModels: async (userId) => ((await registry.listModels?.(userId)) ?? []).filter((m) => !m.hidden && m.available !== false).map((m) => ({ ref: m.ref, displayName: m.displayName })),
    // Guests from other computers, through the relay (set up once the chat service exists, below).
    relay: {
      invite: (sessionId) => coopHost?.port.invite(sessionId) ?? null,
      knocking: (sessionId) => coopHost?.port.knocking(sessionId) ?? [],
      peerOnline: (sessionId, participantId) => coopHost?.port.peerOnline(sessionId, participantId) ?? false,
      enabled: () => !!coopHost && !!coopRelayUrl(),
    },
    surface: platform.surface,
  });
  /**
   * Co-op across computers (ARCHITECTURE §24): this backend hosting sessions for guests elsewhere, and its people's seats
   * in sessions elsewhere. A desktop's one person, or a server's accounts, each with their own key.
   */
  let coopHost: CoopHost | null = null;
  let coopGateway: CoopGateway | null = null;
  /**
   * The relay co-op between computers uses; `ATELIER_COOP_RELAY` empty turns it off. A server's teammates need none:
   * it is for invite links to people elsewhere, and joining sessions elsewhere.
   */
  const coopRelayUrl = (): string | null => {
    const value = platform.env.ATELIER_COOP_RELAY;
    return value === undefined ? DEFAULT_COOP_RELAY : value.trim() || null;
  };
  type Events = AppContract['events'];
  type EventPayload = Parameters<RpcServerConnection<AppContract>['emit']>[1] & object;
  const isAdmin = (c: Connection) => c.auth?.user.role === 'admin';
  const emitWhere = <E extends keyof Events & string>(pick: (c: Connection) => boolean, event: E, payload: EventPayload) => {
    for (const c of connections) if (c.auth && pick(c)) {
      if (event === 'sessions.changed') {
        const summary = payload as SessionSummary;
        void sessions.getRow(summary.id).then(async (row) => {
          if (row && await canAccessSession(row, c)) c.rpc.emit(event, payload as never);
          else c.rpc.emit('sessions.removed', { id: summary.id });
        }).catch((error: unknown) => platform.logger.error('session access check failed', error));
      } else c.rpc.emit(event, payload as never);
    }
  };
  /** Events about one user's data go to that user's connections only. */
  const emitToUser = <E extends keyof Events & string>(userId: string | null, event: E, payload: EventPayload) => emitWhere((c) => c.auth?.user.id === userId, event, payload);

  /**
   * Regular users see which providers exist and the model defaults, never URLs, headers or key references. Of the
   * safeguards they see only what applies to them: on with what it covers, or off with nothing. The switch for
   * everyone, the categories while they don't apply and the helpline text are the admin's.
   */
  const publicSettings = (snapshot: SettingsSnapshot, user: UserSummary): SettingsSnapshot => {
    const effective = snapshot.effective as Settings;
    const own = effectiveSafeguards(effective.safeguards, user.safeguards);
    const categories = Object.fromEntries(Object.keys(effective.safeguards.categories).map((c) => [c, !!own?.categories.includes(c as keyof SafeguardCategories)]));
    return {
      effective: {
        ...effective,
        providers: effective.providers.map((p) => ({ id: p.id, type: p.type, name: p.name, enabled: p.enabled })),
        pricing: {},
        imageProviders: effective.imageProviders.map((p) => ({ id: p.id, type: p.type, name: p.name, enabled: p.enabled })),
        imagePricing: {},
        mcpServers: {},
        // The commands the system runs, where web searches go with which key, and what the administrator tells the
        // models, are the admin's business (the system AGENTS.md is admin-only too).
        hooks: {},
        prompts: { organizationInstructions: '' },
        // A model's own system prompt is the admin's too.
        models: { ...effective.models, overrides: Object.fromEntries(Object.entries(effective.models.overrides).map(([ref, { systemPrompt: _, ...o }]) => [ref, o])) },
        capabilities: { ...effective.capabilities, webSearch: { enabled: effective.capabilities.webSearch.enabled, provider: effective.capabilities.webSearch.provider } },
        // Which decision services there are, where and with which key, is the admin's business too.
        decisions: { ...effective.decisions, services: [] },
        safeguards: { enabled: !!own, categories: categories as SafeguardCategories, profile: own?.younger ? 'younger' : 'adult', crisisResources: '' },
      },
      origins: {},
      projectRoot: null,
      errors: [],
    };
  };
  const settingsFor = (c: Connection) => (isAdmin(c) ? settings.snapshot() : publicSettings(settings.snapshot(), c.auth!.user));
  /** Hidden models are an admin decision: only admins see them (to unhide them). */
  // A model that runs on a phone is for that phone alone: the person's other windows don't list it.
  const forThisDevice = (c: Connection, m: ModelInfo) => !m.personal?.exclusive || m.personal.deviceId === c.deviceId;
  const modelsFor = (c: Connection, all: ModelInfo[]) => all.filter((m) => forThisDevice(c, m) && (isAdmin(c) || !m.hidden));
  const imageModelsFor = (c: Connection, all: ImageModelInfo[]) => (isAdmin(c) ? all : all.filter((m) => !m.hidden));

  /** Ends the sign-in of matching connections, which then show the sign-in screen. */
  const signOutWhere = (pick: (c: Connection) => boolean) => {
    for (const c of connections) {
      if (!c.auth || !pick(c)) continue;
      c.auth = null;
      c.subscriptions.clear();
      c.rpc.emit('auth.signedOut', {});
    }
  };
  /** Sign-ins that ended (signed out, revoked): their windows show the sign-in screen and devices linked with them disconnect. */
  const signInsEnded = (pick: (signInId: string, userId: string) => boolean) => {
    signOutWhere((c) => pick(c.auth!.sessionId, c.auth!.user.id));
    links.closeSignedOut(pick);
    liveProgress.signedOut(pick);
  };

  const inspector = new RequestInspector(() => settings.effective.developer.inspector);
  inspector.on('request', (request) => {
    for (const c of connections) if (isAdmin(c)) c.rpc.emit('developer.request', request);
  });
  // Provider sign-ins are admin-wide; token calls bypass the request inspector.
  const chatgpt = new ChatGptAuth({
    fetch: httpFetch,
    secrets: { get: (id) => secrets.get(id), set: (secret) => secrets.set(secret), delete: (id) => secrets.delete(id) },
    ...(Number(platform.env.ATELIER_CHATGPT_CALLBACK_PORT) >= 0 && platform.env.ATELIER_CHATGPT_CALLBACK_PORT ? { port: Number(platform.env.ATELIER_CHATGPT_CALLBACK_PORT) } : {}),
  });
  // GitHub Copilot signs in with the device flow, which needs no redirect: every backend has it. Like the providers, its
  // sign-in is the admins' and serves everyone the provider is shared with. Its token calls go around the request inspector.
  const copilot = new CopilotAuth({
    fetch: httpFetch,
    secrets: { get: (id) => secrets.get(id), set: (secret) => secrets.set(secret), delete: (id) => secrets.delete(id) },
  });
  // Claude Plan: Claude Code, run on this machine with each person's own sign-in (claude-code/service.ts). Its download
  // comes from the npm registry and goes around the request inspector, like the other sign-ins' calls.
  const claudeCode = new ClaudeCode({
    dir: join(platform.dataDir, 'claude-code'),
    fetch: (input, init) => fetch(input, init),
    env: platform.env,
    desktop: platform.surface === 'desktop',
    readBlob: (sha) => blobs.read(sha),
    log: (message) => platform.logger.info(message),
  });
  // Providers shared with this Atelier (sharing/recipient.ts): one encrypted record each, and its channel once used.
  const lentBlobs = new Map<string, { bytes: Uint8Array; count: number }>();
  const sharedRecordId = (providerId: string) => `shared-provider-${providerId}`;
  const isSharingSecret = (id: string) => id === 'provider-shares' || id === 'share-device-key' || id.startsWith('shared-provider-');
  const sharedLinks = new Map<string, Promise<SharedLink | null>>();
  const sharedName = () => (platform.surface === 'desktop' ? 'Atelier' : 'Atelier server');
  const sharedLink = (providerId: string): Promise<SharedLink | null> => {
    let link = sharedLinks.get(providerId);
    if (!link) {
      link = (async () => {
        const stored = await secrets.get(sharedRecordId(providerId)).catch(() => undefined);
        if (!stored) return null;
        return new SharedLink(JSON.parse(stored) as SharedLinkRecord, {
          join: joinShare,
          name: sharedName(),
          version: APP.version,
          save: async (record) => void (await secrets.set({ id: sharedRecordId(providerId), label: `Shared provider: ${record.share.provider}`, kind: 'token', value: JSON.stringify(record) })),
          readBlob: (sha) => blobs.read(sha),
        });
      })();
      sharedLinks.set(providerId, link);
    }
    return link;
  };
  const claudeCodeStatus = async (userId: string) => ({ ...(await claudeCode.status(userId)), perPerson: platform.surface === 'web' });
  const personalRepo = new PersonalProviderRepo(db);
  const personalImages = new PersonalImageRepo(db);
  const personalAccess: PersonalAccess = {
    repo: personalRepo,
    imageServer: async (id) => !!(await personalImages.get(id)),
    lends: (userId, deviceId, providerId) => {
      const info = links.info(userId, deviceId);
      return !!info && info.services.includes('http') && info.lending.http.some((a) => a.id === providerId);
    },
    fetch: (userId, deviceId, providerId) => deviceFetch(links, userId, deviceId, providerId),
    toolCalling: async (userId) => Object.fromEntries(Object.entries((await prefs.get(userId)).personalModels).map(([ref, o]) => [ref, o.toolCalling])),
    setToolCalling: async (userId, ref, value) => emitToUser(userId, 'prefs.changed', await prefs.set(userId, ['personalModels', ref, 'toolCalling'], value)),
  };
  const registry = new ProviderRegistry({
    db,
    settings,
    secrets,
    env: platform.env,
    createAdapter,
    // Plain-HTTP model servers go without fetch's 300-second timeouts (providers/plain-http.ts).
    // ATELIER_MODEL_IDLE_TIMEOUT_MS overrides how long such a request may receive nothing (15 minutes).
    adapterDeps: {
      fetch: inspector.wrap(platform.fetch ?? plainHttpFetch(httpFetch, { idleMs: Number(platform.env.ATELIER_MODEL_IDLE_TIMEOUT_MS) || undefined })),
      // A shared provider's recipient sends the images and files of its request along; they are read from here while it runs.
      readBlob: (sha) => { const lent = lentBlobs.get(sha); return lent ? Promise.resolve(lent.bytes) : blobs.read(sha); },
      ...(chatgpt ? { chatgpt } : {}),
      copilot,
      claudeCode,
      shared: { link: (id: string) => sharedLink(id) },
      log: (message: string) => platform.logger.info(message),
    },
    // A server reaches people's own model servers through their desktops.
    ...(platform.surface === 'web' ? { personal: personalAccess } : {}),
    // Hidden models are for admins; everyone else is refused one sent by name (providers/registry.ts).
    isAdmin: async (userId) => (await accounts.get(userId)).role === 'admin',
  });
  // "Connect with OpenRouter": mints a key in the person's account and saves the provider with it.
  // Sharing this Atelier's providers with another (sharing/host.ts). The shares, relay tokens and keys are one encrypted record.
  const SHARES_SECRET = 'provider-shares';
  let shareKey: Promise<ReturnType<typeof parseStaticKey>> | null = null;
  const shareHost = new ShareHost({
    load: async () => JSON.parse((await secrets.get(SHARES_SECRET).catch(() => undefined)) ?? '[]') as ShareRecord[],
    save: async (records) => void (await secrets.set({ id: SHARES_SECRET, label: 'Shared providers', kind: 'token', value: JSON.stringify(records) })),
    relayUrl: () => coopRelayUrl(),
    createRoom: (url) => createRelayRoom(url),
    deleteRoom: (url, room, token) => deleteRelayRoom(url, room, token),
    openRoom: openShareRoom,
    staticKey: () =>
      (shareKey ??= (async () => {
        const stored = await secrets.get('share-device-key').catch(() => undefined);
        if (stored) return parseStaticKey(stored);
        const made = generateStaticKey();
        await secrets.set({ id: 'share-device-key', label: 'Sharing key', kind: 'token', value: serializeStaticKey(made) });
        return made;
      })()),
    provider: (id) => {
      const p = settings.effective.providers.find((c) => c.id === id);
      return p ? { name: p.name, type: p.type, enabled: p.enabled, local: isLocalServer(p.baseUrl) } : null;
    },
    models: async (providerId) => (await registry.listModels()).filter((m) => m.providerId === providerId),
    adapter: async (providerId) => {
      const first = (await registry.listModels()).find((m) => m.providerId === providerId);
      if (!first) throw new Error('The provider has no models now.');
      return (await registry.resolve(first.ref)).adapter;
    },
    price: (model, type) => settings.effective.pricing[model.ref] ?? listPrice(type, model.modelId),
    planUsedPercent: async (providerId, type) => {
      if (type === 'chatgpt') {
        const limits = (await chatgpt.status().catch(() => null))?.limits;
        const used = [limits?.primary, limits?.secondary].flatMap((w) => (w && typeof w.usedPercent === 'number' ? [w.usedPercent] : []));
        return used.length ? Math.max(...used) : null;
      }
      if (type === 'mistral-vibe') return (await registry.planUsage(providerId).catch(() => null))?.usedPercent ?? null;
      return null;
    },
    lendBlobs: (lent) => {
      for (const [sha, bytes] of lent) lentBlobs.set(sha, { bytes, count: (lentBlobs.get(sha)?.count ?? 0) + 1 });
      return () => {
        for (const sha of lent.keys()) {
          const entry = lentBlobs.get(sha);
          if (entry && --entry.count <= 0) lentBlobs.delete(sha);
        }
      };
    },
    sharerName: async () => (platform.surface === 'desktop' ? ((await accounts.list().catch(() => []))[0]?.name ?? 'Someone') : sharedName()),
    changed: () => undefined,
    log: (message) => platform.logger.info(message),
  });
  if (coopRelayUrl()) void shareHost.start().catch((e: unknown) => platform.logger.error('shared providers could not start', e));
  const openrouter = new OpenRouterConnect({ fetch: httpFetch, surface: platform.surface, save: (draft) => registry.save(draft) });
  const imageRegistry = new ImageProviderRegistry({
    db,
    settings,
    secrets,
    env: platform.env,
    createAdapter: createImageAdapter,
    adapterDeps: {
      // A local server says nothing until the image is done: a plain-HTTP request may wait as long as a job may run.
      fetch: inspector.wrap(platform.fetch ?? plainHttpFetch(httpFetch, { idleMs: 60 * 60_000 })),
      socket: openSocket,
      ...(chatgpt ? { chatgpt } : {}),
    },
    scheduler: registry.scheduler,
    text: {
      queue: (id) => registry.queueOf(id),
      free: (id, signal) => registry.freeGpu(id, signal),
      key: (id) => registry.rawKey(id),
      has: (id) => settings.effective.providers.some((p) => p.id === id),
      personal: async (id) => !!(await personalRepo.get(id)),
    },
    // A server reaches people's own image servers through their desktops, by the addresses lent there.
    ...(platform.surface === 'web'
      ? {
          personal: {
            repo: personalImages,
            lends: (userId, deviceId, providerId) => {
              const info = links.info(userId, deviceId);
              return !!info?.services.includes('http') && info.lending.http.some((a) => a.id === providerId);
            },
            fetch: (userId, deviceId, providerId) => deviceFetch(links, userId, deviceId, providerId),
            socket: (userId, deviceId, providerId, headers) => deviceSocket(links, userId, deviceId, providerId, headers),
          } satisfies PersonalImageAccess,
        }
      : {}),
  });
  // Dictation (ARCHITECTURE §27): Atelier's own speech model on this backend (fetched the first time someone dictates)
  // or a provider set up here; the words go to the window that dictates. ATELIER_DICTATION_BUILTIN=off leaves providers.
  const builtinSpeech = platform.env.ATELIER_DICTATION_BUILTIN === 'off' ? null : new BuiltinSpeech({ dir: join(platform.dataDir, 'speech'), log: (message) => platform.logger.info(message) });
  const dictation = new DictationService<Connection>({
    builtin: builtinSpeech,
    builtinWhere: platform.surface === 'web' ? 'Atelier, on this server' : 'Atelier, on this computer',
    settings: () => {
      const e = settings.effective;
      return { enabled: e.dictation.enabled, source: e.dictation.source, text: e.providers, media: e.imageProviders };
    },
    credentials: async (provider) => (await (provider.kind === 'text' ? registry : imageRegistry).credentials(provider.id)) ?? { headers: {} },
    fetch: inspector.wrap(platform.fetch ?? plainHttpFetch(httpFetch, { idleMs: 60_000 })),
    log: (message) => platform.logger.info(message),
  });
  // Its download's progress, and its being ready, to every window (each sees the status as its person may).
  builtinSpeech?.on('state', () => {
    for (const c of connections) if (c.auth) c.rpc.emit('dictation.changed', dictation.status(isAdmin(c)));
  });
  /** Dictation's refusals as the window shows them; one that needs an admin points at the settings that fix it. */
  const dictationErrors = async <T>(run: () => Promise<T> | T): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      if (e instanceof DictationError) throw appError(e.code, e.message, e.code === 'unavailable' ? { fix: 'settings/general' } : undefined);
      throw appError('unavailable', e instanceof Error ? e.message : 'Dictation failed.');
    }
  };
  // Decision models (ARCHITECTURE §28): a text provider's (an Ollama with nimble, an OpenAI key) or a service's added for
  // them; Auto mode's quick check, the Decide tool, small choices and the Decide window ask the one chosen here.
  const decisions = new DecisionService({
    settings: () => {
      const e = settings.effective;
      return { enabled: e.decisions.enabled, source: e.decisions.source, services: e.decisions.services, text: e.providers };
    },
    credentials: async (owner) => {
      if (owner.kind === 'text') return (await registry.credentials(owner.id)) ?? { headers: {} };
      const key = settings.effective.decisions.services.find((s) => s.id === owner.id)?.apiKey;
      const apiKey = key ? (await interpolate(key, { secret: (id) => secrets.forSettings(id), env: (name) => platform.env[name] })).value : undefined;
      return { ...(apiKey ? { apiKey } : {}), headers: {} };
    },
    fetch: inspector.wrap(platform.fetch ?? plainHttpFetch(httpFetch, { idleMs: 60_000 })),
    queue: (id) => registry.queueOf(id),
    scheduler: registry.scheduler,
    stateFile: join(platform.dataDir, 'decisions.json'),
    // Windows hear of it only when what is offered changed, not on every look.
    onChange: () => sendDecisions(),
    log: (message) => platform.logger.info(message),
  });
  void decisions.load().then(() => decisions.changed());
  /** Tells every window what decisions use now (each as its person may see it). */
  const sendDecisions = () => {
    for (const c of connections) if (c.auth) void decisions.status(isAdmin(c)).then((status) => c.rpc.emit('decisions.changed', status), () => undefined);
  };
  let decisionsWere = JSON.stringify([settings.effective.decisions, settings.effective.providers.map((p) => [p.id, p.type, p.baseUrl, p.enabled])]);
  settings.on('change', () => {
    const now = JSON.stringify([settings.effective.decisions, settings.effective.providers.map((p) => [p.id, p.type, p.baseUrl, p.enabled])]);
    if (now === decisionsWere) return;
    decisionsWere = now;
    decisions.changed();
    sendDecisions();
  });
  const decisionErrors = async <T>(run: () => Promise<T> | T): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      if (e instanceof DecisionError) throw appError(e.code === 'forbidden' ? 'forbidden' : e.code === 'unavailable' ? 'unavailable' : 'decision_failed', e.message, e.code === 'unavailable' ? { fix: 'settings/decisions' } : undefined);
      throw appError('decision_failed', e instanceof Error ? e.message : 'The decision model failed.');
    }
  };
  /** A decision service as settings keep it, from the form's draft: a new key goes to the secret store. */
  const decisionServiceFrom = async (draft: DecisionServiceDraft): Promise<{ config: DecisionServiceConfig; key: string | undefined }> => {
    const all = settings.effective.decisions.services;
    const existing = draft.id ? all.find((s) => s.id === draft.id) : undefined;
    if (draft.id && !existing) throw appError('not_found', 'That decision service is gone.');
    const base = (draft.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'service').slice(0, 40);
    let id = existing?.id ?? base;
    for (let n = 2; !existing && all.some((s) => s.id === id); n++) id = `${base}-${n}`;
    const saved = existing?.apiKey ? (await interpolate(existing.apiKey, { secret: (sid) => secrets.forSettings(sid), env: (name) => platform.env[name] })).value : undefined;
    const config: DecisionServiceConfig = {
      id,
      name: draft.name,
      type: draft.type,
      baseUrl: draft.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, ''),
      ...(existing?.apiKey ? { apiKey: existing.apiKey } : {}),
      ...(draft.models?.length ? { models: draft.models } : {}),
      ...(draft.preset ? { preset: draft.preset } : {}),
      enabled: existing?.enabled ?? true,
    };
    return { config, key: draft.apiKey || saved || undefined };
  };
  imageRegistry.on('status', (s) => emitWhere(isAdmin, 'imageProviders.changed', s));
  registry.on('status', (s) => emitWhere(isAdmin, 'providers.changed', s));
  // A provider found or lost its models (an Ollama pulled a decision model): decisions look again, and tell the
  // windows if that changed anything.
  registry.on('status', () => decisions.changed());
  // Everyone gets the shared models with their own after them; a change to a person's own models goes to them only.
  // One broadcast at a time, so a later list never arrives before an earlier one.
  let broadcasting = Promise.resolve();
  const sendModels = (shared: () => Promise<ModelInfo[]>, pick: (c: Connection) => boolean) => {
    broadcasting = broadcasting
      .then(async () => {
        const list = await shared();
        const own = new Map<string, ModelInfo[]>();
        for (const c of connections) {
          if (!c.auth || !pick(c)) continue;
          const userId = c.auth.user.id;
          if (!own.has(userId)) own.set(userId, await registry.personalModels(userId));
          if (c.auth) c.rpc.emit('models.changed', modelsFor(c, [...list, ...own.get(userId)!]));
        }
      })
      .catch((e: unknown) => platform.logger.error('model update broadcast failed', e));
  };
  registry.on('models', (m: ModelInfo[]) => sendModels(async () => m, () => true));
  registry.on('personalModels', (userId) => sendModels(() => registry.listModels(), (c) => c.auth?.user.id === userId));
  const sendImageModels = (shared: () => Promise<ImageModelInfo[]>, pick: (c: Connection) => boolean) => {
    broadcasting = broadcasting
      .then(async () => {
        const list = await shared();
        const own = new Map<string, ImageModelInfo[]>();
        for (const c of connections) {
          if (!c.auth || !pick(c)) continue;
          const userId = c.auth.user.id;
          if (!own.has(userId)) own.set(userId, await imageRegistry.personalModels(userId));
          if (c.auth) c.rpc.emit('imageModels.changed', imageModelsFor(c, [...list, ...own.get(userId)!]));
        }
      })
      .catch((e: unknown) => platform.logger.error('image model update broadcast failed', e));
  };
  imageRegistry.on('models', (m) => sendImageModels(async () => m, () => true));
  imageRegistry.on('personalModels', (userId) => sendImageModels(() => imageRegistry.listModels(), (c) => c.auth?.user.id === userId));
  // Providers are looked at again by themselves while someone is signed in: one that went away leaves the pickers, one
  // that came back or got a new model shows it, without an admin pressing Test connection.
  const stopWatchingProviders = registry.watch(() => [...connections].some((c) => c.auth));
  const syncProviders = () => {
    void registry.syncWithSettings().catch((e: unknown) => platform.logger.error('provider refresh failed', e));
    void imageRegistry.syncWithSettings().catch((e: unknown) => platform.logger.error('image provider refresh failed', e));
  };
  settings.on('change', () => {
    for (const c of connections) if (c.auth) c.rpc.emit('settings.changed', settingsFor(c));
    syncProviders();
  });

  const mcp = new McpManager({
    servers: () => settings.effective.mcpServers,
    surface: platform.surface,
    secret: (id) => secrets.forSettings(id),
    secrets,
    env: platform.env,
    blobs,
    logger: platform.logger,
    elicit: (sessionId, request, signal) => chat.elicit(sessionId, request, signal),
    fetch: (url, init) => httpFetch(String(url), init ?? {}),
    // The admin's connectors run on the server: there, 127.0.0.1 is the server, not the computer in front of someone.
    ...(platform.surface === 'web' ? { unreachable: (host: string) => (isLoopbackHost(host) ? LOOPBACK_ON_SERVER : undefined) } : {}),
  });
  settings.on('change', () => mcp.sync());
  // Which plugins are on, and whether Claude Code's folders count, change the skills and commands everyone has.
  let extensionSettings = JSON.stringify([settings.effective.enabledPlugins, settings.effective.compat.claudeCode]);
  settings.on('change', () => {
    const now = JSON.stringify([settings.effective.enabledPlugins, settings.effective.compat.claudeCode]);
    if (now !== extensionSettings) for (const c of connections) if (c.auth) c.rpc.emit('extensions.changed', {});
    extensionSettings = now;
  });
  /** Regular users see which connectors exist and the tools they may use, never their errors, URLs or commands. */
  const mcpStatusFor = (c: Connection, list: McpServerStatus[]): McpServerStatus[] =>
    isAdmin(c)
      ? list
      : list.map((s) => ({ name: s.name, type: s.type, state: s.state, tools: s.tools.filter((t) => t.enabled).map((t) => ({ name: t.name, readOnly: t.readOnly, enabled: true })) }));
  /** The shared connectors as this window may see them, then its person's own. */
  const connectorsFor = (c: Connection, shared: McpServerStatus[]) => [...mcpStatusFor(c, shared), ...(c.auth ? personal.known(c.auth.user.id) : [])];
  mcp.on('changed', (list) => {
    for (const c of connections) if (c.auth) c.rpc.emit('mcp.changed', connectorsFor(c, list));
  });
  // Everyone's own connectors, on a server (the desktop's backend has its one person's in Settings › Connectors).
  const personal = new PersonalConnectors({
    connectors: async (userId) => (await prefs.get(userId)).connectors,
    saveConnectors: async (userId, list) => emitToUser(userId, 'prefs.changed', await prefs.set(userId, ['connectors'], list)),
    shared: () => settings.effective.mcpServers,
    secrets,
    links,
    deviceName,
    fetch: (url, init) => httpFetch(String(url), init ?? {}),
    blobs,
    elicit: (sessionId, request, signal) => chat.elicit(sessionId, request, signal),
    changed: (userId) => {
      for (const c of connections) if (c.auth?.user.id === userId) c.rpc.emit('mcp.changed', connectorsFor(c, mcp.current()));
    },
  });
  let sharedNames = Object.keys(settings.effective.mcpServers).join('\n');
  settings.on('change', () => {
    const names = Object.keys(settings.effective.mcpServers).join('\n');
    if (names !== sharedNames) personal.sharedChanged();
    sharedNames = names;
  });
  /** A person's own connectors are a server's; the desktop's own backend keeps its person's in its settings. */
  const connectorOp = async <T>(run: () => Promise<T>): Promise<T> => {
    if (platform.surface === 'desktop') throw appError('not_supported', 'On this computer, add connectors in Settings › Connectors.');
    try {
      return await run();
    } catch (e) {
      throw e instanceof PersonalConnectorError ? appError(e.code, e.message) : e;
    }
  };
  /**
   * Writes system settings. A connector that goes away, stops signing in with OAuth or moves to another URL takes its
   * sign-in with it. Only on a write: a settings file that fails to load drops its connectors for a while, not their sign-ins.
   */
  const writeSettings = async (write: () => Promise<void>) => {
    const before = settings.effective.mcpServers;
    await write();
    const after = settings.effective.mcpServers;
    for (const [name, config] of Object.entries(before)) {
      if (config.auth && (after[name]?.auth !== config.auth || after[name]?.url !== config.url)) await mcp.signOut(name);
    }
  };
  const signInError = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      throw appError('sign_in_failed', e instanceof Error ? e.message : String(e));
    }
  };

  const checkpointStore = new Checkpoints({ db, blobs, repo: sessions });
  /** Stops and deletes conversations, and tells the owner's windows. */
  const removeConversations = async (userId: string, ids: string[]) => {
    const rows = await Promise.all(ids.map((id) => sessions.getRow(id)));
    const folders = rows.map((row) => row?.workspaceId ?? null);
    // A Code session's own scratch folder is deleted with it.
    const codeFolders = new Set(rows.flatMap((row) => (row?.mode === 'code' && row.workspaceId ? [row.workspaceId] : [])));
    for (const id of ids) await chat.discard(id);
    await deleteConversations(db, ids);
    for (const id of ids) emitToUser(userId, 'sessions.removed', { id });
    if (ids.length) emitToUser(userId, 'projects.changed', {});
    await forgetScratchFolders(userId, folders, codeFolders);
  };
  /** A scratch folder goes with the last session that used it: from the folders, and from disk (a chat sandbox stays). */
  const forgetScratchFolders = async (userId: string, workspaceIds: (string | null)[], deleteFiles?: ReadonlySet<string>) => {
    if (await workspaceManager.forgetScratch(userId, workspaceIds, deleteFiles)) emitToUser(userId, 'workspaces.changed', await workspaceManager.list(userId));
  };
  /** Daily: old checkpoints, conversations past each person's retention period, then blobs nothing uses. */
  const dailyCleanup = async () => {
    await audit.prune(settings.effective.audit.retentionDays).catch((e: unknown) => platform.logger.error('pruning the activity log failed', e));
    await checkpointStore.prune(settings.effective.checkpoints.retentionDays);
    for (const { id } of await db.select({ id: users.id }).from(users).all()) {
      const days = (await prefs.get(id)).privacy.historyRetentionDays;
      if (days) await removeConversations(id, await conversationIds(db, id, days));
    }
    await collectUnusedBlobs(db, blobs);
  };
  const cleanupTimer = setInterval(() => void dailyCleanup().catch((e: unknown) => platform.logger.error('daily cleanup failed', e)), 24 * 3600_000);
  cleanupTimer.unref();
  // A server that restarts more often than daily still keeps to its retention period.
  void audit.prune(settings.effective.audit.retentionDays).catch((e: unknown) => platform.logger.error('pruning the activity log failed', e));

  /** Whether any window has the session open (subscribed to it). */
  const openAnywhere = (id: string, except?: Connection) => [...connections].some((c) => c !== except && c.subscriptions.has(id));
  /** Deletes a temporary chat with everything it made, as `sessions.delete` would. */
  const removeTemporary = async (row: { id: string; userId: string | null; projectId: string | null; workspaceId: string | null; mode?: string }) => {
    await chat.discard(row.id);
    await sessions.delete(row.id);
    if (row.userId) {
      emitToUser(row.userId, 'sessions.removed', { id: row.id });
      if (row.projectId) emitToUser(row.userId, 'projects.changed', {});
      await forgetScratchFolders(row.userId, [row.workspaceId], new Set(row.mode === 'code' && row.workspaceId ? [row.workspaceId] : []));
    }
  };
  /** Temporary chats nobody has open and idle since `before` (all closed ones when the backend just started). */
  const sweepTemporary = async (before: number) => {
    for (const row of await sessions.temporaryIdleSince(before)) if (!openAnywhere(row.id)) await removeTemporary(row);
  };
  const temporarySweep = () => void sweepTemporary(Date.now() - TEMPORARY_MAX_IDLE_MS).catch((e: unknown) => platform.logger.error('temporary chat sweep failed', e));
  const temporaryTimer = setInterval(temporarySweep, 3600_000);
  temporaryTimer.unref();
  /** A window that closed or dropped gets this long to come back (a reload, a reconnect) before its temporary chats go. */
  const TEMPORARY_GRACE_MS = 60_000;
  /**
   * Temporary chats a phone app had open when its connection went quiet, by person and install. iOS suspends an app that is only
   * in the background, which drops its connection without the person having left anything: those chats stay until the same install
   * announces another start of the app (`app.launch`: the system ended the old process, as a cold start of Grok's or ChatGPT's
   * app ends theirs), until the person leaves or deletes them, or until the idle sweep. Not kept across a restart of the backend.
   */
  const phoneHeld = new Map<string, { launch: string; ids: Set<string> }>();
  const graceTimers = new Set<ReturnType<typeof setTimeout>>();
  /** How soon after the start cut-off sessions carry on, and how recent their last message must be. */
  const RESUME_DELAY_MS = 5_000;
  const RESUME_WITHIN_MS = 60 * 60_000;
  const resumeInterrupted = async () => {
    for (const s of await sessions.interruptedSessions()) {
      const head = s.headMessageId ? await sessions.getMessage(s.headMessageId) : undefined;
      if (!head || Date.now() - head.createdAt > RESUME_WITHIN_MS) continue;
      // A model on one phone runs only there: that session waits for the person.
      const providerId = s.model ? parseModelRef(s.model)?.providerId : undefined;
      if (providerId && isPersonalProviderId(providerId)) {
        const row = await personalRepo.get(providerId);
        if (row && isDeviceOnlyPlatform(row.devicePlatform)) continue;
      }
      await chat.continue(s.id, null, true).catch((e: unknown) => platform.logger.info('a session could not carry on after the restart', { sessionId: s.id, error: e instanceof Error ? e.message : String(e) }));
    }
  };
  const afterGrace = (run: () => Promise<void>) => {
    const timer = setTimeout(() => {
      graceTimers.delete(timer);
      void run().catch((e: unknown) => platform.logger.error('temporary chat cleanup failed', e));
    }, TEMPORARY_GRACE_MS);
    timer.unref();
    graceTimers.add(timer);
  };

  /**
   * Where skills are installed: on desktop the shared `~/.agents/skills` (linked from `~/.claude/skills` with
   * Claude Code compatibility), the layout `npx skills -g` uses; a server keeps them in its config dir.
   */
  const skillTarget = (): InstallTarget =>
    platform.surface === 'desktop'
      ? {
          root: join(homedir(), '.agents', 'skills'),
          ...(settings.effective.compat.claudeCode ? { linkFrom: join(homedir(), '.claude', 'skills') } : {}),
          lockFile: join(platform.configDir, 'skills-lock.json'),
        }
      : { root: join(platform.configDir, 'skills'), lockFile: join(platform.configDir, 'skills-lock.json') };

  const pluginTarget: PluginTarget = { cache: join(platform.configDir, 'plugins', 'cache'), registry: join(platform.configDir, 'plugins', 'installed.json') };
  /**
   * Atelier's installs (`own`), then (with Claude Code compatibility) Claude Code's in the person's home folder (`home`):
   * this computer's on the desktop, their desktop's on a server, where their own switches win. Atelier's win a shared id.
   */
  const installedPlugins = async (userId: string | null, home: HomeSource | null): Promise<{ own: Plugin[]; home: Plugin[] }> => {
    const enabled = settings.effective.enabledPlugins;
    const own = await atelierPlugins(pluginTarget, enabled);
    const switched = home?.device && userId ? { ...enabled, ...(await prefs.get(userId)).plugins.enabled } : enabled;
    const claude = home && settings.effective.compat.claudeCode ? await home.plugins(switched) : [];
    return { own, home: claude.filter((c) => !own.some((o) => o.id === c.id)) };
  };
  /**
   * The person's own config for a folder: on the desktop, this computer's home folder; on a server, the one of the desktop
   * the folder is on or reached through (`deviceId` without a folder), while it lends it. Chats and codespaces get none there.
   */
  const homeFor = async (userId: string | null, workspace: Workspace | null, deviceId: string | null = null): Promise<HomeSource | null> => {
    if (platform.surface === 'desktop') {
      return hostHome(homedir(), { sameMachine: !workspace || onThisMachine(workspace), reader: hostReader(fs, [homedir()]), read: (path) => fs.read(path) });
    }
    const device = workspace ? workspace.deviceId : deviceId;
    return userId && device ? deviceHomes.get(userId, device, !!workspace && !workspace.host) : null;
  };
  const installErrors = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      throw e instanceof InstallError ? appError(e.code, e.message, e.data) : e;
    }
  };

  /**
   * Skills, commands and sub-agent definitions for a session (or the `/` menu before one exists): the
   * workspace's project folders first, then this machine's global ones. The desktop shares installs with
   * Claude Code and other agents (~/.agents/skills, ~/.claude/{skills,commands,agents}); a server keeps its own.
   */
  const globalRoots = (kind: 'skills' | 'commands' | 'agents', claudeCode: boolean) => [
    join(platform.configDir, kind),
    ...(platform.surface === 'desktop' && kind === 'skills' ? [join(homedir(), '.agents', 'skills')] : []),
    ...(platform.surface === 'desktop' && claudeCode ? [join(homedir(), '.claude', kind)] : []),
  ];
  const stopExtensionWatch = watchHost(
    [
      ...(['skills', 'commands', 'agents'] as const).flatMap((kind) => globalRoots(kind, true)),
      pluginTarget.registry,
      ...(platform.surface === 'desktop' ? [join(homedir(), '.claude', 'plugins', 'installed_plugins.json')] : []),
    ],
    () => {
      for (const c of connections) if (c.auth) c.rpc.emit('extensions.changed', {});
    },
  );
  /**
   * `deviceId`: without a folder, the desktop asking (Customize lists what is on it). Also says which home folder it
   * read, for what the lists show ("from MacBook").
   */
  const extensionsFor = async (userId: string | null, workspaceId: string | null, deviceId: string | null = null): Promise<ExtensionCatalog & { home: HomeSource | null }> => {
    const claudeCode = settings.effective.compat.claudeCode;
    const workspace = workspaceId && userId ? await workspaceManager.open(userId, workspaceId).catch(() => null) : null;
    const home = await homeFor(userId, workspace, deviceId);
    const plugins = await installedPlugins(userId, home);
    const sources = (kind: 'skills' | 'commands' | 'agents'): ExtensionSource[] => [
      // A folder's own skills, commands and agents are offered only once the person trusted it.
      ...(workspace && isTrusted(workspace) ? [{ fs: workspaceFs(workspace), location: 'workspace' as const, scope: 'project' as const, roots: projectRoots(workspace, kind, claudeCode) }] : []),
      { fs: hostFs, location: 'host', scope: 'global', roots: [join(platform.configDir, kind)] },
      ...(home ? [{ fs: home.fs, location: home.location, scope: 'global' as const, roots: home.roots(kind, claudeCode) }] : []),
      ...pluginSources(plugins.own, kind),
      ...(home ? pluginSources(plugins.home, kind, home.fs, home.location) : []),
    ];
    const [skills, commands, agents] = await Promise.all([discoverSkills(sources('skills')), discoverCommands(sources('commands')), discoverAgents(sources('agents'))]);
    return {
      skills,
      commands,
      agents,
      read: (item) => (item.location === 'workspace' && workspace ? workspaceFs(workspace) : item.location === 'home' && home ? home.fs : hostFs).read(item.path),
      // A skill from the person's home folder used in a folder on the same computer: let Read and Glob reach its scripts and references.
      reach: async (skill) => {
        if (workspace && home?.sameMachine && skill.location === home.location) await workspace.runner.call('sys.addRoot', { path: skill.dir });
      },
      projectDir: workspace?.root ?? '',
      home,
    };
  };

  /** `~/.claude/settings.json` belongs to whoever owns that computer: it applies to their folders on it only. */
  const noClaudeSettings: ProjectSettings = { rules: { allow: [], ask: [], deny: [] }, hooks: [] };
  const ownerClaudeSettings = (home: HomeSource | null) => (home?.sameMachine && settings.effective.compat.claudeCode ? home.claudeSettings() : Promise.resolve(noClaudeSettings));

  // Web search: one service for the tool and for Settings, so its rate limits, breakers and cache are shared. Stored secret
  // values are looked up (for a minute at a time) so that no query can carry one out.
  let secretValues: { at: number; values: string[] } | null = null;
  const searchBase = platform.env.ATELIER_SEARCH_BASE?.replace(/\/$/, '');
  /** Whether Atelier's own small choices may ask the decision model (the admin's switch, and one being there). */
  const decisionHelpers = () => settings.effective.decisions.helpers && !!decisions.ready;
  /** The map and place names of `Show`'s places card, shared by the tool and the windows that draw it. */
  const maps = new MapService(httpFetch);
  const linkCards = new LinkCards(httpFetch);
  const search = new SearchService({
    fetch: httpFetch,
    webFetch: platform.webFetch,
    topic: (query, signal) => (decisionHelpers() ? searchTopic(decisions, query, signal) : Promise.resolve(null)),
    config: () => resolveSearchConfig(settings.effective.capabilities.webSearch, (value) => interpolate(value, { secret: (id) => secrets.forSettings(id), env: (name) => platform.env[name] }).then((r) => r.value)),
    secretValues: async () => {
      if (secretValues && Date.now() - secretValues.at < 60_000) return secretValues.values;
      const found = await Promise.all((await secrets.list(() => [])).map((s) => secrets.get(s.id).catch(() => undefined)));
      secretValues = { at: Date.now(), values: found.filter((v): v is string => !!v && v.length >= 8) };
      return secretValues.values;
    },
    // The first results are read for their passages, like WebFetch would read them (same guard against private addresses).
    // Test-only: end-to-end tests serve result pages themselves instead of reaching the internet (and read nothing).
    ...(searchBase
      ? {
          endpoints: {
            duckduckgo: `${searchBase}/ddg/html/`,
            'duckduckgo-lite': `${searchBase}/ddg/lite/`,
            brave: `${searchBase}/brave/search`,
            bing: `${searchBase}/bing/search`,
            wikipedia: `${searchBase}/wikipedia/w/api.php`,
            'bing-news': `${searchBase}/bing/news`,
            'google-news': `${searchBase}/google/news`,
            'hacker-news': `${searchBase}/hn/search`,
            'stack-exchange': `${searchBase}/stackexchange/search`,
            github: `${searchBase}/github/search`,
          },
        }
      : { excerpt: createExcerptReader({ fetch: httpFetch, allowPrivateNetworks: () => settings.effective.capabilities.webFetchPrivateNetworks }) }),
  });

  // Per-person limits on text models (ARCHITECTURE §8): running totals per person, seeded from the usage events.
  const limits = new UsageLimits({
    db,
    settings: () => settings.effective,
    person: async (userId) => (await accounts.get(userId)).limits ?? null,
    admins: async () => (await accounts.list()).filter((u) => u.role === 'admin' && !u.disabled).map((u) => u.name || u.username),
  });

  /** A price the person set wins; else the provider's list price where Atelier knows it (providers/prices.ts). */
  const priceFor = (providerId: string, modelId: string) => {
    const type = settings.effective.providers.find((p) => p.id === providerId)?.type;
    return settings.effective.pricing[`${providerId}/${modelId}`] ?? (type ? listPrice(type, modelId) : null);
  };
  // A model is often used before its price is known here: the requests made until then get their cost once it is.
  const fillPrices = () => {
    try {
      priceUnpriced(db, priceFor, (event) => limits.priced(event.userId, event.ts, event.costUsd));
    } catch (e) {
      platform.logger.error('pricing earlier usage failed', e);
    }
  };
  fillPrices();
  let pricedWith = JSON.stringify([settings.effective.pricing, settings.effective.providers.map((p) => [p.id, p.type])]);
  settings.on('change', () => {
    const now = JSON.stringify([settings.effective.pricing, settings.effective.providers.map((p) => [p.id, p.type])]);
    if (now === pricedWith) return;
    pricedWith = now;
    fillPrices();
  });

  /** One model request's tokens and cost, for Settings › Usage. */
  const recordUsage = ({ model, sessionId, mode, usage, userId, participant }: { model: ModelInfo; sessionId: string | null; mode: string; usage: Usage; userId: string | null; participant?: string | null }) => {
    const price = priceFor(model.providerId, model.modelId);
    const cost = price ? costOf(price, usage) : null;
    // Before the row is inserted: a person the limits see for the first time is seeded from the table without it.
    limits.record(userId, { tokens: usage.input + usage.output + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0), costUsd: cost });
    void db.insert(usageEvents).values({
      id: newId(),
      ts: Date.now(),
      userId,
      providerId: model.providerId,
      modelId: model.modelId,
      sessionId,
      mode,
      input: usage.input,
      output: usage.output,
      cacheRead: usage.cacheRead ?? 0,
      cacheWrite: usage.cacheWrite ?? 0,
      reasoning: usage.reasoning ?? 0,
      durationMs: usage.durationMs ?? null,
      tokensPerSecond: usage.tokensPerSecond ?? null,
      costUsd: cost,
      participant: participant ?? null,
    }).catch((e: unknown) => platform.logger.error('recording usage failed', e));
  };

  const memory = new MemoryService({
    db,
    sessions,
    worthRemembering: (transcript) => (decisionHelpers() ? worthRemembering(decisions, transcript) : Promise.resolve(null)),
    prefs: (userId) => prefs.get(userId),
    name: async (userId) => (await prefs.get(userId)).callMe.trim() || (await accounts.get(userId)).name,
    models: registry,
    settings: () => settings.effective,
    promptOverrides: () => promptOverrides,
    changed: (userId) => emitToUser(userId, 'memory.changed', {}),
    recordUsage: ({ model, sessionId, userId, usage }) => recordUsage({ model, sessionId, userId, usage, mode: 'chat' }),
    limit: (userId) => limits.check(userId),
    onError: (message, e) => platform.logger.error(message, e),
  });

  // What the Usage tool reports: a ChatGPT plan's windows, or what a priced model has cost.
  const providerType = (ref: string) => {
    const id = parseModelRef(ref)?.providerId;
    return settings.effective.providers.find((p) => p.id === id)?.type;
  };
  const usageSource = {
    offered: (ref: string) => {
      const type = providerType(ref);
      return type === 'chatgpt' || type === 'mistral-vibe' || type === 'anthropic' || type === 'openai' || type === 'openai-compatible' || type === 'mistral' || !!settings.effective.pricing[ref];
    },
    report: async (sessionId: string, ref: string) => {
      const type = providerType(ref);
      if (!type) return null;
      if (type === 'chatgpt') {
        const status = await chatgpt.status();
        const pro = status.plan?.toLowerCase().startsWith('pro') ?? false;
        // As the app shows them: a window the plan doesn't have is left out, and Pro has only the weekly one.
        const windows = [status.limits?.primary, status.limits?.secondary]
          .filter((w): w is NonNullable<typeof w> => !!w && (w.windowMinutes === null || w.windowMinutes > 0) && (!pro || w.windowMinutes === 10_080))
          .map((w) => ({ minutes: w.windowMinutes, usedPercent: w.usedPercent, resetsAt: w.resetsAt }));
        return { provider: PROVIDER_LABELS.chatgpt, ...(status.plan ? { plan: chatGptPlanLabel(status.plan) } : {}), windows };
      }
      if (type === 'mistral-vibe') {
        const id = parseModelRef(ref)!.providerId;
        const usage = await registry.planUsage(id);
        return {
          provider: PROVIDER_LABELS['mistral-vibe'],
          ...(usage?.plan ? { plan: usage.plan } : {}),
          ...(usage ? { windows: [{ minutes: null, name: 'Monthly allowance', usedPercent: usage.usedPercent, resetsAt: usage.resetsAt }] } : {}),
          ...(usage?.overage ? { notes: ['Pay-as-you-go is on: past the allowance, requests are charged instead of stopped.'] } : {}),
          ...(!usage ? { notes: ['Mistral doesn’t report this plan’s allowance to this key.'] } : {}),
        };
      }
      const row = await sessions.getRow(sessionId);
      const offset = new Date().getTimezoneOffset();
      const rows = (days: number) => usageSummary(db, { userId: row?.userId ?? null, days, timezoneOffset: offset });
      const spent = (list: ReturnType<typeof rows>) => list.reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
      const week = rows(7);
      return {
        provider: PROVIDER_LABELS[type],
        cost: { session: sessionUsage(db, sessionId).costUsd ?? null, today: spent(rows(1)), week: spent(week), unpriced: week.some((r) => r.unpriced > 0) },
      };
    },
  };

  const imageFacts = (row: Pick<SessionRow, 'userId' | 'mode' | 'temporary' | 'overrides'>): ImageSessionFacts => ({
    userId: row.userId,
    mode: row.mode,
    temporary: row.temporary !== null,
    ...(typeof row.overrides.imageModel === 'string' ? { imageModel: row.overrides.imageModel } : {}),
  });
  const images = new ImageService({
    registry: imageRegistry,
    blobs,
    files,
    db,
    settings: () => settings.effective,
    session: async (id) => {
      const row = await sessions.getRow(id);
      if (!row) throw new Error(`Session ${id} not found`);
      return imageFacts(row);
    },
    preferred: async (userId) => (userId ? (await prefs.get(userId)).models.image : undefined),
    isAdmin: async (userId) => !userId || (await accounts.get(userId)).role === 'admin',
    history: (id) => sessions.history(id),
    turnStart: async (id) => (db.$client.prepare(`SELECT COALESCE(MAX(created_at), 0) AS at FROM messages WHERE session_id = ? AND role = 'user'`).get(id) as { at: number }).at,
    // Tests point a hosted service's result URLs at a fake server on this machine.
    // From a person's own server the URL goes to their computer, whose lending decides; this server never fetches it.
    download: (url, signal, through) => downloadImage(through ? { fetch: through, allowPrivate: true } : { fetch: httpFetch, allowPrivate: !!platform.env.ATELIER_IMAGE_DOWNLOAD_PRIVATE }, url, signal),
    recordUsage: ({ providerId, modelId, sessionId, userId, mode, images: count, costUsd, costEstimated, durationMs }) => {
      void db.insert(usageEvents).values({ id: newId(), ts: Date.now(), userId, providerId, modelId, sessionId, mode, input: 0, output: 0, durationMs, costUsd, costEstimated, images: count }).catch((e: unknown) => platform.logger.error('recording image usage failed', e));
    },
    log: (message, error) => platform.logger.error(message, error),
  });
  const videos = new VideoService({
    registry: imageRegistry,
    blobs,
    files,
    db,
    settings: () => settings.effective,
    session: async (id) => {
      const row = await sessions.getRow(id);
      if (!row) throw new Error(`Session ${id} not found`);
      return imageFacts(row);
    },
    preferred: async (userId) => (userId ? (await prefs.get(userId)).models.video : undefined),
    isAdmin: async (userId) => !userId || (await accounts.get(userId)).role === 'admin',
    history: (id) => sessions.history(id),
    turnStart: async (id) => (db.$client.prepare(`SELECT COALESCE(MAX(created_at), 0) AS at FROM messages WHERE session_id = ? AND role = 'user'`).get(id) as { at: number }).at,
    // As for images: a person's own server's URL goes to their computer, and tests point hosted URLs at a local fake.
    download: (url, signal, through) => downloadVideo(through ? { fetch: through, allowPrivate: true } : { fetch: httpFetch, allowPrivate: !!platform.env.ATELIER_IMAGE_DOWNLOAD_PRIVATE }, url, signal),
    recordUsage: ({ providerId, modelId, sessionId, userId, mode, videos: count, videoSeconds, costUsd, costEstimated, durationMs }) => {
      void db.insert(usageEvents).values({ id: newId(), ts: Date.now(), userId, providerId, modelId, sessionId, mode, input: 0, output: 0, durationMs, costUsd, costEstimated, videos: count, videoSeconds }).catch((e: unknown) => platform.logger.error('recording video usage failed', e));
    },
    log: (message, error) => platform.logger.error(message, error),
  });
  const sounds = new AudioService({
    registry: imageRegistry,
    blobs,
    files,
    db,
    settings: () => settings.effective,
    session: async (id) => {
      const row = await sessions.getRow(id);
      if (!row) throw new Error(`Session ${id} not found`);
      return imageFacts(row);
    },
    preferred: async (userId, kind) => (userId ? (await prefs.get(userId)).models[kind] : undefined),
    isAdmin: async (userId) => !userId || (await accounts.get(userId)).role === 'admin',
    turnStart: async (id) => (db.$client.prepare(`SELECT COALESCE(MAX(created_at), 0) AS at FROM messages WHERE session_id = ? AND role = 'user'`).get(id) as { at: number }).at,
    // As for images and video: a person's own server's URL goes to their computer, and tests point hosted URLs at a local fake.
    download: (url, signal, through) => downloadAudio(through ? { fetch: through, allowPrivate: true } : { fetch: httpFetch, allowPrivate: !!platform.env.ATELIER_IMAGE_DOWNLOAD_PRIVATE }, url, signal),
    recordUsage: ({ providerId, modelId, sessionId, userId, mode, seconds, chars, costUsd, costEstimated, durationMs }) => {
      void db.insert(usageEvents).values({ id: newId(), ts: Date.now(), userId, providerId, modelId, sessionId, mode, input: 0, output: 0, durationMs, costUsd, costEstimated, audios: 1, audioSeconds: seconds, audioChars: chars }).catch((e: unknown) => platform.logger.error('recording sound usage failed', e));
    },
  });

  const timeZones = await accounts.timeZones();
  // A desktop's own backend is on the person's computer: its windows are there to notify them.
  const push =
    platform.surface === 'web'
      ? new PushService({ db, secrets, fetch: (url, init) => httpFetch(url, init), warn: (message, data) => platform.logger.info(message, data) })
      : null;
  const notify = async (userId: string, notice: DeviceNotice, about: PhoneAbout, reminder?: string) => {
    emitToUser(userId, 'notice', notice);
    await Promise.all([push?.send(userId, notice), phonePush.send(userId, { ...notice, ...(reminder ? { reminder } : {}) }, about)]);
  };
  const followed = new PersonalRepo(db);
  const phonePush = new PhonePush({
    db,
    relayUrl: () => (platform.env.ATELIER_PUSH_RELAY === undefined ? PUSH_RELAY : platform.env.ATELIER_PUSH_RELAY || null),
    fetch: (url, init) => httpFetch(url, init),
    badge: async (userId) => needingYou(await sessions.list({ userId, limit: 200 })),
    warn: (message, data) => platform.logger.info(message, data),
  });
  const liveProgress = new LiveProgress({ send: (phone, state, words, end) => phonePush.progress(phone, state, words, end) });
  const attention = new Attention({
    now: async (userId, id) => {
      const summary = await sessions.get(id);
      return summary ? coopView(summary, userId) : null;
    },
    tell: async (userId, session, dot) => {
      const wants = (await prefs.get(userId)).notifications;
      if (dot === 'waiting' ? !wants.permissionNeeded : !wants.taskFinished) return;
      const pending = dot === 'waiting' ? (await sessions.getRow(session.id))?.pending : null;
      // A reply that ends on a question waits, too, with nothing pending.
      const about = dot === 'finished' ? 'finished' : pending?.kind === 'permission' ? 'permission' : 'question';
      const subtitle = about === 'permission' ? 'Waiting for your OK' : about === 'question' ? 'Has a question for you' : undefined;
      const notice = { title: session.title || 'New chat', body: pending ? pendingLine(pending) : short(await chat.lastReply(session.id)) || 'It’s done.', sessionId: session.id, mode: session.mode };
      await Promise.all([push?.send(userId, { id: newId(), ...notice }), phonePush.send(userId, { ...notice, ...(subtitle ? { subtitle } : {}), ...(pending && answerableAway(pending) ? { permission: pending.id } : {}) }, about)]);
    },
    takeBack: (userId, id) => phonePush.clear(userId, id),
    quiet: (id) => scheduled.runsIn(id),
    warn: (message, error) => platform.logger.error(message, error),
  });
  const reminders = new ChatReminders({
    db,
    back: async (userId, sessionId, title) => {
      const summary = await sessions.get(sessionId);
      if (!summary) return;
      emitToUser(userId, 'sessions.changed', summary);
      await notify(userId, { id: newId(), title: title || 'New chat', body: 'You asked to be reminded about this chat.', sessionId, mode: summary.mode }, 'reminder');
    },
    warn: (message, error) => platform.logger.error(message, error),
  });
  const practice = new PracticeService({ db, notify, changed: (userId) => emitToUser(userId, 'practice.changed', {}), warn: (message, error) => platform.logger.error(message, error) });
  const scheduled = new ScheduledService({
    db,
    run: async (item, userId, began) => {
      const chosen = item.sessionId ? await sessions.getRow(item.sessionId) : undefined;
      const session = chosen?.userId === userId ? chosen : await sessions.create({ mode: 'chat', userId, projectId: null, model: item.model, effort: null, workspaceId: null, permissionMode: null, groupId: null, title: item.title, overrides: { thinking: (await prefs.get(userId)).thinking, remoteControl: true } });
      if (session !== chosen) emitToUser(userId, 'sessions.changed', (await sessions.get(session.id))!);
      await began(session.id);
      emitToUser(userId, 'scheduled.changed', {});
      // The person is talking in that chat: it goes after them.
      for (let waited = 0; ; waited += 5_000) {
        const result = await chat.runScheduled(session.id, item);
        if (result !== 'busy') return { sessionId: session.id, ...result };
        if (waited >= 30 * 60_000) return { sessionId: session.id, outcome: 'failed', text: '', error: 'Its chat was in use.' };
        await new Promise((r) => setTimeout(r, 5_000).unref?.());
      }
    },
    remind: (item, sessionId) => chat.remind(sessionId, item),
    notify,
    changed: (userId) => emitToUser(userId, 'scheduled.changed', {}),
    warn: (message, error) => platform.logger.error(message, error),
    // Test-only: end-to-end tests don't wait for the half minute between two looks at the clock.
    ...(Number(platform.env.ATELIER_SCHEDULE_LOOK_MS) > 0 ? { lookEveryMs: Number(platform.env.ATELIER_SCHEDULE_LOOK_MS) } : {}),
  });
  const widgets = new WidgetService({
    db,
    artifacts,
    fetch: httpFetch,
    mayRead: () => settings.effective.capabilities.webFetch,
    ask: (userId, sessionId, prompt, system, signal) => chat.answerWidget(userId, sessionId, prompt, system, signal),
    changed: (userId) => emitToUser(userId, 'widgets.changed', {}),
    here: platform.surface === 'desktop' && process.platform === 'darwin',
  });
  const chat: ChatService = new ChatService({
    widgets,
    scheduled,
    timeZoneOf: (userId) => (userId ? (timeZones.get(userId) ?? null) : null),
    decisions: { service: decisions, uses: () => settings.effective.decisions },
    coop: {
      isShared: (id) => coop.isShared(id),
      rootOf: (id) => coop.rootOf(id),
      participant: (sessionId, participantId) => coop.participant(sessionId, participantId),
      sharedCapReached: (sessionId, participantId) => coop.sharedCapReached(sessionId, participantId),
      list: (id) => coop.list(id),
      settings: (id) => coop.settings(id),
      lentTools: async (sessionId, participant) => {
        const keyId = participant.kind === 'peer' ? participant.id.slice('peer:'.length) : null;
        const peer = keyId ? coopHost?.peerOf(keyId) : null;
        return peer && keyId ? lentTools(peer, keyId, async (bytes, mime) => (await blobs.put(bytes, mime)).sha256) : [];
      },
    },
    limits: { admit: (userId) => limits.admit(userId), check: (userId) => limits.check(userId), warnings: (userId) => limits.warnings(userId) },
    images: {
      generate: (input, ctx) => images.generate(input, ctx),
      available: (session) => images.available(imageFacts(session)),
      modelList: (session) => images.modelList(imageFacts(session)),
      areaNote: (sessionId, area) => images.areaNote(sessionId, area),
    },
    videos: {
      generate: (input, ctx) => videos.generate(input, ctx),
      available: (session) => videos.available(imageFacts(session)),
      modelList: (session) => videos.modelList(imageFacts(session)),
    },
    audio: {
      generate: (input, ctx) => sounds.generate(input, ctx),
      available: (session) => sounds.available(imageFacts(session)),
      modelList: (session) => sounds.modelList(imageFacts(session)),
    },
    usage: usageSource,
    search,
    maps,
    memory,
    // Test-only: end-to-end tests run loops faster than the minute everyone else gets.
    ...(Number(platform.env.ATELIER_LOOP_MIN_INTERVAL_MS) > 0 ? { loopMinIntervalMs: Number(platform.env.ATELIER_LOOP_MIN_INTERVAL_MS) } : {}),
    checkpoints: checkpointStore,
    repo: sessions,
    artifacts,
    files,
    projects,
    blobs,
    settings: () => settings.effective,
    // Co-op guests' own models run on their computers (coop/peer-model.ts).
    models: withPeerModels(registry, (keyId) => coopHost?.peerOf(keyId) ?? null, (keyId) => coopHost?.peerName(keyId) ?? null),
    promptOverrides: () => promptOverrides,
    panes: { offered: (sessionId) => panesSeen.has(sessionId), ask: askPanes, run: runInPane },
    finishCheck: platform.env.ATELIER_FINISH_CHECK !== 'off',
    // Whether a connection may follow a conversation was settled when it subscribed, and `syncRemoteAccess` ends the
    // subscriptions of those who lose it. A check here would cost a database read for every streamed token.
    sessionEvent: (sessionId, seq, event) => {
      for (const c of connections) if (c.subscriptions.has(sessionId)) c.rpc.emit('session.event', { sessionId, seq, event });
      coopHost?.forward(sessionId, seq, event);
      liveProgress.event(sessionId, event);
    },
    sessionChanged: (summary) => {
      if (summary.status === 'waiting') scheduled.waiting(summary.id);
      void sessions
        .getRow(summary.id)
        // Sub-agent sessions stay out of Recents; their transcript cards follow them through session events. A side chat's
        // change reaches its main session's windows as a change to its side chats.
        .then(async (row) => {
          if (!row) return;
          if (!row.parentSessionId) {
            const seenBy = row.userId ? await coopView(summary, row.userId) : summary;
            emitToUser(row.userId, 'sessions.changed', seenBy);
            if (row.userId) attention.changed(row.userId, seenBy);
            // Co-op: the others' sidebars follow too.
            for (const p of await coop.participants.list(row.id)) if (p.userId) emitToUser(p.userId, 'sessions.changed', await coopView(summary, p.userId));
          } else if (isSideChat(row)) emitToUser(row.userId, 'sideChats.changed', { sessionId: row.parentSessionId });
        })
        .catch((e: unknown) => platform.logger.error('session update broadcast failed', e));
    },
    person: async (userId) => {
      if (!userId) return { prefs: await prefs.get(''), name: '', safeguards: 'inherit' };
      const user = await accounts.get(userId);
      return { prefs: await prefs.get(userId), name: user.name, safeguards: user.safeguards };
    },
    permissionContext: async (session) => {
      // Chat sessions have no workspace: only connector tools are gated there. A merged chat with a folder (or its sandbox)
      // goes by the permission mode, as Cowork does.
      if ((session.mode === 'chat' && !mergedChat(session)) || !session.workspaceId || !session.userId) {
        const { allow, ask, deny } = settings.effective.permissions;
        const mine = session.userId ? (await prefs.get(session.userId)).permissions.allow : [];
        return connectorContext({ allow: [...allow, ...mine], ask, deny }, homedir());
      }
      const workspace = await workspaceManager.open(session.userId, session.workspaceId);
      const system = settings.effective.permissions;
      const project = await projectRules(workspace, settings.effective.compat.claudeCode);
      const claude = (await ownerClaudeSettings(await homeFor(session.userId, workspace))).rules;
      const person = (await prefs.get(session.userId)).permissions;
      return {
        mode: workingMode((session.permissionMode as PermissionMode | null) ?? system.defaultMode, mergedChat(session)),
        rules: {
          allow: [...claude.allow, ...system.allow, ...project.allow, ...person.allow],
          ask: [...claude.ask, ...system.ask, ...project.ask],
          deny: [...claude.deny, ...system.deny, ...project.deny],
        },
        cwd: workspace.root,
        home: workspace.home,
        projectRoot: workspace.root,
        roots: [workspace.root, ...system.additionalDirectories],
        // The folder's own computer decides how its paths read: a Windows PC's folder on a Linux server is `C:\\…`, which
        // posix rules take for a relative name inside the workspace, so a call outside it was never noticed (or asked about).
        flavor: flavorOfSep(workspace.pathSep),
        isReadOnly: () => false,
      };
    },
    workspace: async (session) => (session.workspaceId && session.userId ? workspaceManager.open(session.userId, session.workspaceId) : null),
    attachmentFolder: async (session) => {
      if (!session.workspaceId || !session.userId || (session.mode === 'chat' && !mergedChat(session))) return null;
      const workspace = await workspaceManager.open(session.userId, session.workspaceId);
      const summary = (await workspaceManager.list(session.userId)).find((w) => w.id === session.workspaceId);
      return { workspace, scratch: summary?.scratch ?? false };
    },
    warn: (message, error) => platform.logger.error(message, error),
    chatSandboxAvailable: (session) => !!session.userId && workspaceManager.chatSandboxes,
    chatSandbox: (session) => {
      // Parallel calls of a turn share one new sandbox.
      let made = sandboxesMaking.get(session.id);
      if (!made) {
        made = (async () => {
          const userId = session.userId!;
          const fresh = await sessions.getRow(session.id);
          if (fresh?.workspaceId) return workspaceManager.open(userId, fresh.workspaceId);
          const folder = await workspaceManager.addChatSandbox(userId);
          const updated = await sessions.update(session.id, { workspaceId: folder.id });
          // Their windows learn of the new folder before the chat names it.
          emitToUser(userId, 'workspaces.changed', await workspaceManager.list(userId));
          if (!updated.temporary) emitToUser(userId, 'sessions.changed', updated);
          return workspaceManager.open(userId, folder.id);
        })();
        sandboxesMaking.set(session.id, made);
        void made.finally(() => sandboxesMaking.delete(session.id)).catch(() => undefined);
      }
      return made;
    },
    // A path outside the folder that a call on it was allowed to reach: the runner takes the nearest folder that exists
    // (the path itself when it is one, else its parent, and up) as a root, never the filesystem root or a home folder.
    reach: async (session, path) => {
      if (!session.workspaceId || !session.userId) return;
      const workspace = await workspaceManager.open(session.userId, session.workspaceId);
      // Paths read the way the folder's own computer writes them: a Windows PC's from a Linux server, or an SSH host's POSIX
      // paths from Windows.
      const win = flavorOfSep(workspace.pathSep) === 'win32' || /^[a-zA-Z]:[\\/]/.test(path);
      const ops = pathOps(win ? 'win32' : 'posix');
      const parentOf = (p: string) => (win ? win32.dirname(p) : p.startsWith('/') ? posix.dirname(p) : dirname(p));
      const never = new Set(['/', parentOf(workspace.home), workspace.home].map((p) => ops.key(p)));
      let dir = path;
      for (let i = 0; i < 8; i++) {
        if (never.has(ops.key(dir))) return;
        try {
          await workspace.runner.call('sys.addRoot', { path: dir });
          return;
        } catch {
          const parent = parentOf(dir);
          if (parent === dir) return;
          dir = parent;
        }
      }
    },
    moveTarget: async (session, workspaceId) => {
      if (!session.workspaceId || !session.userId) throw new WorkspaceError('This session has no folder to move from.');
      return workspaceManager.moveTarget(session.userId, session.workspaceId, workspaceId);
    },
    moveFiles: async (session, workspaceId, only) => {
      if (!session.workspaceId || !session.userId) throw new WorkspaceError('This session has no folder to move from.');
      return workspaceManager.moveFiles(session.userId, session.workspaceId, workspaceId, only);
    },
    moveWorkspace: async (session, path) => {
      if (!session.workspaceId || !session.userId) throw new WorkspaceError('This session has no folder to move from.');
      const target = await workspaceManager.openFrom(session.userId, session.workspaceId, path);
      // The folder may be new to the person's list (opening it trusts it): their windows learn of it before the session moves.
      emitToUser(session.userId, 'workspaces.changed', await workspaceManager.list(session.userId));
      return target;
    },
    hooks: async (session) => {
      if ((session.mode === 'chat' && !mergedChat(session)) || !session.workspaceId || !session.userId) return null;
      const workspace = await workspaceManager.open(session.userId, session.workspaceId);
      const home = await homeFor(session.userId, workspace);
      const plugins = await installedPlugins(session.userId, home);
      const configs = [
        ...(await ownerClaudeSettings(home)).hooks,
        // Plugins run where they are installed: this backend's for its own folders, a person's for their folders on that computer.
        ...(onThisMachine(workspace) ? await pluginHooks(plugins.own) : []),
        ...(home?.sameMachine ? await pluginHooks(plugins.home, home.fs) : []),
        // The admin's hooks run only on this backend's own machine, never on a person's device.
        ...(onThisMachine(workspace) ? [settings.effective.hooks] : []),
        ...(await projectHooks(workspace, settings.effective.compat.claudeCode)),
      ].filter((c) => Object.keys(c).length);
      return configs.length ? { workspace, configs } : null;
    },
    extensions: (session) => extensionsFor(session.userId, session.mode === 'chat' && !mergedChat(session) ? null : session.workspaceId),
    // A sub-agent uses the connectors its parent session has on.
    mcpTools: async (session, connectorUser, opts) => {
      // A guest from another computer is no member of this server: its shared connectors (the admin's) stay its accounts'.
      // On a desktop the connectors are its person's, the host's, and their turns ask the host as before.
      if (opts?.peer && platform.surface === 'web') return [];
      const off = connectorsOff((session.parentSessionId && (await sessions.getRow(session.parentSessionId))) || session);
      // The shared connectors, then the person's own (on a server), switched off for the session the same way. In co-op the
      // own ones are the turn's person's (chat-service.ts `toolsFor`).
      const ownerOfOwn = connectorUser === undefined ? session.userId : connectorUser;
      const [shared, own] = await Promise.all([mcp.tools(off), ownerOfOwn && platform.surface === 'web' ? personal.tools(ownerOfOwn, off) : []]);
      return [...shared, ...own];
    },
    ...(platform.computer
      ? {
          computer: {
            available: () => platform.computer!.available(),
            call: (session, method, params) => platform.computer!.call(session.id, method, params),
            // The cards name this computer, so another of the person's apps signed in to it (the phone) can answer them.
            where: async () => ({ deviceId: THIS_COMPUTER, name: platform.computer!.name?.() ?? 'this computer' }),
          },
        }
      : platform.surface === 'web'
        ? {
            // On a server: the person's own computer, lent over the device link by its desktop app, where computer use is
            // turned on and every app is allowed on that computer's cards.
            computer: {
              available: async (session) => {
                const { device } = await computerDevice(session);
                if (!device || !session.userId) return false;
                return (await links.request(session.userId, device, { op: 'computer', sessionId: '', method: 'available', params: {} }, 5_000).catch(() => false)) === true;
              },
              call: async (session, method, params) => {
                const { device, folderDevice } = await computerDevice(session);
                if (!device || !session.userId) {
                  if (folderDevice && session.userId)
                    throw new Error(`This session runs on ${await deviceName(session.userId, folderDevice)}, where its folder is, and computer use isn't on there: open the Atelier desktop app on it with computer use turned on.`);
                  throw new Error('No computer of yours is connected: open the Atelier desktop app with computer use turned on.');
                }
                return (await links.request(session.userId, device, { op: 'computer', sessionId: session.id, method, params }, COMPUTER_CALL_MS).catch((e: unknown) => {
                  throw e instanceof Error ? new Error(e.message, { cause: e }) : new Error(String(e));
                })) as never;
              },
              where: async (session) => {
                const { device } = await computerDevice(session);
                return device && session.userId ? { deviceId: device, name: await deviceName(session.userId, device) } : null;
              },
            },
          }
        : {}),
    ...(platform.browser
      ? { browser: { call: (_sessionId, method, params) => platform.browser!.call(method, params) } }
      : platform.surface === 'web'
        ? {
            // On a server: Atelier for Chrome on the person's own computer, lent over the device link by its desktop app, in
            // tabs of its own (the same computer as computer use: where the session's folder is, else where they last wrote).
            browser: {
              call: async (sessionId, method, params) => {
                const row = await sessions.getRow(sessionId);
                const userId = row?.userId;
                const device = userId ? browserDeviceFor(browserChoice(sessionId, userId)) : null;
                if (!device || !userId)
                  throw new Error('No browser of yours is connected: sign in to this server in Atelier for Chrome or Atelier for Firefox, or open the Atelier desktop app on a computer that has it.');
                const result = (await links.request(userId, device, { op: 'browser', method, params }, BROWSER_CALL_MS)) as never;
                if (method !== 'status') {
                  lastBrowser.set(sessionId, device);
                  lastBrowserOf.set(userId, device);
                }
                return result;
              },
              browsers: {
                list: async (sessionId) => {
                  const row = await sessions.getRow(sessionId);
                  if (!row?.userId) return [];
                  const choice = browserChoice(sessionId, row.userId);
                  const current = browserDeviceFor(choice);
                  return Promise.all(
                    usableBrowsers(choice).map(async (c) => ({
                      name: await browserName(row.userId!, c),
                      via: c.direct ? 'signed in directly' : 'through the desktop app',
                      current: c.deviceId === current,
                      own: onDevice(c, choice.ownDevice),
                    })),
                  );
                },
                choose: async (sessionId, wanted) => {
                  const row = await sessions.getRow(sessionId);
                  if (!row?.userId) throw new Error('This chat has no account, so no browser.');
                  const choice = browserChoice(sessionId, row.userId);
                  const named = await Promise.all(usableBrowsers(choice).map(async (c) => ({ c, name: await browserName(row.userId!, c) })));
                  const key = wanted.trim().toLowerCase();
                  const found = named.find((n) => n.name.toLowerCase() === key) ?? named.find((n) => n.name.toLowerCase().includes(key));
                  if (!found) throw new Error(named.length ? `No browser called ${JSON.stringify(wanted)} is online. Online: ${named.map((n) => JSON.stringify(n.name)).join(', ')}.` : 'None of the person’s browsers is connected.');
                  const before = browserDeviceFor(choice);
                  namedBrowser.set(sessionId, found.c.deviceId);
                  lastBrowser.set(sessionId, found.c.deviceId);
                  return { name: found.name, changed: before !== found.c.deviceId };
                },
              },
            },
          }
        : {}),
    // AddConnector, once the person agreed: one of their own connectors on a server, Settings › Connectors on a desktop.
    addConnector: async (session, c) => {
      const toolNames = (status: McpServerStatus) => status.tools.filter((t) => t.enabled).map((t) => mcpToolName(c.name, t.name));
      if (platform.surface === 'web') {
        const userId = session.userId;
        if (!userId) throw new Error('This conversation has no account to add it to.');
        const input = { id: c.id, name: c.name, type: c.type, url: c.url, args: [], env: {}, headers: {}, enabled: true, disabledTools: [] };
        await personal.save(userId, input, true).catch((e: unknown) => {
          throw e instanceof PersonalConnectorError ? new Error(e.message) : e;
        });
        // A desktop that agreed allows its address over its own link, which may arrive a moment after the answer.
        if (!(await assertPublicHost(new URL(c.url).hostname, false).then(() => true, () => false))) await lentSoon(userId, c.id);
        const status = await personal.test(userId, c.id);
        return { where: 'their own connectors (Customize › Connectors › Your connectors)', state: status.state, ...(status.error ? { error: status.error } : {}), tools: toolNames(status) };
      }
      if (Object.hasOwn(settings.effective.mcpServers, c.name)) throw new Error(`A connector called ${c.name} exists already: choose another name.`);
      await writeSettings(() => settings.set('global', ['mcpServers', c.name], { type: c.type, url: c.url }));
      mcp.sync();
      const status = await mcp.test(c.name);
      if (!status) throw new Error('It was added, but the connectors did not reload.');
      return { where: 'Settings › Connectors', state: status.state, ...(status.error ? { error: status.error } : {}), tools: toolNames(status) };
    },
    hookError: (sessionId, message) => platform.logger.error(`hook failed in session ${sessionId}: ${message}`),
    logError: (message) => platform.logger.error(message),
    codeContext: async (session) => {
      if (!session.workspaceId || !session.userId) return null;
      const workspace = await workspaceManager.open(session.userId, session.workspaceId);
      const claudeCode = settings.effective.compat.claudeCode;
      const summary = (await workspaceManager.list(session.userId)).find((w) => w.id === session.workspaceId);
      // The system files on this backend's machine, the person's own in their home folder (here, or on their desktop).
      const home = await homeFor(session.userId, workspace);
      const system = hostReader(fs, [platform.configDir]);
      return codeContext(workspace, {
        scratch: summary?.scratch ?? false,
        host: home ? { ...system, read: async (path) => (await system.read(path)) ?? home.reader.read(path) } : system,
        home: home?.home ?? homedir(),
        globals: instructionGlobals({
          configDir: platform.configDir,
          home: home?.home ?? null,
          claudeCode,
          stored: (await prefs.get(session.userId)).personalization.atelierMd,
        }),
        claudeCode,
        kind:
          summary?.kind === 'ssh'
            ? `SSH host ${workspace.host}`
            : summary?.kind === 'codespace'
              ? `GitHub codespace ${workspace.host}`
              : workspace.deviceId
                ? "a folder on the person's computer, reached through their desktop app"
                : platform.surface === 'desktop'
                  ? "a folder on the person's computer"
                  : 'a folder on the Atelier server',
        additionalDirectories: settings.effective.permissions.additionalDirectories,
      });
    },
    folders: async (userId) => (await workspaceManager.list(userId)).map((w) => ({ id: w.id, name: w.name })),
    gitSnapshot: async (session) => (session.workspaceId && session.userId ? git.repositorySnapshot(await workspaceManager.open(session.userId, session.workspaceId)) : null),
    rememberProjectRule: async (session, rule) => {
      if (!session.workspaceId || !session.userId) return;
      await workspaceManager
        .open(session.userId, session.workspaceId)
        .then((workspace) => rememberProjectRule(workspace, rule))
        .catch((e: unknown) => platform.logger.error('saving a project permission rule failed', e));
    },
    rememberRule: async (userId, rule) => {
      const current = await prefs.get(userId);
      if (current.permissions.allow.includes(rule)) return;
      emitToUser(userId, 'prefs.changed', await prefs.set(userId, ['permissions', 'allow'], [...current.permissions.allow, rule]));
    },
    fetch: httpFetch,
    resolveRefs: async (value) => (await interpolate(value, { secret: (id) => secrets.forSettings(id), env: (name) => platform.env[name] })).value,
    recordUsage,
  });
  // Held Esc on the computer: the session's response stops, as with its Stop button.
  // Holding Esc doesn't stop the run: the agent hears that the computer is the person's again (its actions say so) and
  // finishes another way, or says why it can't. The Stop button is what stops a run.
  platform.computer?.onEvent((sessionId, event) => {
    if (event.type === 'stopped') platform.logger.info('computer use taken back with Esc', { sessionId });
  });

  await sessions.markRunningAsInterrupted();
  // Sessions the app closing cut off (a crash, a quit or an update) carry on by themselves once it is back, as if the
  // person had pressed Continue; older ones keep their Continue button. Shortly after the start, so providers are
  // loaded and the desktop that lends a session its folder has had time to reconnect.
  await scheduled.start();
  practice.start();
  await followed.tidy();
  await reminders.look();
  const resume = setTimeout(() => void resumeInterrupted().catch((e: unknown) => platform.logger.error('resuming sessions failed', e)), RESUME_DELAY_MS);
  resume.unref();
  graceTimers.add(resume);
  // Long-idle temporary chats go now; the rest of those left from before go if no window reopens them shortly.
  await sweepTemporary(Date.now() - TEMPORARY_MAX_IDLE_MS);
  const startedAt = Date.now();
  afterGrace(() => sweepTemporary(startedAt));
  await accounts.prune();
  syncProviders();
  const stopPromptWatch = fs.watch([join(platform.configDir, 'prompts')], () => {
    void loadTemplateOverrides(fs, join(platform.configDir, 'prompts'))
      .then((o) => (promptOverrides = o))
      .catch((e: unknown) => platform.logger.error('loading prompt overrides failed', e));
  });

  /** Which settings paths reference each secret (shown in Keys & secrets and on the provider row). */
  const secretUsage = (): Map<string, string[]> => {
    const usage = new Map<string, string[]>();
    const raw = settings.layerRaw('global') ?? {};
    const use = (id: string, path: string) => usage.set(id, [...(usage.get(id) ?? []), path]);
    for (const path of leafPaths(raw)) {
      const value = getAt(raw, path.split('.'));
      if (typeof value === 'string') for (const id of secretRefs(value)) use(id, path);
      // Lists of entries (providers) name the entry that holds the reference: `providers.<id>`.
      else if (Array.isArray(value)) {
        value.forEach((item, i) => {
          for (const id of secretRefs(JSON.stringify(item))) use(id, `${path}.${(item as { id?: unknown })?.id ?? i}`);
        });
      }
    }
    return usage;
  };

  type Ctx = { connection: () => Connection };
  /** The signed-in user; the guard below has already rejected anonymous calls. */
  const me = (ctx: Ctx): UserSummary => ctx.connection().auth!.user;
  /** The person's SSH connections, with whether a password is kept for each. */
  const sshViews = async (userId: string): Promise<SshConnectionView[]> => {
    const list = (await prefs.get(userId)).ssh.connections;
    const kept = new Set((await secrets.list(() => [])).map((s) => s.id));
    return list.map((c) => ({ ...c, passwordSaved: kept.has(sshSecretId(userId, c.id)) }));
  };
  const githubOp = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      throw e instanceof GitHubError ? appError('github_failed', e.message) : e;
    }
  };
  /**
   * A codespace's checkout as the person's folder (the same one when it already is), announced to their windows. `trust`: the
   * person answered "Trust this workspace?" with yes; without it the checkout's own settings and hooks stay off.
   */
  const addCodespaceFolder = async (userId: string, codespace: { name: string; root: string }, trust = false) => {
    const added = await workspaceManager.addCodespace(userId, codespace.name, codespace.root, trust).catch((e: unknown) => {
      throw e instanceof WorkspaceError || e instanceof SshError ? appError('workspace_unavailable', e.message) : e;
    });
    emitToUser(userId, 'workspaces.changed', await workspaceManager.list(userId));
    return added;
  };
  const gitOp = async <T>(ctx: Ctx, workspaceId: string, op: (ws: Workspace) => Promise<T>): Promise<T> => {
    const ws = await openWorkspace(ctx, workspaceId);
    try {
      return await op(ws);
    } catch (e) {
      throw e instanceof git.GitError ? appError('git_failed', e.message) : e;
    }
  };
  const openWorkspace = (ctx: Ctx, id: string) =>
    workspaceManager.open(me(ctx).id, id).catch((e: unknown) => {
      throw e instanceof WorkspaceError ? appError('workspace_unavailable', e.message) : e;
    });
  /**
   * On a server, the desktop device this connection comes from, when it lends `service` (its folders, scratch folders,
   * SSH hosts reached from it); null on the desktop's own backend, which does these itself.
   */
  const callerDevice = (ctx: { connection(): Connection }, service: DeviceService): string | null => {
    if (platform.surface === 'desktop') return null;
    const c = ctx.connection();
    const deviceId = c.deviceId;
    const userId = c.auth?.user.id;
    if (!deviceId || !userId) return null;
    return links.info(userId, deviceId)?.services.includes(service) ? deviceId : null;
  };
  /** A turn on a model that runs on a phone starts from that phone or not at all (its models are for it alone). */
  const onlyOnItsDevice = async (sessionId: string, ctx: Ctx) => {
    const model = (await sessions.get(sessionId))?.model;
    const providerId = model ? parseModelRef(model)?.providerId : undefined;
    if (!providerId || !isPersonalProviderId(providerId)) return;
    const row = await personalRepo.get(providerId);
    if (row && isDeviceOnlyPlatform(row.devicePlatform) && row.deviceId !== ctx.connection().deviceId) {
      throw appError('forbidden', `This conversation's model runs on ${row.deviceName ?? 'a phone'} and can only be used there. Choose another model to go on from here.`);
    }
  };
  /** The desktop this call comes from, which must lend `service` to add the person's own models from it. */
  const personalDevice = (ctx: Ctx, service: DeviceService): string => {
    const deviceId = callerDevice(ctx, service);
    if (!deviceId) throw appError('unsupported', 'Models on your computer are added from the desktop app there, signed in to this server.');
    return deviceId;
  };
  /** What a desktop said when it couldn't or wouldn't, as the person reads it. */
  const deviceRefusal = (e: unknown): never => {
    throw e instanceof DeviceLinkError ? appError(e.code === 'refused' ? 'forbidden' : 'unsupported', e.message) : e;
  };
  /** Why a workflow can't be used, or why the server couldn't be asked: either way it's for the person to read. */
  const workflowRefusal = (e: unknown): never => {
    throw e instanceof Error ? appError('workflow_refused', e.message) : e;
  };
  /** A personal provider call's own refusals (an id that isn't theirs, no desktop) as errors the person reads. */
  const modelOp = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      if (e instanceof DeviceLinkError) return deviceRefusal(e);
      throw e instanceof Error && !('code' in e) ? appError('invalid_request', e.message) : e;
    }
  };
  /** A new session's scratch folder (it starts with no folder); the person's clients learn of it like any folder. */
  const scratchFolder = async (userId: string, sshHost: string | undefined, deviceId: string | null): Promise<string> => {
    const added = await workspaceManager.addScratch(userId, sshHost, deviceId).catch((e: unknown) => {
      throw e instanceof WorkspaceError || e instanceof SshError ? appError('workspace_unavailable', e.message) : e;
    });
    emitToUser(userId, 'workspaces.changed', await workspaceManager.list(userId));
    return added.id;
  };
  const canAccessSession = async (row: NonNullable<Awaited<ReturnType<SessionRepo['getRow']>>>, c: Connection): Promise<boolean> => {
    // Someone else's session: only a co-op participant of it (or of the session a sub-agent belongs to) follows it.
    if (row.userId !== c.auth?.user.id) return !!c.auth && (await coop.participantOfUser(row.id, c.auth.user.id)) !== null;
    if (row.parentSessionId) {
      const parent = await sessions.getRow(row.parentSessionId);
      return !!parent && canAccessSession(parent, c);
    }
    if (platform.surface === 'desktop') return true;
    const origin = row.overrides.originClient;
    if (origin && origin === (c.auth?.sessionId)) return true;
    return row.overrides.remoteControl !== false && (await prefs.get(c.auth.user.id)).remoteControl;
  };
  /**
   * After remote control was switched for a person (everything of theirs) or for one conversation: their connections are
   * told what they may still see, and the live events of what they may not stop. Subscriptions are the only place a
   * conversation's events leave through, so this is where access is enforced for streaming.
   */
  const syncRemoteAccess = async (userId: string, onlySessionId?: string): Promise<void> => {
    if (!onlySessionId) for (const summary of await sessions.list({ userId, archived: 'all', limit: 10_000 })) emitToUser(userId, 'sessions.changed', summary);
    for (const connection of connections) {
      if (connection.auth?.user.id !== userId) continue;
      for (const id of [...connection.subscriptions]) {
        if (onlySessionId && id !== onlySessionId) continue;
        const row = await sessions.getRow(id);
        if (row && !(await canAccessSession(row, connection))) {
          connection.subscriptions.delete(id);
          connection.rpc.emit('sessions.removed', { id });
        }
      }
    }
  };
  /** A hidden model can't be put on a session by name (and one already on it stops being used: agent/chat-service.ts). */
  const readBlob = async (sha256: string) => {
    const info = await blobs.info(sha256);
    if (!info) return undefined;
    return { bytes: await blobs.read(sha256), mime: info.mime };
  };
  /**
   * A message can only attach files the account already holds. Reading a blob needs something of theirs to refer to it, and
   * a message they write is such a thing: without this check, sending a message that names a hash would unlock the blob.
   */
  const ownBlobsOnly = async (parts: readonly { type: string; blob?: string }[], ctx: Ctx): Promise<void> => {
    if (local) return;
    for (const part of parts) {
      const { blob } = part;
      if (typeof blob === 'string' && !(await blobAccess.canRead(me(ctx).id, blob))) throw appError('not_found', 'That attachment no longer exists. Attach it again.');
    }
  };
  const refuseHiddenModel = async (model: string, userId: string): Promise<void> => {
    try {
      await registry.assertVisible(model, userId);
    } catch (e) {
      throw e instanceof ModelHiddenError ? appError('not_found', e.message) : e;
    }
  };
  const zoneOf = (ctx: Ctx) => timeZones.get(me(ctx).id) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const schedulable = <T>(run: () => Promise<T>): Promise<T> =>
    run().catch((e: unknown) => {
      throw e instanceof ScheduleError ? appError('invalid_request', e.message) : e;
    });
  /** Something asked of the person's own widget, on a device that may see the conversation it is from. */
  const ofWidget = async <T>(id: string, ctx: Ctx, run: (userId: string) => Promise<T>): Promise<T> => {
    const userId = me(ctx).id;
    try {
      await sessionOrThrow(await widgets.sessionOf(userId, id), ctx);
      return await run(userId);
    } catch (e) {
      throw e instanceof WidgetError ? appError(e.message.startsWith('This widget no longer') ? 'not_found' : 'invalid_request', e.message) : e;
    }
  };
  const sessionOrThrow = async (id: string, ctx: Ctx): Promise<SessionSummary> => {
    const row = await sessions.getRow(id);
    // Someone else's conversation reads like a deleted one; only the person's own, kept off this device, says so.
    if (!row || row.userId !== ctx.connection().auth?.user.id) throw appError('not_found', 'That conversation no longer exists.');
    if (!(await canAccessSession(row, ctx.connection()))) throw appError('not_found', 'That conversation is unavailable on this device.');
    return (await sessions.get(id))!;
  };
  /**
   * A session's summary as `userId` sees it: with their part in co-op, and for a guest their own pinned, group, archived
   * and unseen state (kept on their participant row).
   */
  const coopView = async (summary: SessionSummary, userId: string): Promise<SessionSummary> => {
    if (!(await coop.room(summary.id))) return summary;
    const participants = await coop.list(summary.id);
    const host = participants.find((p) => p.role === 'host');
    const hostName = host?.name ?? '';
    const row = await sessions.getRow(summary.id);
    // Who may answer the question open now: what the person's notifications go by (one that is someone else's isn't theirs).
    const waiting = await chat.waitingFor(summary.id);
    if (row?.userId === userId) {
      const knocking = (coopHost?.port.knocking(summary.id) ?? []).map((k) => ({ id: k.id, name: k.name }));
      return { ...summary, coop: { role: 'host', hostName, participants: participants.length, waitingOnYou: waiting === accountParticipant(userId), ...(knocking.length ? { knocking } : {}) } };
    }
    const p = await coop.participants.get(summary.id, accountParticipant(userId));
    if (!p || p.leftAt !== null) return summary;
    const mine = !!waiting && (waiting === p.id || (p.trusted && p.role !== 'viewer' && waiting === host?.id));
    return { ...summary, title: p.title ?? summary.title, pinnedAt: p.pinnedAt, groupId: p.groupId, archivedAt: p.archivedAt, finishedUnseen: p.finishedUnseenAt !== null, coop: { role: p.role, hostName, participants: participants.length, waitingOnYou: mine } };
  };
  /**
   * A guest files a co-op session in their own sidebar: their name for it, pinned, group, archived, unread, kept on their
   * participant row. The session itself, and every other setting of it, stays the host's.
   */
  const updateOwnView = async (input: { id: string; title?: string; pinned?: boolean; groupId?: string | null; archived?: boolean; unread?: boolean } & Record<string, unknown>, ctx: Ctx): Promise<SessionSummary> => {
    const userId = me(ctx).id;
    const { id, title, pinned, groupId, archived, unread, ...rest } = input;
    const { summary, as } = await sessionFor(id, ctx, 'sessions.update');
    if (!as || as.role === 'host') throw appError('not_found', 'That conversation no longer exists.');
    if (Object.values(rest).some((v) => v !== undefined)) throw appError('forbidden', `Only ${summary.coop?.hostName || 'the host'} can change that.`);
    if (groupId && !(await groups.get(userId, groupId))) throw appError('not_found', 'Group not found.');
    const now = Date.now();
    await coop.participants.update(id, as.id, {
      ...(title !== undefined ? { title: title.trim() || null } : {}),
      ...(pinned !== undefined ? { pinnedAt: pinned ? now : null } : {}),
      ...(groupId !== undefined ? { groupId } : {}),
      ...(archived !== undefined ? { archivedAt: archived ? now : null } : {}),
      ...(unread !== undefined ? { finishedUnseenAt: unread ? now : null } : {}),
    });
    const view = await coopView((await sessions.get(id))!, userId);
    emitToUser(userId, 'sessions.changed', view);
    return view;
  };
  /** Tells these accounts about a co-op session: its summary as they see it, or that it's gone for them. */
  const notifyParticipants = async (sessionId: string, userIds: string[]): Promise<void> => {
    const summary = await sessions.get(sessionId);
    for (const userId of userIds) {
      const p = summary ? await coop.participantOfUser(sessionId, userId) : null;
      if (summary && p) emitToUser(userId, 'sessions.changed', await coopView(summary, userId));
      else {
        emitToUser(userId, 'sessions.removed', { id: sessionId });
        for (const c of connections) if (c.auth?.user.id === userId) c.subscriptions.delete(sessionId);
      }
    }
  };
  /** Co-op: the host's sidebar and notifications follow who knocks, as a change to the session's summary. */
  const hostSidebar = async (sessionId: string): Promise<void> => {
    const row = await sessions.getRow(sessionId);
    const summary = row?.userId ? await sessions.get(sessionId) : null;
    if (row?.userId && summary) emitToUser(row.userId, 'sessions.changed', await coopView(summary, row.userId));
  };
  /** Co-op's "only its author may…" refusals from the chat service, as the caller's own error. */
  const coopAction = async <T>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (e) {
      if (e instanceof Error && /^Only (its author|your own)/.test(e.message)) throw appError('forbidden', e.message);
      // A model a person may not have answer them, a reaction that isn't one: said as it is.
      if (e instanceof Error && COOP_REFUSALS.test(e.message)) throw appError('invalid_request', e.message);
      throw e;
    }
  };
  /** A co-op call by someone in a session nobody shares is refused plainly. */
  const shared = (as: ParticipantInfo | null): ParticipantInfo => {
    if (!as) throw appError('invalid_request', 'That is for co-op sessions.');
    return as;
  };
  /**
   * A session for a procedure co-op participants may also call (coop/rules.ts): its owner as always, or a participant
   * whose role allows it. `as` is who acts, for authorship and turns; null for a session nobody shares.
   */
  const sessionFor = async (id: string, ctx: Ctx, procedure: string): Promise<{ summary: SessionSummary; as: ParticipantInfo | null }> => {
    const c = ctx.connection();
    const userId = c.auth?.user.id;
    const row = await sessions.getRow(id);
    if (!row || !userId) throw appError('not_found', 'That conversation no longer exists.');
    if (row.userId === userId) {
      if (!(await canAccessSession(row, c))) throw appError('not_found', 'That conversation is unavailable on this device.');
      return { summary: (await sessions.get(id))!, as: (await coop.isShared(id)) ? await coop.participantOfUser(id, userId) : null };
    }
    const as = await coop.participantOfUser(id, userId);
    if (!as || !coopAllows(procedure, as.role)) throw appError('not_found', 'That conversation no longer exists.');
    return { summary: await coopView((await sessions.get(id))!, userId), as };
  };
  const projectOrThrow = async (id: string, ctx: Ctx): Promise<void> => {
    if ((await projects.ownerOf(id)) !== me(ctx).id) throw appError('not_found', 'Project not found.');
  };
  const fileOrThrow = async (id: string, ctx: Ctx) => {
    const row = await files.get(id);
    if (!row || row.userId !== me(ctx).id) throw appError('not_found', 'File not found.');
    return row;
  };
  const accountErrors = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      if (e instanceof AccountError) throw appError(e.code, e.message);
      if (e instanceof PrefsValidationError) throw appError('invalid_setting', e.message);
      throw e;
    }
  };
  const memoryErrors = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      if (e instanceof MemoryNotFoundError) throw appError('not_found', e.message);
      if (e instanceof MemoryEditingOffError) throw appError('forbidden', e.message);
      if (e instanceof MemoryInvalidError) throw appError('invalid_input', e.message);
      if (e instanceof ModelChoiceError) throw appError('model_unavailable', e.message);
      throw appError('memory_failed', `Memory couldn't be updated: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const localOnly = () => {
    if (!local) throw appError('unsupported', 'Only the desktop app running on this computer has this.');
  };
  /** Every window follows the screen lock, signed in or not. */
  const lockChanged = (status: ReturnType<ScreenLock['status']>) => {
    // The screen lock is this computer's: devices on the network signed in with the password and don't see it.
    for (const c of connections) if (!c.client.network) c.rpc.emit('lock.changed', status);
    return status;
  };

  // ---------------------------------------------------------------- shared on the network (Settings › Connection)
  /** What the person chose, in `network.json` beside the settings: this computer's, not the account's. */
  interface ShareChoice {
    enabled: boolean;
    port: number;
    /** A password for other devices was chosen here (the one `setupLocal` made is random and known to nobody). */
    passwordSet: boolean;
  }
  const shareFile = join(platform.configDir, 'network.json');
  const shareAvailable = local && !!platform.share;
  let shareChoice: ShareChoice = { enabled: false, port: 7340, passwordSet: false };
  if (shareAvailable) {
    try {
      const saved = JSON.parse(await readFile(shareFile, 'utf8')) as Partial<ShareChoice>;
      shareChoice = {
        enabled: saved.enabled === true,
        port: SharePort.safeParse(saved.port).success ? saved.port! : 7340,
        passwordSet: saved.passwordSet === true,
      };
    } catch {
      // Never shared: off.
    }
  }
  let shareServer: ShareServer | null = null;
  let shareError: string | null = null;
  const saveShareChoice = async () => {
    await mkdir(platform.configDir, { recursive: true });
    await writeFile(shareFile, `${JSON.stringify(shareChoice, null, 2)}\n`, { mode: 0o600 });
  };
  /** Everyone signed in from the network is signed out, now and for good (their sign-ins are deleted). */
  const signOutNetwork = async () => {
    await accounts.revokeNetwork();
    signOutWhere((c) => !!c.client.network);
  };
  const stopSharing = async () => {
    const open = shareServer;
    shareServer = null;
    await open?.close();
  };
  /** Starts listening with `listener` (the backend's connect and sign-in, set once the backend exists). */
  let shareListener: ShareBackend | null = null;
  const startSharing = async () => {
    if (!shareListener) return;
    shareError = null;
    if (!shareChoice.passwordSet) {
      shareError = 'Choose a password for the other devices first.';
      return;
    }
    try {
      shareServer = await startShareServer(shareListener, { port: shareChoice.port, uiDir: platform.share!.uiDir, name: shareName(), logger: platform.logger });
    } catch (e) {
      shareError = e instanceof ShareError ? e.message : `Atelier couldn’t share on the network: ${e instanceof Error ? e.message : String(e)}`;
      platform.logger.error('Sharing on the network failed', e);
    }
  };
  const shareStatus = async (): Promise<NetworkShare> => {
    const owner = await accounts.owner().catch(() => null);
    return {
      enabled: shareChoice.enabled,
      port: shareChoice.port,
      listening: !!shareServer,
      error: shareChoice.enabled ? shareError : null,
      addresses: shareAddresses(shareChoice.port),
      username: owner?.username ?? '',
      passwordSet: shareChoice.passwordSet,
      signedIn: await accounts.networkSignIns(),
    };
  };
  const shareOnly = () => {
    if (!shareAvailable) throw appError('unsupported', 'Only the desktop app running on this computer can share it on the network.');
  };
  const lockErrors = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      if (e instanceof ScreenLockError) throw appError(e.code, e.message, { retryAt: e.retryAt });
      throw e;
    }
  };
  /** Signs a connection in after it proved who it is (setup, login, invite). */
  const signIn = async (ctx: Ctx, result: { token: string; user: UserSummary }) => {
    ctx.connection().auth = await accounts.authenticate(result.token);
    return result;
  };

  // The desktop app's own backend updates with the app, not through this.
  const serverUpdates = platform.serverUpdates !== undefined ? platform.serverUpdates : platform.surface === 'web' ? serverUpdatesFromEnv(platform.env) : null;
  // Settings › Admin › Server › Update channel: releases, or betas too.
  serverUpdates?.useChannel(() => settings.effective.server.updateChannel);
  const serverUpdateErrors = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      if (e instanceof ServerUpdateError) throw appError(e.code, e.message);
      throw e;
    }
  };
  const announceUpdating = (event: { installing: boolean; version: string | null }) => {
    for (const c of connections) if (c.auth) c.rpc.emit('server.updating', event);
  };
  // Settings › Admin › Server › Update automatically: downloads a new version as soon as it is out, installs it when no turn runs.
  const autoUpdate = serverUpdates
    ? new AutoUpdate({
        source: serverUpdates,
        enabled: () => settings.effective.server.autoUpdate,
        activity: () => chat.activity(),
        hold: (on) => chat.setUpdating(on),
        announce: announceUpdating,
        log: (message) => platform.logger.info(message),
        memory: {
          load: async () => {
            try {
              const saved = JSON.parse(await readFile(join(platform.dataDir, 'auto-update.json'), 'utf8')) as { target?: unknown; at?: unknown };
              return typeof saved.target === 'string' && typeof saved.at === 'number' ? { target: saved.target, at: saved.at } : null;
            } catch {
              return null;
            }
          },
          save: async (value) => {
            const file = join(platform.dataDir, 'auto-update.json');
            if (value) await writeFile(file, JSON.stringify(value));
            else await rm(file, { force: true });
          },
        },
        ...(platform.env.ATELIER_AUTO_UPDATE_CHECK_SECONDS ? { intervalMs: Math.max(30, Number(platform.env.ATELIER_AUTO_UPDATE_CHECK_SECONDS) || 60) * 1000 } : {}),
        // The pace of the wait for a quiet server, which tests shorten.
        ...(platform.env.ATELIER_AUTO_UPDATE_WATCH_MS ? { watchMs: Math.max(20, Number(platform.env.ATELIER_AUTO_UPDATE_WATCH_MS) || 3000), quietMs: Math.max(0, Number(platform.env.ATELIER_AUTO_UPDATE_QUIET_MS) || 0) } : {}),
      })
    : null;
  // Turned on, or another channel: it looks at once.
  let autoUpdateWas = `${settings.effective.server.autoUpdate} ${settings.effective.server.updateChannel}`;
  settings.on('change', () => {
    const now = `${settings.effective.server.autoUpdate} ${settings.effective.server.updateChannel}`;
    if (now === autoUpdateWas) return;
    autoUpdateWas = now;
    autoUpdate?.poke();
  });
  autoUpdate?.start();

  // ---------------------------------------------------------------- co-op parallel tracks (ARCHITECTURE §24)
  const trackErrors = async <T>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (e) {
      if (e instanceof TrackError) throw appError('track_failed', e.message);
      if (e instanceof WorkspaceError) throw appError('workspace_unavailable', e.message);
      throw e;
    }
  };
  const trackRow = async (sessionId: string, trackId: string) => {
    const row = await sessions.getRow(trackId);
    const record = row?.overrides.coopTrack as TrackRecord | undefined;
    if (!row || row.parentSessionId !== sessionId || !record) throw appError('not_found', 'That track isn’t here.');
    return { row, record };
  };
  const trackSummary = (row: { id: string; title: string; parentSessionId: string | null }, record: TrackRecord): CoopTrack => ({
    id: row.id,
    title: row.title,
    participantId: record.participantId,
    branch: record.branch,
    status: record.state !== 'open' ? record.state : row.parentSessionId && chat.trackWorking(row.parentSessionId, row.id) ? 'working' : 'done',
    createdAt: record.createdAt,
  });
  const setTrack = async (trackId: string, overrides: Record<string, unknown>, record: TrackRecord) => {
    await sessions.update(trackId, { overrides: { ...overrides, coopTrack: record } });
  };
  /** The session's folder, on this backend's own machine: tracks are worktrees beside it in Atelier's data folder. */
  const trackHome = async (sessionId: string) => {
    const row = await sessions.getRow(sessionId);
    if (!row?.userId || !row.workspaceId || row.mode !== 'code') throw appError('unsupported', 'Parallel tracks are for Code sessions with a folder.');
    const main = await trackErrors(() => workspaceManager.open(row.userId!, row.workspaceId!));
    if (main.kind !== 'local' || main.deviceId || main.host) throw appError('unsupported', 'Parallel tracks work in a folder on the host’s own computer.');
    return { row, main, hostUserId: row.userId };
  };
  const coopTracks = {
    start: async (sessionId: string, task: string, by: ParticipantInfo): Promise<CoopTrack> => {
      const { main, hostUserId } = await trackHome(sessionId);
      const id = newId();
      const branch = trackBranch(by.name, id);
      const path = join(platform.dataDir, 'coop-tracks', `${basename(main.root)}-${id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10)}`);
      const base = await trackErrors(() => addTrack(main, branch, path));
      const ws = await trackErrors(() => workspaceManager.addLocal(hostUserId, path));
      if (main.trusted) await workspaceManager.trust(hostUserId, ws.id);
      const record: TrackRecord = { participantId: by.id, branch, path, workspaceId: ws.id, base, state: 'open', createdAt: Date.now() };
      const title = `${by.name}’s track: ${sideChatTitle(task)}`;
      const trackId = await coopAction(() => chat.startTrack(sessionId, { task, title, workspaceId: ws.id, by, track: record as unknown as Record<string, unknown> })).catch(async (e: unknown) => {
        await removeTrack(main, branch, path).catch(() => undefined);
        await workspaceManager.remove(hostUserId, ws.id).catch(() => undefined);
        throw e;
      });
      void coop.presence(sessionId);
      return trackSummary({ id: trackId, title, parentSessionId: sessionId }, record);
    },
    list: async (sessionId: string): Promise<CoopTrack[]> =>
      (await sessions.children(sessionId)).flatMap((row) => (row.overrides.coopTrack ? [trackSummary(row, row.overrides.coopTrack as TrackRecord)] : [])),
    diff: async (sessionId: string, trackId: string) => {
      const { row, record } = await trackRow(sessionId, trackId);
      if (record.state === 'closed') throw appError('not_found', 'That track was closed.');
      const ws = await trackErrors(() => workspaceManager.open(row.userId!, record.workspaceId));
      return trackErrors(() => trackDiff(ws, record.base));
    },
    merge: async (sessionId: string, trackId: string): Promise<CoopTrack> => {
      const { row, record } = await trackRow(sessionId, trackId);
      if (record.state !== 'open') throw appError('invalid_request', record.state === 'merged' ? 'That track is merged already.' : 'That track was closed.');
      if (chat.trackWorking(sessionId, trackId)) throw appError('invalid_request', 'Its agent is still working: wait for it, or close the track.');
      const { main, hostUserId } = await trackHome(sessionId);
      const ws = await trackErrors(() => workspaceManager.open(hostUserId, record.workspaceId));
      const who = (await coop.participant(sessionId, record.participantId))?.name ?? 'someone who left';
      const { authorName, authorEmail } = (await prefs.get(hostUserId)).git;
      await trackErrors(() => mergeTrack(main, ws, record.branch, `${row.title}\n\nA co-op track by ${who}.`, { name: authorName, email: authorEmail }));
      const merged = { ...record, state: 'merged' as const };
      await setTrack(trackId, row.overrides, merged);
      void coop.presence(sessionId);
      return trackSummary(row, merged);
    },
    close: async (sessionId: string, trackId: string): Promise<void> => {
      const { row, record } = await trackRow(sessionId, trackId);
      if (record.state === 'closed') return;
      await chat.stopTrack(sessionId, trackId);
      const { main, hostUserId } = await trackHome(sessionId);
      await trackErrors(() => removeTrack(main, record.branch, record.path));
      await workspaceManager.remove(hostUserId, record.workspaceId).catch(() => undefined);
      await setTrack(trackId, row.overrides, { ...record, state: 'closed' });
      void coop.presence(sessionId);
    },
  };

  /** A co-op conversation kept as a normal Chat session of the person's own, once they leave or co-op ends. */
  const saveCoopCopy = async (userId: string, messages: readonly Message[], title: string): Promise<string> => {
    const copy = await sessions.create({ mode: 'chat', userId, title: `${title} (co-op)` });
    const ids = new Map(messages.map((m) => [m.id, newId()]));
    for (const m of messages)
      await sessions.insertMessage({
        ...m,
        id: ids.get(m.id)!,
        sessionId: copy.id,
        parentId: m.parentId ? (ids.get(m.parentId) ?? null) : null,
        summarizesThroughId: m.summarizesThroughId ? (ids.get(m.summarizesThroughId) ?? null) : null,
      });
    const summary = await sessions.get(copy.id);
    if (summary) emitToUser(userId, 'sessions.changed', summary);
    return copy.id;
  };

  // ---------------------------------------------------------------- co-op across computers (ARCHITECTURE §24)
  {
    const server = platform.surface === 'web';
    // Storage that refuses (on a desktop Windows' without a signed-in session or a locked keyring; on a server its secret
    // store) says so, instead of an internal error.
    const unstorable = (e: unknown) =>
      appError('secret_store', `${server ? 'The server couldn’t use its secret store' : 'Atelier couldn’t use this computer’s protected storage'} for co-op’s keys: ${e instanceof Error ? e.message : String(e)}`);
    const coopSecrets = {
      get: (id: string) => secrets.get(id).catch((e: unknown) => Promise.reject(unstorable(e))),
      set: async (id: string, value: string) => void (await secrets.set({ id, label: 'Co-op', kind: 'token', value }).catch((e: unknown) => Promise.reject(unstorable(e)))),
      delete: (id: string) => secrets.delete(id),
    };
    // The long-term co-op key the people one meets pin: this computer's on a desktop (its one person's, as it always was),
    // each account's own on a server, so two accounts never look like one device and none can act as another.
    const deviceKeys = new Map<string, Promise<ReturnType<typeof parseStaticKey>>>();
    const coopDeviceKey = (userId: string | null) => {
      if (server && !userId) return Promise.reject(appError('invalid_request', 'Co-op needs an account here.'));
      const id = server ? `coop-device-key-${userId}` : 'coop-device-key';
      let key = deviceKeys.get(id);
      if (!key) {
        key = (async () => {
          const stored = await coopSecrets.get(id);
          if (stored) return parseStaticKey(stored);
          const made = generateStaticKey();
          await coopSecrets.set(id, serializeStaticKey(made));
          return made;
        })().catch((e: unknown) => {
          // Not kept: the next join tries the storage again.
          deviceKeys.delete(id);
          throw e;
        });
        deviceKeys.set(id, key);
      }
      return key;
    };
    const transport = relayTransport(coopDeviceKey);
    const nameOf = async (userId: string) => (await accounts.get(userId).catch(() => null))?.name || 'Someone';
    coopHost = new CoopHost({
      coop,
      transport,
      relayUrl: coopRelayUrl,
      sessionRow: async (id) => (await sessions.getRow(id)) ?? null,
      hostName: nameOf,
      secrets: coopSecrets,
      chat,
      contextBreakdown: async (sessionId) => ({ context: await chat.contextUsage(sessionId), usage: sessionUsage(db, sessionId) }),
      sessionDiff: async (sessionId, path) => {
        const row = await sessions.getRow(sessionId);
        if (!row?.userId || !row.workspaceId) return { diff: '', truncated: false, base: null };
        const ws = await workspaceManager.open(row.userId, row.workspaceId).catch((e: unknown) => {
          throw e instanceof WorkspaceError ? appError('workspace_unavailable', e.message) : e;
        });
        return sessionDiff(ws, await checkpointStore.firstVersions(sessionId, ws.id), path);
      },
      artifacts: (sessionId) => artifacts.list(sessionId),
      taskOutput: (sessionId, taskId, since) =>
        chat.tasks.output(sessionId, taskId, since).catch((e: unknown) => {
          throw appError('not_found', (e as Error).message);
        }),
      blob: async (sessionId, sha256) => (blobAccess.inSession(sessionId, sha256) ? ((await readBlob(sha256)) ?? null) : null),
      sessionHasBlob: async (sessionId, sha256) => blobAccess.inSession(sessionId, sha256),
      upload: async (sessionId, file) => {
        const row = await sessions.getRow(sessionId);
        return files.upload({ ...file, kind: 'upload', userId: row?.userId ?? null, sessionId });
      },
      tracks: { start: coopTracks.start, list: coopTracks.list, diff: coopTracks.diff },
      keepAwake: (sessionIds) => platform.coopAwake?.(sessionIds),
      where: server ? 'server' : 'computer',
      // Someone knocked, came or went: the session's people hear it, and the host's sidebar and notifications too.
      stateChanged: (sessionId) => {
        void coop.presence(sessionId);
        void hostSidebar(sessionId);
      },
      log: (message, error) => platform.logger.error(message, error),
    });
    const emitMirror = (userId: string, event: 'sessions.changed' | 'sessions.removed', payload: unknown) => {
      for (const c of connections) if (c.auth?.user.id === userId) c.rpc.emit(event, payload as never);
    };
    coopGateway = new CoopGateway({
      db,
      relayUrl: coopRelayUrl,
      transport,
      secrets: coopSecrets,
      profile: async (userId) => {
        const user = await accounts.get(userId).catch(() => null);
        // A small avatar goes along as a data URL; a large one stays home.
        const info = user?.avatar ? await blobs.info(user.avatar).catch(() => undefined) : undefined;
        const avatar = info && info.size <= 60_000 && /^image\/(png|jpeg|webp|gif)$/.test(info.mime) ? `data:${info.mime};base64,${Buffer.from(await blobs.read(info.sha256)).toString('base64')}` : null;
        return { name: (await prefs.get(userId).catch(() => null))?.callMe.trim() || user?.name || 'Guest', avatar };
      },
      version: APP.version,
      emitToUser: emitMirror as never,
      emitSession: (sessionId, seq, event) => {
        for (const c of connections) if (c.subscriptions.has(sessionId)) c.rpc.emit('session.event', { sessionId, seq, event });
      },
      models: registry,
      limit: async (userId) => (await limits.check(userId))?.message ?? null,
      recordUsage: ({ userId, sessionId, model, usage, mode }) => recordUsage({ model, sessionId, userId, usage, mode }),
      // What a guest lends is their own: this computer's connectors on a desktop (its one person's), the account's personal
      // ones on a server, never the server's shared ones (they are the admin's, for this server's own accounts).
      connectorTools: async (userId) =>
        (server ? await personal.tools(userId, []) : await mcp.tools([])).map((tool) => ({
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description : tool.name,
          inputSchema: tool.inputSchema,
          readOnly: tool.readOnly,
          call: async (input, signal) => {
            const out = await tool.run(input, { sessionId: '', messageId: '', callId: '', signal, emit: () => undefined });
            const content: unknown[] = [];
            for (const part of out.content) {
              if (part.type === 'text') content.push(part);
              else if (part.type === 'image') {
                const image = await readBlob(part.blob);
                if (image) content.push({ type: 'image_data', mime: image.mime, dataBase64: Buffer.from(image.bytes).toString('base64') });
              }
            }
            return { content, ...(out.isError ? { isError: true } : {}) };
          },
        })),
      hasBlob: async (sha256) => !!(await blobs.info(sha256).catch(() => undefined)),
      putBlob: async (bytes, mime) => (await blobs.put(bytes, mime)).sha256,
      ownsGroup: async (userId, groupId) => !!(await groups.get(userId, groupId)),
      ...(server ? { perAccount: true, canRead: (userId: string, sha256: string) => blobAccess.canRead(userId, sha256), grant: (userId: string, sha256: string) => blobAccess.grant(userId, sha256) } : {}),
      saveCopy: (userId, snapshot, title) => saveCoopCopy(userId, snapshot.messages, title),
      log: (message, error) => platform.logger.error(message, error),
    });
    // The rooms this backend hosts and the sessions its people joined, as they were when Atelier stopped.
    const open = await db.select({ sessionId: coopRooms.sessionId, relayUrl: coopRooms.relayUrl }).from(coopRooms).where(isNull(coopRooms.endedAt));
    if (coopRelayUrl()) {
      void coopHost.resume(open.filter((r) => r.relayUrl).map((r) => r.sessionId));
      void coopGateway.resume();
    }
  }
  /** The person's own mirror of a session they joined on another computer (coop/gateway.ts), or null. */
  const mirrorOf = (ctx: Ctx, input: unknown): string | null => {
    if (!coopGateway || !input || typeof input !== 'object') return null;
    const { sessionId, id } = input as { sessionId?: unknown; id?: unknown };
    const target = typeof sessionId === 'string' ? sessionId : typeof id === 'string' ? id : null;
    const userId = ctx.connection().auth?.user.id;
    return target && userId && coopGateway.owns(userId, target) ? target : null;
  };

  // ---------------------------------------------------------------- issue reports (ARCHITECTURE §26)
  const reportsAllowed = () => {
    if (!settings.effective.reports.enabled) throw appError('forbidden', 'An admin turned off issue reports and feature requests here.');
  };
  /** This computer's and account's words, hidden wherever they'd appear in a report. */
  const reportWords = () => {
    const words: string[] = [];
    for (const read of [() => userInfo().username, hostname]) {
      try {
        words.push(read());
      } catch {
        // Not every system names its user.
      }
    }
    return { home: homedir(), words };
  };
  const reportDiagnostics = async (userId: string) => {
    const effective = settings.effective;
    const models = await registry.listModels(userId).catch(() => []);
    const count = (sql: string): number => (db.$client.prepare(sql).get() as { n: number }).n;
    return collectBackendDiagnostics({
      kind: platform.surface === 'web' ? 'server' : 'desktop',
      dataDir: platform.dataDir,
      settings: effective as never,
      prefs: await prefs.get(userId).catch(() => null),
      providerStatus: registry.statusList(),
      models: (providerId) => models.filter((m) => m.providerId === providerId && !m.hidden).map((m) => m.modelId),
      connectors: mcp.status(),
      counts: () => ({
        users: count('SELECT COUNT(*) AS n FROM users'),
        sessions: count('SELECT COUNT(*) AS n FROM sessions'),
        messages: count('SELECT COUNT(*) AS n FROM messages'),
        workspaces: count('SELECT COUNT(*) AS n FROM workspaces'),
      }),
      dataBytes: () => {
        const page = db.$client.prepare('PRAGMA page_size').get() as { page_size: number };
        const pages = db.$client.prepare('PRAGMA page_count').get() as { page_count: number };
        return page.page_size * pages.page_count;
      },
      fetch: (url, init) => fetch(url, init),
      words: reportWords(),
    });
  };
  const reportChat = async (sessionId: string, ctx: Ctx) => {
    const { summary } = await sessionFor(sessionId, ctx, 'sessions.subscribe');
    const row = await sessions.getRow(sessionId);
    const { messages } = await sessions.branch(sessionId);
    const workspace = summary.workspaceId && row?.userId ? (await workspaceManager.list(row.userId)).find((w) => w.id === summary.workspaceId) : undefined;
    const providerId = summary.model?.split('/')[0];
    const usage = (() => {
      try {
        return sessionUsage(db, sessionId) as unknown as Record<string, number | null>;
      } catch {
        return undefined;
      }
    })();
    return buildChatExcerpt({
      session: { ...summary, coop: Boolean(summary.coop) },
      provider: settings.effective.providers.find((p) => p.id === providerId)?.type,
      workspace: workspace ? { name: workspace.root.split(/[\\/]/).filter(Boolean).pop() ?? workspace.name, kind: workspace.scratch ? 'scratch' : workspace.kind } : undefined,
      todos: (row?.todos as Todo[] | null) ?? [],
      usage,
      messages,
      child: async (childId) => {
        const child = await sessions.getRow(childId);
        if (!child || child.parentSessionId !== sessionId) return null;
        return { title: child.title, mode: child.mode, status: child.status, messages: (await sessions.branch(childId)).messages };
      },
      words: reportWords(),
    });
  };

  const handlers: Handlers<AppContract, Ctx> = {
    ...coopHandlers<HandlerContext<Ctx>>({
      coop,
      access: async (ctx, sessionId, procedure) => {
        const { as } = await sessionFor(sessionId, ctx, procedure);
        if (as) return as;
        // The owner of a session nobody shares yet (turning co-op on).
        const self = await coop.participantOfUser(sessionId, me(ctx).id);
        if (!self) throw appError('not_found', 'That conversation no longer exists.');
        return self;
      },
      userId: (ctx) => me(ctx).id,
      // A team server's members others may invite; a desktop has only its own person.
      directory: async (callerId) =>
        platform.surface === 'desktop' ? [] : (await accounts.list()).filter((u) => u.id !== callerId && u.role !== 'pending' && !u.disabled).map((u) => ({ userId: u.id, name: u.name, avatar: u.avatar })),
      surface: platform.surface,
      ...(coopHost
        ? {
            relay: {
              open: (sessionId: string) => coopHost!.open(sessionId),
              invite: (sessionId: string) => coopHost!.invite(sessionId),
              admit: (sessionId: string, knockId: string, allow: boolean) => coopHost!.admit(sessionId, knockId, allow),
              close: (sessionId: string) => coopHost!.close(sessionId),
            },
          }
        : {}),
      ...(coopGateway ? { join: (userId: string, invite: string, models: 'host' | 'own') => coopGateway!.join(userId, invite, models) } : {}),
      // A teammate on this server keeps the conversation as it stands, as a guest from elsewhere does (coop/gateway.ts).
      keepCopy: async (sessionId, userId) => {
        const row = await sessions.getRow(sessionId);
        if (row) await saveCoopCopy(userId, (await sessions.branch(sessionId)).messages, row.title || 'Untitled');
      },
      forgetParticipant: async (sessionId, participant) => {
        // A guest from another computer: their channel closes.
        if (!participant.userId) coopHost?.removed(sessionId, participant.id);
        await chat.forgetParticipant(sessionId, participant.id);
        if (participant.userId) {
          blobAccess.forget(participant.userId);
          await notifyParticipants(sessionId, [participant.userId]);
        }
      },
      error: (code, message) => appError(code as never, message),
    }),
    'app.info': (_input, ctx) => ({
      name: APP.name,
      version: APP.version,
      surface: platform.surface,
      platform: process.platform,
      dataDir: platform.dataDir,
      // A server takes these from desktop devices (ARCHITECTURE §21); their windows offer them only where both ends can.
      ...(platform.surface === 'web' ? { deviceLink: { protocol: DEVICE_LINK_PROTOCOL, services: [...SERVER_DEVICE_SERVICES] } } : {}),
      imageGeneration: true,
      coopLinks: !!coopRelayUrl(),
      unifiedChat: true,
      planAuto: true,
      sendsOnce: true,
      auditLog: !local,
      usageLimits: true,
      videoGeneration: true,
      audioGeneration: true,
      terminalSignIn: platform.surface === 'web',
      deviceOnlyModels: platform.surface === 'web',
      reports: settings.effective.reports.enabled,
      ...(ctx.connection().client.network ? { sharedComputer: true } : shareAvailable ? { networkShare: true } : {}),
    }),

    'app.launch': async ({ install, launch }, ctx) => {
      const key = `${me(ctx).id}|${install}`;
      ctx.connection().launch = { key, id: launch };
      const held = phoneHeld.get(key);
      // Another start of the same install: the system ended the old process, so what it had open is over.
      if (held && held.launch !== launch) {
        phoneHeld.delete(key);
        for (const id of held.ids) {
          const row = await sessions.getRow(id);
          if (row?.temporary && !row.parentSessionId && !openAnywhere(id)) await removeTemporary(row);
        }
      }
      return { ok: true as const };
    },

    // ---------------------------------------------------------------- issue reports (ARCHITECTURE §26)
    'reports.prepare': async ({ diagnostics, chatSessionId }, ctx) => {
      reportsAllowed();
      const userId = me(ctx).id;
      const [diag, chatExcerpt] = await Promise.all([diagnostics ? reportDiagnostics(userId) : null, chatSessionId ? reportChat(chatSessionId, ctx) : null]);
      return { diagnostics: diag, chat: chatExcerpt };
    },
    'reports.submit': async (input, ctx) => {
      reportsAllowed();
      const title = input.title.trim();
      const description = input.description.trim();
      const problem = reportTextProblem('title', title) ?? reportTextProblem('description', description);
      if (problem) throw appError('invalid_request', problem);
      const shots = input.screenshots.map((shot, i) => {
        const checked = reportScreenshot(`shot${i}`, shot);
        if (typeof checked === 'string') throw appError('invalid_request', checked);
        return checked;
      });
      try {
        return await submitReport(
          platform.fetch ?? ((url, init) => fetch(url, init)),
          platform.env.ATELIER_REPORTS_URL || REPORTS_URL,
          {
            envelope: {
              v: 1,
              kind: input.kind,
              title,
              description,
              ...(input.contact?.trim() ? { contact: input.contact.trim() } : {}),
              app: input.app,
              ...(input.diagnostics ? { diagnostics: input.diagnostics } : {}),
              attachments: { chat: input.chat !== null, screenshots: shots.map(({ bytes: data, ...info }) => ({ ...info, bytes: data.byteLength })) },
              createdAt: Date.now(),
            },
            chat: input.chat,
            screenshots: shots.map((s) => ({ name: s.name, mime: s.mime, bytes: s.bytes })),
          },
          ctx.signal,
        );
      } catch (e) {
        if (e instanceof ReportSendError) throw appError(e.status === 429 ? 'rate_limited' : 'report_failed', e.message);
        throw e;
      }
    },

    // ---------------------------------------------------------------- sign-in
    'auth.status': async (_input, ctx) => ({
      setupRequired: await accounts.setupRequired(),
      signup: settings.effective.server.signup,
      user: ctx.connection().auth?.user ?? null,
      // A device on the network signs in with the password, as to a server.
      local: local && !ctx.connection().client.network,
      ...(ctx.connection().client.network ? { passwordOnly: true } : {}),
      oidc: platform.surface === 'web' ? await oidc.options() : [],
    }),
    'auth.setupLocal': ({ name, clientKind }, ctx) =>
      accountErrors(async () => {
        localOnly();
        return signIn(ctx, await accounts.setupLocal(name, { ...ctx.connection().client, clientKind }));
      }),
    'auth.localSignIn': ({ clientKind }, ctx) =>
      accountErrors(async () => {
        localOnly();
        return signIn(ctx, await accounts.signInOwner({ ...ctx.connection().client, clientKind }));
      }),
    'auth.terminalStart': async (input, ctx) =>
      accountErrors(async () => {
        if (platform.surface !== 'web') throw appError('unsupported', 'Only a server signs terminals in through the browser.');
        const c = ctx.connection();
        return terminalSignIns.start(input, c.client, c.origin ?? '');
      }),
    'auth.terminalPoll': ({ pollToken, device }, ctx) =>
      accountErrors(async () => {
        const result = await terminalSignIns.poll(pollToken, ctx.connection().client, (userId) => {
          // The window that shows the QR code hears who just scanned it.
          emitToUser(userId, 'account.phonePaired', { name: device?.name ?? '', model: device?.model ?? '', appVersion: device?.appVersion ?? '' });
        });
        if (result.state === 'approved') await signIn(ctx, result);
        return result;
      }),
    'auth.terminalRequest': ({ code }, ctx) => accountErrors(async () => terminalSignIns.describe(code, me(ctx), ctx.connection().client)),
    'auth.terminalDecide': ({ code, approve }, ctx) =>
      accountErrors(async () => {
        terminalSignIns.decide(code, approve, me(ctx), ctx.connection().client);
        return { ok: true as const };
      }),

    // ---------------------------------------------------------------- screen lock
    'lock.status': async () => {
      if (local) await screenLock.load();
      return screenLock.status();
    },
    'network.status': () => {
      shareOnly();
      return shareStatus();
    },
    'network.set': async ({ enabled, port, password }) => {
      shareOnly();
      if (password !== undefined) {
        await accounts.setOwnerPassword(password);
        signOutWhere((c) => !!c.client.network);
        shareChoice = { ...shareChoice, passwordSet: true };
      }
      if (enabled && !shareChoice.passwordSet) throw appError('invalid_input', 'Choose a password for the other devices first.');
      const moved = port !== undefined && port !== shareChoice.port;
      shareChoice = { ...shareChoice, enabled, ...(port !== undefined ? { port } : {}) };
      await saveShareChoice();
      if (!enabled) {
        await stopSharing();
        await signOutNetwork();
        shareError = null;
      } else if (!shareServer || moved) {
        await stopSharing();
        await startSharing();
      }
      return shareStatus();
    },
    'network.signOutAll': async () => {
      shareOnly();
      await signOutNetwork();
      return shareStatus();
    },
    'lock.unlock': ({ secret }) =>
      lockErrors(async () => {
        localOnly();
        const before = screenLock.locked;
        const status = await screenLock.unlock(secret);
        return before ? lockChanged(status) : status;
      }),
    'lock.lock': () => {
      localOnly();
      return lockChanged(screenLock.lock());
    },
    'lock.set': ({ lock, current }) =>
      lockErrors(async () => {
        localOnly();
        return lockChanged(await screenLock.set(lock, current));
      }),
    'lock.clear': ({ current }) =>
      lockErrors(async () => {
        localOnly();
        return lockChanged(await screenLock.clear(current));
      }),
    'lock.setAutoLock': ({ minutes }) =>
      lockErrors(async () => {
        localOnly();
        return lockChanged(await screenLock.setAutoLock(minutes));
      }),
    'auth.setup': ({ setupToken, clientKind, ...input }, ctx) =>
      accountErrors(async () => {
        if (platform.setupToken && setupToken !== platform.setupToken) throw appError('invalid_setup_token', 'That setup token is wrong. It is printed in the server log.');
        return signIn(ctx, await accounts.setup(input, { ...ctx.connection().client, clientKind }));
      }),
    'auth.login': ({ clientKind, ...input }, ctx) => accountErrors(async () => signIn(ctx, await accounts.login(input, { ...ctx.connection().client, clientKind }))),
    'auth.checkInvite': ({ invite }, ctx) =>
      accountErrors(async () => {
        await accounts.checkInvite(invite, ctx.connection().client);
        return { ok: true as const };
      }),
    'auth.acceptInvite': ({ clientKind, ...input }, ctx) => accountErrors(async () => signIn(ctx, await accounts.acceptInvite(input, { ...ctx.connection().client, clientKind }))),
    'auth.signup': (input) =>
      accountErrors(async () => {
        await accounts.signup(input);
        return { pending: true as const };
      }),
    'auth.logout': async (_input, ctx) => {
      const c = ctx.connection();
      await accounts.logout(c.auth!.sessionId);
      const sessionId = c.auth!.sessionId;
      signInsEnded((id) => id === sessionId);
      return { ok: true as const };
    },

    // ---------------------------------------------------------------- your account
    'account.get': (_input, ctx) => accounts.get(me(ctx).id),
    'account.update': async (patch, ctx) => {
      // Avatars are readable by every account, so a picture can only be one the person already holds.
      if (patch.avatar) await ownBlobsOnly([{ type: 'avatar', blob: patch.avatar }], ctx);
      const user = await accounts.update(me(ctx).id, patch);
      for (const c of connections) if (c.auth?.user.id === user.id) c.auth.user = user;
      emitToUser(user.id, 'account.changed', user);
      return user;
    },
    'account.changePassword': ({ current, next }, ctx) =>
      accountErrors(async () => {
        const { user, sessionId } = ctx.connection().auth!;
        await accounts.changePassword(user.id, current, next, sessionId);
        signInsEnded((id, u) => u === user.id && id !== sessionId);
        const updated = await accounts.get(user.id);
        ctx.connection().auth!.user = updated;
        emitToUser(user.id, 'account.changed', updated);
        return { ok: true as const };
      }),
    'account.sessions': (_input, ctx) => accounts.listSessions(me(ctx).id, ctx.connection().auth!.sessionId),
    'account.revokeSession': async ({ id }, ctx) => {
      await accounts.revokeSession(me(ctx).id, id);
      signInsEnded((signInId) => signInId === id);
      return { ok: true as const };
    },
    'account.logoutEverywhere': async (_input, ctx) => {
      const userId = me(ctx).id;
      await accounts.revokeAll(userId);
      signInsEnded((_id, u) => u === userId);
      return { ok: true as const };
    },
    'account.passkeys': (_input, ctx) => passkeys.list(me(ctx).id),
    'account.identities': (_input, ctx) => oidc.identities(me(ctx).id),
    'account.removeIdentity': ({ id }, ctx) =>
      accountErrors(async () => {
        await oidc.removeIdentity(me(ctx).id, id);
        return { ok: true as const };
      }),
    'account.removePasskey': async ({ id }, ctx) => {
      await passkeys.remove(me(ctx).id, id);
      return { ok: true as const };
    },
    'account.pairStart': (_input, ctx) =>
      accountErrors(async () => {
        const c = ctx.connection();
        let addresses: string[];
        if (shareAvailable) {
          if (!shareChoice.enabled || !shareServer) throw appError('unsupported', 'Turn on “Share on your network” in Settings › Connection first, then show the code again.');
          addresses = shareAddresses(shareChoice.port);
          if (addresses.length === 0) throw appError('unsupported', 'This computer has no address on a network that a phone could reach.');
        } else if (platform.surface === 'web') {
          const origin = (c.origin ?? '').replace(/\/$/, '');
          const host = URL.parse(origin)?.hostname ?? '';
          if (!origin || /^(localhost|127\.|\[?::1\]?$)/.test(host)) throw appError('unsupported', 'This page was opened as localhost, which a phone cannot reach. Open Atelier at the server’s own address and show the code again.');
          addresses = [origin];
        } else {
          throw appError('unsupported', 'Only a server, or a computer sharing itself on the network, can sign a phone in by QR code.');
        }
        return terminalSignIns.startApproved(me(ctx), c.client, addresses);
      }),
    'account.devices': async (_input, ctx) => {
      const userId = me(ctx).id;
      const connected = (id: string) => [...connections].some((c) => c.deviceId === id && c.auth?.user.id === userId);
      const list = await devices.list(userId, ctx.connection().deviceId, (id) => links.online(userId, id) || connected(id));
      return list.map((d) => {
        const info = links.info(userId, d.id);
        return info ? { ...d, services: [...info.services], lending: info.lending } : d;
      });
    },
    'account.removeDevice': async ({ id }, ctx) => {
      const { signInId } = await devices.remove(me(ctx).id, id);
      // The browser extension's device is its sign-in: it is signed out and its link closes.
      if (signInId) {
        await accounts.revokeSession(me(ctx).id, signInId);
        signInsEnded((s) => s === signInId);
        links.close(me(ctx).id, id);
      }
      emitToUser(me(ctx).id, 'devices.changed', {});
      return { ok: true as const };
    },
    'devices.register': async (input, ctx) => {
      const row = await devices.register(me(ctx).id, input);
      ctx.connection().deviceId = row.id;
      return toDeviceSummary(row, row.id, true);
    },

    'prefs.get': (_input, ctx) => prefs.get(me(ctx).id),
    'prefs.set': ({ path, value }, ctx) =>
      accountErrors(async () => {
        if (path[0] === 'connectors') throw appError('forbidden', 'Connectors are changed in Customize › Connectors.');
        if (path[0] === 'remoteControl' && value === false) {
          for (const summary of await sessions.list({ userId: me(ctx).id, archived: 'all', limit: 10_000 })) {
            const row = await sessions.getRow(summary.id);
            if (row && !row.overrides.originClient) await sessions.patchQuietly(row.id, { overrides: { ...row.overrides, originClient: ctx.connection().auth?.sessionId } });
          }
        }
        const next = await prefs.set(me(ctx).id, path, value);
        emitToUser(me(ctx).id, 'prefs.changed', next);
        if (path[0] === 'remoteControl') await syncRemoteAccess(me(ctx).id);
        // Their own plugins switched on or off: their skills and commands change.
        if (path[0] === 'plugins') emitToUser(me(ctx).id, 'extensions.changed', {});
        return next;
      }),
    'prefs.reset': ({ path }, ctx) =>
      accountErrors(async () => {
        if (path[0] === 'connectors') throw appError('forbidden', 'Connectors are changed in Customize › Connectors.');
        const next = await prefs.reset(me(ctx).id, path);
        emitToUser(me(ctx).id, 'prefs.changed', next);
        if (path[0] === 'remoteControl') await syncRemoteAccess(me(ctx).id);
        if (path[0] === 'plugins') emitToUser(me(ctx).id, 'extensions.changed', {});
        return next;
      }),

    // ---------------------------------------------------------------- admin: people
    'users.list': () => accounts.list(),
    'users.create': (input) => accountErrors(() => accounts.create(input)),
    'users.update': ({ id, ...patch }) =>
      accountErrors(async () => {
        const user = await accounts.adminUpdate(id, patch);
        if (user.disabled || user.role === 'pending') signInsEnded((_s, u) => u === id);
        for (const c of connections) {
          if (c.auth?.user.id !== id) continue;
          c.auth.user = user;
          // Their role and safeguards decide which settings they see.
          c.rpc.emit('settings.changed', settingsFor(c));
        }
        emitToUser(id, 'account.changed', user);
        // And which models (admins see hidden ones too) and connector details.
        sendModels(() => registry.listModels(), (c) => c.auth?.user.id === id);
        for (const c of connections) if (c.auth?.user.id === id) c.rpc.emit('mcp.changed', connectorsFor(c, mcp.current()));
        return user;
      }),
    'users.resetPassword': ({ id }) =>
      accountErrors(async () => {
        const temporaryPassword = await accounts.resetPassword(id);
        signInsEnded((_s, u) => u === id);
        return { temporaryPassword };
      }),
    'users.delete': ({ id }, ctx) =>
      accountErrors(async () => {
        if (id === me(ctx).id) throw appError('forbidden', 'You can’t delete your own account here.');
        for (const s of await sessions.list({ userId: id, archived: 'all', limit: 500, withTemporary: true })) await chat.discard(s.id);
        signInsEnded((_s, u) => u === id);
        await accounts.remove(id);
        return { ok: true as const };
      }),
    'audit.list': ({ cursor, limit, ...filter }) => audit.list(filter, { cursor, limit }, settings.effective.audit.retentionDays),
    'audit.export': (filter) => audit.export(filter, settings.effective.audit.retentionDays),
    'invites.list': () => accounts.listInvites(),
    'invites.create': ({ role }, ctx) => accounts.createInvite(role, me(ctx).id),
    'invites.revoke': async ({ id }) => {
      await accounts.revokeInvite(id);
      return { ok: true as const };
    },

    // ---------------------------------------------------------------- admin: system settings and providers
    'settings.get': (_input, ctx) => settingsFor(ctx.connection()),
    'settings.set': async ({ layer, path, value }) => {
      if (secretRefs(JSON.stringify(value) ?? '').some(isPersonalSecret)) throw appError('forbidden', "Settings can't use a person's own secrets.");
      try {
        await writeSettings(() => settings.set(layer, path, value));
      } catch (e) {
        if (e instanceof SettingsValidationError) throw appError('invalid_setting', e.message);
        throw e;
      }
      return { ok: true as const };
    },
    'settings.reset': async ({ layer, path }) => {
      await writeSettings(() => settings.reset(layer, path));
      return { ok: true as const };
    },

    'oidc.list': async (_input, ctx) => (platform.surface === 'web' ? { redirectBase: `${ctx.connection().origin ?? ''}${OIDC_PATH}`, providers: await oidc.list() } : null),
    'oidc.save': (input) => accountErrors(() => oidc.save(input)),
    'oidc.remove': async ({ id }) => {
      await oidc.remove(id);
      return { ok: true as const };
    },

    'secrets.list': async () => {
      const usage = secretUsage();
      // People's own GitHub tokens are theirs, not the admin's to see or rotate. Connectors' sign-ins are managed on
      // the connector (Sign in, Sign out, Remove).
      // An identity provider's client secret is set on the provider.
      // Provider sharing's own records and key are kept by Atelier, not set by anyone: not listed either.
      return (await secrets.list((id) => usage.get(id) ?? [])).filter((s) => !isPersonalSecret(s.id) && s.kind !== 'mcp_oauth' && s.kind !== 'oidc' && !isSharingSecret(s.id));
    },
    'secrets.set': async ({ id, label, kind, value }) => {
      if (isPersonalSecret(id)) throw appError('forbidden', 'That secret belongs to a person.');
      await secrets.set({ id, label, kind, value });
      const usage = secretUsage();
      return (await secrets.list((sid) => usage.get(sid) ?? [])).find((s) => s.id === id)!;
    },
    'secrets.delete': async ({ id }) => {
      if (isPersonalSecret(id)) throw appError('forbidden', 'That secret belongs to a person.');
      if ((secretUsage().get(id) ?? []).length) throw appError('secret_in_use', 'This secret is still referenced in settings. Remove those references first.');
      await secrets.delete(id);
      return { ok: true as const };
    },

    'providers.status': () => registry.statusList(),
    'providers.detect': () => registry.detect(),
    'providers.test': (draft) => registry.test(draft),
    'providers.save': async (draft) => {
      if (!draft.apiKey && !draft.apiKeyFromEnv && (draft.type === 'anthropic' || draft.type === 'openai' || draft.type === 'mistral' || draft.type === 'mistral-vibe')) {
        const existing = settings.effective.providers.find((p) => p.id === draft.id);
        if (!existing?.apiKey) throw appError('missing_key', `${draft.name} needs an API key.`);
      }
      return registry.save(draft);
    },
    'providers.remove': async ({ id }) => {
      // A subscription's sign-in goes with its provider.
      const type = settings.effective.providers.find((p) => p.id === id)?.type;
      if (type === 'chatgpt') await chatgpt?.signOut();
      if (type === 'copilot') await copilot.signOut();
      // On a desktop the one sign-in goes too; a server's people keep theirs for when it is added again.
      if (type === 'claude-code' && platform.surface === 'desktop') await claudeCode.signOut(null);
      // Its shares end with it; a provider shared with this Atelier forgets its link.
      await shareHost.providerRemoved(id);
      if (type === 'shared') {
        void sharedLinks.get(id)?.then((l) => l?.close()).catch(() => undefined);
        sharedLinks.delete(id);
        await secrets.delete(sharedRecordId(id)).catch(() => undefined);
      }
      await registry.remove(id);
      return { ok: true as const };
    },
    'providers.refresh': ({ id }) => registry.refresh(id),
    'models.list': async (_input, ctx) => {
      // Someone is reading the list (a window opened, a picker asked again): a look that is nearly due happens now.
      void registry.recheck({ soon: true }).catch(() => undefined);
      return modelsFor(ctx.connection(), await registry.listModels(me(ctx).id));
    },
    'models.probeTools': ({ ref }) => registry.probeTools(ref),
    'models.calculate': ({ ref }) => registry.calculate(ref),

    // ------------------------------------------------- image providers
    'imageProviders.status': () => imageRegistry.statusList(),
    'imageProviders.detect': () => imageRegistry.detect(),
    'imageProviders.test': (draft) => imageRegistry.test(draft),
    'imageProviders.tryImage': async ({ draft, modelId }, ctx) => {
      const image = await images.tryImage(draft, modelId);
      // Nothing holds the test picture; the admin who asked for it sees it.
      blobAccess.grant(me(ctx).id, image.blob);
      return image;
    },
    'imageProviders.trySound': async ({ draft, modelId }, ctx) => {
      const sound = await sounds.trySound(draft, modelId);
      // As for the test picture: nothing holds it, and the admin who asked for it plays it.
      blobAccess.grant(me(ctx).id, sound.blob);
      return sound;
    },
    'imageProviders.save': async (draft) => {
      const existing = settings.effective.imageProviders.find((p) => p.id === draft.id);
      if (imagePreset(draft.preset)?.key === 'required' && !draft.apiKey && !draft.apiKeyFromEnv && !draft.apiKeyFromProvider && !existing?.apiKey) throw appError('missing_key', `${draft.name} needs an API key.`);
      return imageRegistry.save(draft);
    },
    'imageProviders.remove': async ({ id }) => {
      await imageRegistry.remove(id);
      return { ok: true as const };
    },
    'imageProviders.refresh': ({ id }) => imageRegistry.refresh(id),
    'imageProviders.parseWorkflow': (source) => imageRegistry.parseWorkflow(source).catch(workflowRefusal),
    'imageProviders.savedWorkflows': ({ id }) => imageRegistry.savedWorkflows(id).catch(workflowRefusal),
    'imageModels.list': async (_input, ctx) => imageModelsFor(ctx.connection(), await imageRegistry.listModels(me(ctx).id)),
    'generatedImages.list': ({ before, query, ref, kind, limit }, ctx) => generatedImagesFor(db, me(ctx).id, { ...(before !== undefined ? { before } : {}), ...(query ? { query } : {}), ...(ref ? { ref } : {}), ...(kind ? { kind } : {}), limit: limit ?? 60 }),

    // ------------------------------------------------- your models on your computers
    'personalImageProviders.list': (_input, ctx) => imageRegistry.personalProviders(me(ctx).id),
    'personalImageProviders.detect': async (_input, ctx) => {
      const deviceId = personalDevice(ctx, 'http');
      const found = z.array(DetectedImageServer).parse(
        await links.request(me(ctx).id, deviceId, { op: 'images.detect' }).catch((e: unknown) => {
          throw e instanceof DeviceLinkError && e.code === 'unsupported' ? appError('unsupported', 'Update the desktop app on this computer to find image servers on it.') : deviceRefusal(e);
        }),
      );
      const added = new Set((await imageRegistry.personalProviders(me(ctx).id)).filter((p) => p.deviceId === deviceId).map((p) => p.baseUrl));
      return found.filter((s) => !added.has(s.baseUrl));
    },
    'personalImageProviders.test': (draft, ctx) => modelOp(() => imageRegistry.testPersonal(me(ctx).id, personalDevice(ctx, 'http'), draft)),
    'personalImageProviders.save': async (draft, ctx) => {
      const existing = await personalImages.get(draft.id);
      const deviceId = existing?.userId === me(ctx).id ? null : personalDevice(ctx, 'http');
      return modelOp(() => imageRegistry.savePersonal(me(ctx).id, deviceId, draft));
    },
    'personalImageProviders.remove': async ({ id }, ctx) => {
      await modelOp(() => imageRegistry.removePersonal(me(ctx).id, id));
      return { ok: true as const };
    },
    'personalImageProviders.refresh': ({ id }, ctx) => imageRegistry.refreshPersonal(me(ctx).id, id),

    'personalProviders.list': (_input, ctx) => registry.personalProviders(me(ctx).id),
    'personalProviders.detect': async (_input, ctx) => {
      const deviceId = personalDevice(ctx, 'http');
      const answer = z.array(z.unknown()).parse(await links.request(me(ctx).id, deviceId, { op: 'providers.detect' }).catch(deviceRefusal));
      // A newer desktop may find a kind of server this one doesn't know yet: the others still count.
      const found = answer.flatMap((s) => LocalServer.safeParse(s).data ?? []);
      const added = new Set((await registry.personalProviders(me(ctx).id)).filter((p) => p.deviceId === deviceId).map((p) => `${p.type}|${p.baseUrl}`));
      return found.filter((s) => !added.has(`${s.type}|${s.baseUrl}`));
    },
    'personalProviders.test': (draft, ctx) => modelOp(() => registry.testPersonal(me(ctx).id, personalDevice(ctx, 'http'), draft)),
    'personalProviders.save': async (draft, ctx) => {
      const existing = await personalRepo.get(draft.id);
      const deviceId = existing?.userId === me(ctx).id ? null : personalDevice(ctx, 'http');
      return modelOp(() => registry.savePersonal(me(ctx).id, deviceId, draft));
    },
    'personalProviders.remove': async ({ id }, ctx) => {
      await modelOp(() => registry.removePersonal(me(ctx).id, id));
      return { ok: true as const };
    },
    'personalProviders.refresh': ({ id }, ctx) => registry.refreshPersonal(me(ctx).id, id),
    'personalProviders.probeTools': ({ ref }, ctx) => {
      const providerId = parseModelRef(ref)?.providerId;
      if (!providerId || !isPersonalProviderId(providerId)) throw appError('forbidden', 'Only your own models can be tested here.');
      return modelOp(() => registry.probeTools(ref, me(ctx).id));
    },

    // ---------------------------------------------------------------- your chats
    'sessions.list': async (input, ctx) => {
      const userId = me(ctx).id;
      const list = await sessions.list({ ...input, userId });
      const allowed = await Promise.all(list.map(async (summary) => {
        const row = await sessions.getRow(summary.id);
        return row && await canAccessSession(row, ctx.connection()) ? coopView(summary, userId) : null;
      }));
      // Co-op sessions of other people's this account takes part in (never inside a project of theirs).
      const joined = input.projectId ? [] : await Promise.all((await coop.participants.ofUser(userId)).map(async (p) => {
        const summary = await sessions.get(p.sessionId);
        if (!summary || (input.mode && summary.mode !== input.mode)) return null;
        const view = await coopView(summary, userId);
        const archived = view.archivedAt !== null && view.archivedAt !== undefined;
        if ((input.archived ?? 'active') === 'active' ? archived : input.archived === 'archived' ? !archived : false) return null;
        if (input.query && !view.title.toLowerCase().includes(input.query.toLowerCase())) return null;
        return view;
      }));
      // Sessions joined on other computers (coop/gateway.ts).
      const shown = input.archived ?? 'active';
      const mirrors = input.projectId ? [] : ((await coopGateway?.list(userId)) ?? []).filter((m) => (!input.mode || m.mode === input.mode) && (!input.query || m.title.toLowerCase().includes(input.query.toLowerCase())) && (shown === 'all' || (shown === 'archived') === (m.archivedAt != null)));
      return [...allowed, ...joined, ...mirrors]
        .filter((summary): summary is SessionSummary => summary !== null)
        .sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || b.updatedAt - a.updatedAt)
        .slice(0, input.limit);
    },
    'sessions.create': async ({ mode, projectId, model, effort, thinking, remoteControl, workspaceId, scratch, permissionMode, connectorsOff: off, research, imageModel, groupId, temporary }, ctx) => {
      if (projectId) await projectOrThrow(projectId, ctx);
      const userId = me(ctx).id;
      if (model) await refuseHiddenModel(model, userId);
      if (temporary && (mode !== 'chat' || groupId)) throw appError('unsupported', 'Only a chat can be temporary, and it isn’t filed in a group.');
      if (workspaceId && !(await workspaceManager.list(userId)).some((w) => w.id === workspaceId)) throw appError('not_found', 'Workspace not found.');
      // Chat and Cowork are one: a new Cowork task (from an older app that still offers it) is a chat that works as one.
      if (mode === 'work' && !temporary) mode = 'chat';
      if (scratch && workspaceId) throw appError('unsupported', 'A session without a folder gets a scratch folder, not one with a folder.');
      const folder = scratch ? await scratchFolder(userId, scratch.sshHost, callerDevice(ctx, scratch.sshHost ? 'ssh' : 'scratch')) : workspaceId;
      const created = await sessions.create({
        mode,
        userId,
        projectId: projectId ?? null,
        model: model ?? null,
        effort: sessionEffort(effort ?? null, mode),
        workspaceId: folder ?? null,
        permissionMode: permissionMode ?? null,
        groupId: groupId && (await groups.get(userId, groupId)) ? groupId : null,
        overrides: {
          ...(off?.length ? { connectorsOff: off } : {}),
          ...(research ? { research } : {}),
          ...(imageModel ? { imageModel } : {}),
          thinking: thinking ?? (await prefs.get(userId)).thinking,
          remoteControl: remoteControl ?? true,
          originClient: ctx.connection().auth?.sessionId,
          // Read once: a session's tools don't change under it when the person flips the setting (docs/PROMPTS.md §1.3).
          ...((await prefs.get(userId)).code.explainChanges ? { explainChanges: true } : {}),
        },
        temporary: temporary ? (await prefs.get(userId)).privacy.temporaryChats : null,
      });
      // Nothing lists a temporary chat, so there is nothing to tell other windows.
      if (temporary) return created;
      emitToUser(userId, 'sessions.changed', created);
      // The person moved on: what their earlier conversations hold is remembered now rather than after the idle wait.
      memory.sessionStarted(userId);
      // Project lists show chat counts.
      if (projectId) emitToUser(userId, 'projects.changed', {});
      return created;
    },
    'sessions.move': async ({ id, workspaceId, files }, ctx) => {
      const session = await sessionOrThrow(id, ctx);
      // A sub-agent works in its parent's folder.
      if (!session.workspaceId || (await sessions.getRow(id))?.parentSessionId) throw appError('invalid_request', 'This session can’t change folder.');
      try {
        return await chat.moveTo(id, workspaceId, files ?? false);
      } catch (e) {
        throw e instanceof WorkspaceError ? appError('workspace_unavailable', e.message) : e;
      }
    },
    'sessions.update': async (input, ctx) => {
      const { id, title, pinned, model, effort, thinking, remoteControl, projectId, permissionMode, connectorsOff: off, research, imageModel, groupId, archived, unread } = input;
      // Someone else's session they take part in: only how it sits in their own sidebar.
      if ((await sessions.getRow(id))?.userId !== me(ctx).id) return updateOwnView(input, ctx);
      const before = await sessionOrThrow(id, ctx);
      if (model) await refuseHiddenModel(model, me(ctx).id);
      const row = off !== undefined || research !== undefined || imageModel !== undefined || thinking !== undefined || remoteControl !== undefined ? await sessions.getRow(id) : undefined;
      if (projectId) await projectOrThrow(projectId, ctx);
      if (groupId && !(await groups.get(me(ctx).id, groupId))) throw appError('not_found', 'Group not found.');
      const loud = {
        ...(model !== undefined ? { model } : {}),
        ...(effort !== undefined ? { effort: sessionEffort(effort, before.mode) } : {}),
        ...(permissionMode !== undefined ? { permissionMode } : {}),
        ...(row ? { overrides: { ...withImageModel(row.overrides, imageModel), ...(off !== undefined ? { connectorsOff: off } : {}), ...(research !== undefined ? { research } : {}), ...(thinking !== undefined ? { thinking } : {}), ...(remoteControl !== undefined ? { remoteControl, originClient: row.overrides.originClient ?? ctx.connection().auth?.sessionId } : {}) } } : {}),
      };
      // Naming, pinning, filing, archiving and marking unread are the person's housekeeping, not activity: they don't
      // reorder Recents.
      const quiet = {
        ...(title !== undefined ? { title } : {}),
        ...(pinned !== undefined ? { pinnedAt: pinned ? Date.now() : null } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        ...(groupId !== undefined ? { groupId } : {}),
        ...(archived !== undefined ? { archivedAt: archived ? Date.now() : null, remindAt: null } : {}),
        ...(unread !== undefined ? { finishedUnseenAt: unread ? Date.now() : null, finishedAsking: false } : {}),
      };
      if (Object.keys(quiet).length) await sessions.patchQuietly(id, quiet);
      const updated = Object.keys(loud).length ? await sessions.update(id, loud) : (await sessions.get(id))!;
      emitToUser(me(ctx).id, 'sessions.changed', updated);
      // A chat put away takes its browser tabs with it; a new title names its tab group.
      if (archived) void chat.browserChanged(id, 'archived');
      else if (title !== undefined) void chat.browserChanged(id, 'renamed');
      if (remoteControl !== undefined) await syncRemoteAccess(me(ctx).id, id);
      // A project counts its chats that aren't archived.
      if (updated.projectId !== before.projectId || (archived !== undefined && updated.projectId)) emitToUser(me(ctx).id, 'projects.changed', {});
      return updated;
    },
    'sessions.fork': async ({ id }, ctx) => {
      await sessionOrThrow(id, ctx);
      const copy = await sessions.fork(id);
      emitToUser(me(ctx).id, 'sessions.changed', copy);
      if (copy.projectId) emitToUser(me(ctx).id, 'projects.changed', {});
      return copy;
    },
    'sessions.continueInCowork': async ({ id }, ctx) => {
      const row = await sessionOrThrow(id, ctx);
      if (row.mode !== 'chat') throw appError('unsupported', 'Only a chat can be continued in Cowork.');
      if (row.temporary) throw appError('unsupported', 'A temporary chat can’t be continued in Cowork.');
      const copy = await sessions.fork(id, 'work');
      emitToUser(me(ctx).id, 'sessions.changed', copy);
      if (copy.projectId) emitToUser(me(ctx).id, 'projects.changed', {});
      return copy;
    },
    'groups.list': async (_input, ctx) => groups.list(me(ctx).id),
    'groups.create': async ({ name }, ctx) => {
      const created = await groups.create(me(ctx).id, name);
      emitToUser(me(ctx).id, 'groups.changed', await groups.list(me(ctx).id));
      return created;
    },
    'groups.update': async ({ id, name, collapsed }, ctx) => {
      const updated = await groups.update(me(ctx).id, id, { ...(name !== undefined ? { name } : {}), ...(collapsed !== undefined ? { collapsed } : {}) });
      if (!updated) throw appError('not_found', 'Group not found.');
      emitToUser(me(ctx).id, 'groups.changed', await groups.list(me(ctx).id));
      return updated;
    },
    'groups.delete': async ({ id }, ctx) => {
      if (!(await groups.delete(me(ctx).id, id))) throw appError('not_found', 'Group not found.');
      emitToUser(me(ctx).id, 'groups.changed', await groups.list(me(ctx).id));
      return { ok: true as const };
    },
    'sessions.markSeen': async ({ id }, ctx) => {
      const { as } = await sessionFor(id, ctx, 'sessions.markSeen');
      // A guest's "seen" is their own (their participant row); the host's is the session's.
      if (as && as.role !== 'host') {
        await coop.participants.update(id, as.id, { finishedUnseenAt: null });
        await notifyParticipants(id, [me(ctx).id]);
        return { ok: true as const };
      }
      const seen = await sessions.markSeen(id);
      if (seen) {
        const view = await coopView(seen, me(ctx).id);
        emitToUser(me(ctx).id, 'sessions.changed', view);
        attention.changed(me(ctx).id, view);
      }
      return { ok: true as const };
    },
    'sessions.remind': async ({ id, at }, ctx) => {
      const row = await sessionOrThrow(id, ctx);
      if (row.temporary) throw appError('unsupported', 'A temporary chat isn’t kept, so it can’t come back.');
      if (at !== null && at <= Date.now()) throw appError('invalid_request', 'That time has already passed.');
      // It was dealt with: until then it says nothing.
      if (at !== null) await sessions.markSeen(id);
      await reminders.set(id, at);
      const updated = (await sessions.get(id))!;
      emitToUser(me(ctx).id, 'sessions.changed', updated);
      if (updated.projectId) emitToUser(me(ctx).id, 'projects.changed', {});
      return updated;
    },
    'sessions.delete': async ({ id }, ctx) => {
      const session = await sessionOrThrow(id, ctx);
      await chat.discard(id);
      await sessions.delete(id);
      emitToUser(me(ctx).id, 'sessions.removed', { id });
      if (session.projectId) emitToUser(me(ctx).id, 'projects.changed', {});
      // A Code session's own scratch folder goes with it.
      await forgetScratchFolders(me(ctx).id, [session.workspaceId], new Set(session.mode === 'code' && session.workspaceId ? [session.workspaceId] : []));
      return { ok: true as const };
    },
    'sessions.subscribe': async ({ id }, ctx) => {
      const { as } = await sessionFor(id, ctx, 'sessions.subscribe');
      ctx.connection().subscriptions.add(id);
      // Someone came online in a co-op session.
      if (as) void coop.presence(id);
      return chat.snapshot(id);
    },
    'sessions.unsubscribe': ({ id }, ctx) => {
      ctx.connection().subscriptions.delete(id);
      void coop.presence(id);
      return { ok: true as const };
    },
    'sessions.leave': async ({ id }, ctx) => {
      const { as } = await sessionFor(id, ctx, 'sessions.leave');
      // A guest closing the window leaves nothing to clean up; leaving co-op is coop.leave.
      if (as && as.role !== 'host') {
        ctx.connection().subscriptions.delete(id);
        void coop.presence(id);
        return { deleted: false };
      }
      const row = (await sessions.getRow(id))!;
      ctx.connection().subscriptions.delete(id);
      if (!row.temporary || row.parentSessionId || openAnywhere(id)) return { deleted: false };
      await removeTemporary(row);
      return { deleted: true };
    },

    'sessions.keep': async ({ id }, ctx) => {
      const row = await sessionOrThrow(id, ctx);
      const raw = (await sessions.getRow(id))!;
      if (raw.parentSessionId) throw appError('invalid_request', 'A side chat is kept with the chat it belongs to.');
      if (!raw.temporary) return row;
      const kept = await sessions.keep(id);
      // The chat joins the person's lists now: the sidebar, search and Recents.
      emitToUser(me(ctx).id, 'sessions.changed', kept);
      return kept;
    },

    'chat.send': async ({ sessionId, parentId, parts, answerWith, clientMutationId }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.send');
      await onlyOnItsDevice(sessionId, ctx);
      heard(sessionId, ctx.connection());
      await ownBlobsOnly(parts, ctx);
      return { userMessageId: await coopAction(() => chat.send(sessionId, parts, parentId, as, { ...(answerWith ? { answerWith } : {}), ...(clientMutationId ? { clientMutationId } : {}) })) };
    },
    'coop.track': async ({ sessionId, task }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'coop.track');
      return coopTracks.start(sessionId, task, shared(as));
    },
    'coop.tracks': async ({ sessionId }, ctx) => {
      await sessionFor(sessionId, ctx, 'coop.tracks');
      return coopTracks.list(sessionId);
    },
    'coop.trackDiff': async ({ sessionId, trackId }, ctx) => {
      await sessionFor(sessionId, ctx, 'coop.trackDiff');
      return coopTracks.diff(sessionId, trackId);
    },
    'coop.mergeTrack': async ({ sessionId, trackId }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      return coopTracks.merge(sessionId, trackId);
    },
    'coop.closeTrack': async ({ sessionId, trackId }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      await coopTracks.close(sessionId, trackId);
      return { ok: true as const };
    },
    'chat.secondOpinion': async ({ sessionId, messageId, model }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.secondOpinion');
      await coopAction(() => chat.secondOpinion(sessionId, messageId, model, shared(as)));
      return { ok: true as const };
    },
    'chat.react': async ({ sessionId, messageId, emoji, on }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.react');
      await coopAction(() => chat.react(sessionId, messageId, emoji, on, shared(as)));
      return { ok: true as const };
    },
    'chat.stop': async ({ sessionId }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.stop');
      await chat.stop(sessionId, as);
      return { ok: true as const };
    },
    'chat.queue': async ({ sessionId, parts, joinTurn, answerWith, clientMutationId }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.queue');
      await onlyOnItsDevice(sessionId, ctx);
      heard(sessionId, ctx.connection());
      await ownBlobsOnly(parts, ctx);
      return coopAction(() => chat.queue(sessionId, parts, as, { ...(joinTurn ? { joinTurn } : {}), ...(answerWith ? { answerWith } : {}), ...(clientMutationId ? { clientMutationId } : {}) }));
    },
    'chat.unqueue': async ({ sessionId, id }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.unqueue');
      return { parts: await coopAction(() => chat.unqueue(sessionId, id, as)) };
    },
    'chat.sendNow': async ({ sessionId, id }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.sendNow');
      await onlyOnItsDevice(sessionId, ctx);
      heard(sessionId, ctx.connection());
      await coopAction(() => chat.sendNow(sessionId, id, as));
      return { ok: true as const };
    },
    'chat.retry': async ({ sessionId, messageId }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.retry');
      await onlyOnItsDevice(sessionId, ctx);
      heard(sessionId, ctx.connection());
      await chat.retry(sessionId, messageId, as);
      return { ok: true as const };
    },
    'chat.continue': async ({ sessionId }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.continue');
      await onlyOnItsDevice(sessionId, ctx);
      heard(sessionId, ctx.connection());
      await chat.continue(sessionId, as);
      return { ok: true as const };
    },
    'chat.edit': async ({ sessionId, messageId, parts }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.edit');
      await onlyOnItsDevice(sessionId, ctx);
      heard(sessionId, ctx.connection());
      await ownBlobsOnly(parts, ctx);
      return { userMessageId: await coopAction(() => chat.edit(sessionId, messageId, parts, as)) };
    },
    'chat.switchBranch': async ({ sessionId, messageId }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      return chat.switchBranch(sessionId, messageId);
    },
    'chat.respond': async ({ sessionId, interactionId, answer }, ctx) => {
      const { as } = await sessionFor(sessionId, ctx, 'chat.respond');
      // Co-op: a question is answered by whoever owns what is at risk (its approver), or a guest the host trusts.
      if (as && !(await chat.mayRespond(sessionId, interactionId, as))) throw appError('forbidden', 'This one is for someone else to answer.');
      if (!chat.respond(sessionId, interactionId, answer, as)) throw appError('not_waiting', 'This question was already answered or the response stopped.');
      return { ok: true as const };
    },
    'chat.changePreview': async ({ sessionId, interactionId }, ctx) => {
      await sessionFor(sessionId, ctx, 'chat.changePreview');
      const preview = await chat.changePreview(sessionId, interactionId);
      if (!preview) throw appError('not_waiting', 'This question was already answered or the response stopped.');
      return preview;
    },
    'chat.editPreview': async ({ sessionId, callId }, ctx) => {
      await sessionFor(sessionId, ctx, 'chat.editPreview');
      const preview = await chat.editPreview(sessionId, callId);
      if (!preview) throw appError('not_found', 'That edit is not in this conversation.');
      return preview;
    },
    'sideChats.start': async ({ sessionId, question }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      if ((await sessions.getRow(sessionId))?.parentSessionId) throw appError('unsupported', 'Side chats start from a main session.');
      const started = await chat.startSideChat(sessionId, question);
      emitToUser(me(ctx).id, 'sideChats.changed', { sessionId });
      return started;
    },
    'sideChats.list': async ({ sessionId }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      return chat.sideChats(sessionId);
    },
    'tasks.output': async ({ sessionId, taskId, since }, ctx) => {
      await sessionFor(sessionId, ctx, 'tasks.output');
      return chat.tasks.output(sessionId, taskId, since).catch((e: unknown) => {
        throw appError('not_found', (e as Error).message);
      });
    },
    'tasks.stop': async ({ sessionId, taskId }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      await chat.tasks.stop(sessionId, taskId).catch((e: unknown) => {
        throw appError('not_found', (e as Error).message);
      });
      return { ok: true as const };
    },
    'tasks.clear': async ({ sessionId }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      chat.tasks.clearFinished(sessionId);
      return { ok: true as const };
    },
    'chat.goal': async ({ sessionId, goal }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      // A sub-agent's session works for its parent, whose goal it is.
      if ((await sessions.getRow(sessionId))?.parentSessionId) throw appError('unsupported', 'A goal is set in the conversation itself.');
      await chat.setGoal(sessionId, goal);
      return { ok: true as const };
    },
    'loops.start': async ({ sessionId, prompt, intervalMs }, ctx) => {
      const session = await sessionOrThrow(sessionId, ctx);
      // A sub-agent's session runs once, for its parent.
      if ((session.mode === 'chat' && !mergedChat({ mode: session.mode, temporary: session.temporary ?? null })) || (await sessions.getRow(sessionId))?.parentSessionId) throw appError('unsupported', 'Loops run in Code and Cowork sessions.');
      try {
        // At most LOOP_MAX_PER_SESSION in the session and LOOP_MAX_PER_USER of the person's.
        return chat.startLoop(sessionId, prompt, intervalMs, me(ctx).id);
      } catch (e) {
        if (e instanceof LoopLimitError) throw appError('limit', e.message);
        throw e;
      }
    },
    'account.clock': async ({ timeZone }, ctx) => {
      if (!isTimeZone(timeZone)) throw appError('invalid_request', 'Unknown time zone.');
      const userId = me(ctx).id;
      if (timeZones.get(userId) !== timeZone) {
        timeZones.set(userId, timeZone);
        await accounts.setTimeZone(userId, timeZone);
      }
      return { ok: true as const };
    },
    'scheduled.list': (_input, ctx) => scheduled.list(me(ctx).id),
    'scheduled.create': async ({ item, timeZone }, ctx) => {
      if (item.model) await refuseHiddenModel(item.model, me(ctx).id);
      return schedulable(() => scheduled.create(me(ctx).id, item, timeZone ?? zoneOf(ctx), null));
    },
    'scheduled.update': async ({ id, patch, paused, timeZone }, ctx) => {
      if (patch.model) await refuseHiddenModel(patch.model, me(ctx).id);
      return schedulable(() => scheduled.update(me(ctx).id, id, { ...patch, ...(paused !== undefined ? { paused } : {}) }, timeZone ?? zoneOf(ctx)));
    },
    'scheduled.remove': async ({ id }, ctx) => {
      await schedulable(() => scheduled.remove(me(ctx).id, id));
      return { ok: true as const };
    },
    'scheduled.run': async ({ id }, ctx) => {
      await schedulable(() => scheduled.runNow(me(ctx).id, id));
      return { ok: true as const };
    },
    'practice.list': (_input, ctx) => practice.list(me(ctx).id),
    'practice.add': async ({ cards }, ctx) => ({ added: await practice.add(me(ctx).id, cards) }),
    'practice.answer': async ({ id, right }, ctx) => {
      await practice.answer(me(ctx).id, id, right);
      return { ok: true as const };
    },
    'practice.remove': async ({ id }, ctx) => {
      await practice.remove(me(ctx).id, id);
      return { ok: true as const };
    },
    'push.key': async () => ({ key: push ? await push.publicKey() : null }),
    'push.subscribe': async (target, ctx) => {
      if (!push) throw appError('unsupported', 'This app notifies you itself.');
      await push.subscribe(me(ctx).id, ctx.connection().auth?.sessionId ?? null, target).catch((e: unknown) => {
        throw appError('invalid_request', e instanceof Error ? e.message : 'The subscription was refused.');
      });
      return { ok: true as const };
    },
    'push.unsubscribe': async ({ endpoint }, ctx) => {
      await push?.unsubscribe(me(ctx).id, endpoint);
      return { ok: true as const };
    },
    'push.test': async (_input, ctx) => ({ sent: (await push?.send(me(ctx).id, { id: newId(), title: 'Atelier', body: 'Notifications work on this device.', sessionId: null, mode: null })) ?? 0 }),
    'phones.register': async (phone, ctx) => {
      await phonePush.register(me(ctx).id, ctx.connection().auth?.sessionId ?? null, phone);
      return { ok: true as const };
    },
    'phones.unregister': async ({ token }, ctx) => {
      await phonePush.unregister(me(ctx).id, token);
      return { ok: true as const };
    },
    'phones.follow': async ({ conversation, token, sandbox, key }, ctx) => {
      await sessionOrThrow(conversation, ctx);
      // How it stands now, not when the phone asked.
      return { following: await liveProgress.follow(conversation, { token, sandbox, key, signIn: { id: ctx.connection().auth!.sessionId, userId: me(ctx).id } }, standing(await chat.snapshot(conversation))) };
    },
    'phones.test': async (_input, ctx) => ({ sent: await phonePush.send(me(ctx).id, { title: 'Atelier', body: 'Notifications work on this device.', sessionId: null, mode: null }) }),
    'drafts.list': async (_input, ctx) => followed.drafts(me(ctx).id),
    'drafts.save': async ({ origin, ...draft }, ctx) => {
      const saved = await followed.saveDraft(me(ctx).id, draft);
      emitToUser(me(ctx).id, 'drafts.changed', { ...saved, origin });
      return { at: saved.at };
    },
    'reading.get': async ({ conversation }, ctx) => ({ messageId: await followed.readTo(me(ctx).id, conversation) }),
    'reading.set': async ({ conversation, messageId }, ctx) => {
      await followed.markRead(me(ctx).id, conversation, messageId);
      return { ok: true as const };
    },
    'savedPrompts.list': async (_input, ctx) => followed.prompts(me(ctx).id),
    'savedPrompts.save': async ({ id, ...draft }, ctx) => {
      const saved = await followed.savePrompt(me(ctx).id, id ?? null, draft);
      if (!saved) throw id ? appError('not_found', 'That prompt was removed.') : appError('invalid_request', `You can keep ${MAX_SAVED_PROMPTS} prompts. Remove one first.`);
      emitToUser(me(ctx).id, 'savedPrompts.changed', await followed.prompts(me(ctx).id));
      return saved;
    },
    'savedPrompts.remove': async ({ id }, ctx) => {
      await followed.removePrompt(me(ctx).id, id);
      emitToUser(me(ctx).id, 'savedPrompts.changed', await followed.prompts(me(ctx).id));
      return { ok: true as const };
    },
    'loops.stop': async ({ sessionId, target }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      return { stopped: chat.stopLoops(sessionId, target) };
    },
    'checkpoints.list': async ({ sessionId }, ctx) => {
      await sessionFor(sessionId, ctx, 'checkpoints.list');
      return checkpointStore.list(sessionId);
    },
    'checkpoints.rewind': async ({ sessionId, messageId, files, conversation }, ctx) => {
      const session = await sessionOrThrow(sessionId, ctx);
      if (chat.isRunning(sessionId)) throw appError('busy', 'Stop the response before rewinding.');
      // Each file in its own folder: the session may have moved since.
      const restored = files
        ? await checkpointStore.rewind(sessionId, messageId, (id) => {
            const folder = id ?? session.workspaceId;
            if (!folder) throw appError('invalid_request', 'This session has no folder to restore files in.');
            return openWorkspace(ctx, folder);
          })
        : [];
      if (conversation) await chat.rewindTo(sessionId, messageId);
      return { restored, snapshot: await chat.snapshot(sessionId) };
    },
    'chat.compact': async ({ sessionId, focus }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      await chat.compact(sessionId, focus);
      return { ok: true as const };
    },
    'chat.contextBreakdown': async ({ sessionId }, ctx) => {
      await sessionFor(sessionId, ctx, 'chat.contextBreakdown');
      return { context: await chat.contextUsage(sessionId), usage: sessionUsage(db, sessionId) };
    },

    'server.updates': async ({ refresh }) => {
      const status = await serverUpdates?.status(refresh);
      return status ? { ...status, auto: autoUpdate?.snapshot() ?? null } : null;
    },
    'server.update': () =>
      serverUpdateErrors(async () => {
        if (!serverUpdates) throw appError('not_supported', 'This app updates itself: see Settings › System.');
        // The server restarts in a moment: from here until then no turn starts, and the apps say why. If it doesn't
        // restart (the updater fails) the hold ends again.
        autoUpdate?.adopt((await serverUpdates.status()).latest?.version ?? null);
        try {
          return await serverUpdates.update();
        } catch (e) {
          autoUpdate?.abandon();
          throw e;
        }
      }),
    'instructions.get': async () => ({ content: (await fs.read(join(platform.configDir, 'AGENTS.md'))) ?? '' }),
    'instructions.set': async ({ content }) => {
      await fs.write(join(platform.configDir, 'AGENTS.md'), content);
      return { ok: true as const };
    },

    'skills.list': async ({ workspaceId }, ctx) => {
      const [{ skills, home }, installed] = await Promise.all([extensionsFor(me(ctx).id, workspaceId ?? null, callerDevice(ctx, 'home')), installedSkills(skillTarget())]);
      return skills.map((s) => ({
        name: s.name,
        description: s.description,
        scope: s.scope,
        manualOnly: s.disableModelInvocation,
        warnings: s.warnings,
        installed: s.scope === 'global' && s.location === 'host' && installed[s.name] ? { source: installed[s.name]!.source, sha: installed[s.name]!.sha, installedAt: installed[s.name]!.installedAt } : null,
        ...(s.location === 'home' && home?.device ? { device: home.device.name } : {}),
      }));
    },
    'skills.install': ({ source, replace }) => installErrors(async () => ({ installed: await installSkills(source, skillTarget(), httpFetch, replace) })),
    'skills.uninstall': ({ name }) => installErrors(async () => (await uninstallSkill(name, skillTarget()), { ok: true as const })),
    'plugins.list': async (_input, ctx) => {
      // The desktop asking lends its Claude Code plugins on a server.
      const home = await homeFor(me(ctx).id, null, callerDevice(ctx, 'home'));
      const plugins = await installedPlugins(me(ctx).id, home);
      const summary = async (p: Plugin, there: HomeSource | null) => {
        const own = (kind: 'skills' | 'commands' | 'agents') => pluginSources([{ ...p, enabled: true }], kind, there?.fs, there?.location);
        const [skills, commands, agents] = await Promise.all([discoverSkills(own('skills')), discoverCommands(own('commands')), discoverAgents(own('agents'))]);
        const names = (items: { name: string }[]) => items.map((i) => i.name);
        const device = there?.device?.name;
        return { id: p.id, name: p.name, description: p.description, version: p.version, source: p.source, enabled: p.enabled, skills: names(skills), commands: names(commands), agents: names(agents), ...(device ? { device } : {}) };
      };
      return Promise.all([...plugins.own.map((p) => summary(p, null)), ...plugins.home.map((p) => summary(p, home))]);
    },
    'usage.summary': ({ days, timezoneOffset, everyone }, ctx) => {
      if (everyone && me(ctx).role !== 'admin') throw appError('forbidden', 'Only admins can see everyone’s usage.');
      return usageSummary(db, { userId: everyone ? null : me(ctx).id, days, timezoneOffset });
    },
    'limits.mine': (_input, ctx) => limits.status(me(ctx).id),
    'limits.everyone': async () =>
      Promise.all(
        (await accounts.list())
          .filter((u) => u.role !== 'pending')
          .map(async (u) => ({ id: u.id, username: u.username, name: u.name, disabled: u.disabled, status: await limits.status(u.id), own: u.limits ?? {} })),
      ),
    'stats.summary': ({ mode, days, timezoneOffset }, ctx) => statsSummary(db, { userId: me(ctx).id, mode, days: days ?? null, timezoneOffset }),
    'privacy.export': async (_input, ctx) => {
      // Written to disk as it is made: a person's pictures and documents are not held in memory together.
      const blob = await blobs.putStream(exportStream(db, blobs, me(ctx).id), 'application/zip');
      // The export holds everything the person has and nothing refers to it: only they may download it.
      blobAccess.grant(me(ctx).id, blob.sha256);
      return { sha256: blob.sha256, name: `${APP.dirName.replace(/^\./, '')}-export-${new Date().toISOString().slice(0, 10)}.zip` };
    },
    'privacy.deleteConversations': async (_input, ctx) => {
      const ids = await conversationIds(db, me(ctx).id);
      await removeConversations(me(ctx).id, ids);
      await collectUnusedBlobs(db, blobs);
      return { deleted: ids.length };
    },
    'plugins.browse': ({ repo }) => installErrors(() => browseMarketplace(repo, httpFetch)),
    'plugins.install': ({ repo, plugin }) =>
      installErrors(async () => {
        const id = await installPlugin(repo, plugin, pluginTarget, httpFetch);
        const marketplace = id.slice(id.indexOf('@') + 1);
        await settings.set('global', ['extraKnownMarketplaces', marketplace], { source: { source: 'github', repo: repo.replace(/^https:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '') } });
        return { id };
      }),
    'plugins.uninstall': ({ id }) => installErrors(async () => (await uninstallPlugin(id, pluginTarget), { ok: true as const })),
    'plugins.setEnabled': async ({ id, enabled }) => {
      await settings.set('global', ['enabledPlugins', id], enabled);
      return { ok: true as const };
    },
    'slash.list': async ({ workspaceId }, ctx) => {
      const { skills, commands } = await extensionsFor(me(ctx).id, workspaceId ?? null);
      return [
        ...skills.filter((s) => s.userInvocable).map((s) => ({ name: s.name, description: s.description, kind: 'skill' as const, ...(s.argumentHint ? { argumentHint: s.argumentHint } : {}) })),
        ...commands.filter((c) => !skills.some((s) => s.name === c.name)).map((c) => ({ name: c.name, description: c.description, kind: 'command' as const, ...(c.argumentHint ? { argumentHint: c.argumentHint } : {}) })),
      ];
    },

    'workspaces.list': (_input, ctx) => workspaceManager.list(me(ctx).id),
    'workspaces.addLocal': async ({ path }, ctx) => {
      try {
        const added = await workspaceManager.addLocal(me(ctx).id, path, ctx.connection().deviceId);
        emitToUser(me(ctx).id, 'workspaces.changed', await workspaceManager.list(me(ctx).id));
        return added;
      } catch (e) {
        if (e instanceof WorkspaceError) throw appError('workspace_unavailable', e.message);
        throw e;
      }
    },
    'workspaces.addCodespace': ({ name, trust }, ctx) =>
      githubOp(async () => {
        const codespace = (await codespaces.list(me(ctx).id)).find((c) => c.name === name);
        if (!codespace) throw new GitHubError('That codespace no longer exists.');
        return addCodespaceFolder(me(ctx).id, codespace, trust === true);
      }),
    'workspaces.trust': async ({ id }, ctx) => {
      try {
        const trusted = await workspaceManager.trust(me(ctx).id, id);
        emitToUser(me(ctx).id, 'workspaces.changed', await workspaceManager.list(me(ctx).id));
        return trusted;
      } catch (e) {
        if (e instanceof WorkspaceError) throw appError('not_found', e.message);
        throw e;
      }
    },
    'codespaces.open': ({ repo, ref, trust }, ctx) =>
      githubOp(async () => addCodespaceFolder(me(ctx).id, await codespaces.open(me(ctx).id, { repo, ...(ref ? { ref } : {}) }), trust === true)),
    'github.repos': (_input, ctx) => githubOp(() => codespaces.repos(me(ctx).id)),
    'search.status': () => search.status(),
    // Remote clients use device codes: localhost callbacks would reach the client's machine, not this backend.
    'chatgpt.status': () => chatgpt.status(),
    'chatgpt.signIn': async () => {
      try {
        return await (platform.surface === 'desktop' ? chatgpt.signIn() : chatgpt.signInDevice());
      } catch (e) {
        throw appError('chatgpt_sign_in_failed', e instanceof Error ? e.message : 'The sign-in could not start.');
      }
    },
    'chatgpt.cancel': async () => (chatgpt?.cancel(), { ok: true as const }),
    'chatgpt.signOut': async () => {
      await chatgpt?.signOut();
      // What was listed under the subscription goes with the sign-in.
      void registry.syncWithSettings().catch(() => undefined);
      return { ok: true as const };
    },
    // GitHub Copilot: the device flow polls in the backend (providers/copilot-auth.ts).
    'providers.planUsage': ({ id }) => registry.planUsage(id),
    'copilot.status': () => copilot.status(),
    'copilot.signIn': async () => {
      try {
        return await copilot.signIn();
      } catch (e) {
        throw appError('copilot_sign_in_failed', e instanceof Error ? e.message : 'The sign-in could not start.');
      }
    },
    'copilot.cancel': async () => (copilot.cancel(), { ok: true as const }),
    'copilot.signOut': async () => {
      await copilot.signOut();
      void registry.syncWithSettings().catch(() => undefined);
      return { ok: true as const };
    },
    'shares.list': () => shareHost.list(),
    'shares.create': async (input) => {
      try {
        return await shareHost.create(input);
      } catch (e) {
        throw appError('share_failed', e instanceof Error ? e.message : 'The share could not be made.');
      }
    },
    'shares.revoke': async ({ id }) => (await shareHost.revoke(id), { ok: true as const }),
    'shares.forget': async ({ id }) => (await shareHost.forget(id), { ok: true as const }),
    'shares.redeem': async ({ code }) => {
      let record: SharedLinkRecord;
      try {
        record = await redeemShareCode(code, { relayUrl: coopRelayUrl(), join: joinShare, name: sharedName(), version: APP.version });
      } catch (e) {
        throw appError('share_failed', e instanceof Error ? e.message : 'The code could not be redeemed.');
      }
      const id = `shared-${newShareId().slice(0, 8)}`;
      await secrets.set({ id: sharedRecordId(id), label: `Shared provider: ${record.share.provider}`, kind: 'token', value: JSON.stringify(record) });
      sharedLinks.delete(id);
      return registry.save({ id, type: 'shared', name: `${record.share.provider} (from ${record.share.sharer})`.slice(0, 120), baseUrl: 'atelier-share://relay', headers: {}, enabled: true });
    },
    'shares.received': async ({ providerId }) => {
      const link = await sharedLink(providerId);
      return link ? { terms: link.terms.share, ...(link.terms.ended ? { ended: link.terms.ended } : {}) } : null;
    },
    // Claude Plan: Claude Code's own install and sign-in (claude-code/service.ts). Everyone signs in for themselves.
    'claudeCode.status': async (_input, ctx) => claudeCodeStatus(me(ctx).id),
    'claudeCode.install': async ({ update }, ctx) => {
      if (!isAdmin(ctx.connection())) throw appError('forbidden', 'Only an admin can install Claude Code on this server.');
      claudeCode.install(update);
      return claudeCodeStatus(me(ctx).id);
    },
    'claudeCode.signIn': async (_input, ctx) => {
      try {
        await claudeCode.signIn(me(ctx).id);
      } catch (e) {
        throw appError('claude_sign_in_failed', e instanceof Error ? e.message : 'The sign-in could not start.');
      }
      return claudeCodeStatus(me(ctx).id);
    },
    'claudeCode.submitCode': async ({ code }, ctx) => {
      try {
        claudeCode.submitCode(me(ctx).id, code);
      } catch (e) {
        throw appError('claude_sign_in_failed', e instanceof Error ? e.message : 'The code could not be passed on.');
      }
      return { ok: true as const };
    },
    'claudeCode.cancel': async (_input, ctx) => (claudeCode.cancelSignIn(me(ctx).id), { ok: true as const }),
    'claudeCode.signOut': async (_input, ctx) => {
      await claudeCode.signOut(me(ctx).id);
      return { ok: true as const };
    },
    'openrouter.connect': async (draft, ctx) => {
      const c = ctx.connection();
      try {
        // A browser's callback must carry the same person's cookie; a desktop app's system browser has none.
        return { url: await openrouter.start(draft, { userId: me(ctx).id, browser: c.client.clientKind === 'web', origin: c.origin }) };
      } catch (e) {
        throw appError('openrouter_connect_failed', e instanceof Error ? e.message : 'Connecting could not start.');
      }
    },
    'openrouter.status': async () => openrouter.status(),
    'openrouter.cancel': async () => (openrouter.cancel(), { ok: true as const }),
    'search.test': async (_input, ctx) => {
      try {
        const { engine, ms, results } = await search.test(ctx.signal);
        return { engine, ms, results: results.map((r) => ({ title: r.title, url: r.url })) };
      } catch (e) {
        throw appError('search_failed', e instanceof Error ? e.message : 'The search failed.');
      }
    },
    'github.status': (_input, ctx) => github.status(me(ctx).id),
    'github.connectToken': ({ token }, ctx) => githubOp(() => github.connectToken(me(ctx).id, token)),
    'github.deviceStart': (_input, ctx) => githubOp(() => github.deviceStart(me(ctx).id)),
    'github.devicePoll': ({ flowId }, ctx) => githubOp(() => github.devicePoll(me(ctx).id, flowId)),
    'github.disconnect': async (_input, ctx) => (await github.disconnect(me(ctx).id), { ok: true as const }),
    'codespaces.list': (_input, ctx) => githubOp(() => codespaces.list(me(ctx).id)),
    'codespaces.machines': ({ repo, ref }, ctx) => githubOp(() => codespaces.machines(me(ctx).id, repo, ref)),
    'codespaces.create': (input, ctx) => githubOp(() => codespaces.create(me(ctx).id, input)),
    'codespaces.start': ({ name }, ctx) => githubOp(async () => (await codespaces.start(me(ctx).id, name), { ok: true as const })),
    'codespaces.stop': ({ name }, ctx) => githubOp(async () => (await codespaces.stop(me(ctx).id, name), { ok: true as const })),
    'codespaces.delete': ({ name }, ctx) => githubOp(async () => (await codespaces.remove(me(ctx).id, name), { ok: true as const })),
    // SSH hosts are the desktop's: its own backend reads ~/.ssh/config, a server asks the person's desktop for its list.
    // The server's own ~/.ssh/config is nobody else's business.
    'workspaces.sshHosts': async (_input, ctx) => {
      if (platform.surface === 'desktop') return sshConfigHosts();
      const deviceId = callerDevice(ctx, 'ssh');
      if (!deviceId) return [];
      return links
        .request(me(ctx).id, deviceId, { op: 'ssh.hosts' })
        .then((v) => z.array(z.string()).parse(v))
        .catch(() => []);
    },
    'ssh.list': async (_input, ctx) => sshViews(me(ctx).id),
    'ssh.save': async (input, ctx) => {
      const userId = me(ctx).id;
      if (platform.surface !== 'desktop' && !callerDevice(ctx, 'ssh')) throw appError('forbidden', 'SSH connections are managed in the desktop app.');
      const { id, ...fields } = input;
      const list = (await prefs.get(userId)).ssh.connections;
      if (list.some((c) => c.id !== id && c.host.toLowerCase() === fields.host.toLowerCase())) throw appError('conflict', `${fields.host} is already one of your connections.`);
      const saved = { id: id && list.some((c) => c.id === id) ? id : newId(), ...fields };
      await prefs.set(userId, ['ssh', 'connections'], [...list.filter((c) => c.id !== saved.id), saved]);
      sshAccess.forget(userId);
      emitToUser(userId, 'prefs.changed', await prefs.get(userId));
      return (await sshViews(userId)).find((c) => c.id === saved.id)!;
    },
    'ssh.remove': async ({ id }, ctx) => {
      const userId = me(ctx).id;
      const list = (await prefs.get(userId)).ssh.connections;
      await prefs.set(userId, ['ssh', 'connections'], list.filter((c) => c.id !== id));
      await secrets.delete(sshSecretId(userId, id));
      sshAccess.forget(userId);
      emitToUser(userId, 'prefs.changed', await prefs.get(userId));
      return { ok: true as const };
    },
    'ssh.forgetPassword': async ({ id }, ctx) => {
      await secrets.delete(sshSecretId(me(ctx).id, id));
      sshAccess.forget(me(ctx).id);
      return { ok: true as const };
    },
    'ssh.test': async (input, ctx) => {
      const deviceId = callerDevice(ctx, 'ssh');
      if (platform.surface !== 'desktop' && !deviceId) throw appError('forbidden', 'SSH connections are managed in the desktop app.');
      const { id, ...fields } = input;
      return sshAccess.test(me(ctx).id, { ...fields, ...(id ? { id } : {}) }, deviceId ?? undefined);
    },
    'ssh.browse': async ({ host, path }, ctx) =>
      workspaceManager.browseRemote(me(ctx).id, host, path, callerDevice(ctx, 'ssh')).catch((e: unknown) => {
        throw e instanceof WorkspaceError || e instanceof SshError ? appError('workspace_unavailable', e.message) : e;
      }),
    'ssh.mkdir': async ({ host, parent, name }, ctx) =>
      workspaceManager.createRemoteFolder(me(ctx).id, host, parent, name, callerDevice(ctx, 'ssh')).then(
        (path) => ({ path }),
        (e: unknown) => {
          throw e instanceof WorkspaceError || e instanceof SshError ? appError('workspace_unavailable', e.message) : e;
        },
      ),
    'ssh.answer': async (answer, ctx) => {
      const waiting = sshWaiting.get(answer.id);
      if (!waiting || waiting.userId !== me(ctx).id) throw appError('not_waiting', 'That question was already answered.');
      sshWaiting.delete(answer.id);
      waiting.resolve(answer);
      // The question showed in all their windows: it goes away in the others too.
      emitToUser(waiting.userId, 'ssh.promptClosed', { id: answer.id });
      return { ok: true as const };
    },
    'workspaces.addSsh': async ({ host, path }, ctx) => {
      try {
        const added = await workspaceManager.addSsh(me(ctx).id, host, path, callerDevice(ctx, 'ssh'));
        emitToUser(me(ctx).id, 'workspaces.changed', await workspaceManager.list(me(ctx).id));
        return added;
      } catch (e) {
        if (e instanceof WorkspaceError || e instanceof SshError) throw appError('workspace_unavailable', e.message);
        throw e;
      }
    },
    'workspaces.remove': async ({ id }, ctx) => {
      await workspaceManager.remove(me(ctx).id, id);
      emitToUser(me(ctx).id, 'workspaces.changed', await workspaceManager.list(me(ctx).id));
      return { ok: true as const };
    },
    'workspaces.files': async ({ workspaceId, dir }, ctx) => listDir(await openWorkspace(ctx, workspaceId), dir),
    'workspaces.findFiles': async ({ workspaceId, query }, ctx) => findFiles(await openWorkspace(ctx, workspaceId), query),
    'workspaces.readFile': async ({ workspaceId, path }, ctx) => readWorkspaceFile(await openWorkspace(ctx, workspaceId), path),
    'workspaces.fileBytes': async ({ workspaceId, path }, ctx) =>
      fileBytes(await openWorkspace(ctx, workspaceId), path).catch((e: unknown) => {
        throw e instanceof FileBytesError ? appError('file_unavailable', e.message) : e;
      }),
    'workspaces.pdfPages': async ({ workspaceId, path, pages }, ctx) => {
      const { dataBase64 } = await fileBytes(await openWorkspace(ctx, workspaceId), path).catch((e: unknown) => {
        throw e instanceof FileBytesError ? appError('file_unavailable', e.message) : e;
      });
      const wanted = pages ? parsePageList(pages) : undefined;
      if (wanted === null) throw appError('invalid_request', `"${pages}" isn't a page list.`);
      const drawn = await renderPdfPages(Buffer.from(dataBase64, 'base64'), wanted).catch(() => {
        throw appError('file_unavailable', `${path} can't be shown: it isn't a PDF that opens.`);
      });
      return { total: drawn.total, pages: drawn.pages.map((p) => ({ number: p.number, dataBase64: Buffer.from(p.png).toString('base64') })) };
    },
    'workspaces.gitStatus': async ({ workspaceId }, ctx) => gitStatus(await openWorkspace(ctx, workspaceId)),
    'workspaces.diff': async ({ workspaceId, path, compare = 'head', sessionId }, ctx) => {
      // A co-op guest sees the session's own changes, read through the host's folder, and nothing else of it.
      if (sessionId) {
        const { summary, as } = await sessionFor(sessionId, ctx, 'workspaces.diff');
        if (as && as.role !== 'host') {
          const owner = (await sessions.getRow(sessionId))?.userId;
          if (compare !== 'session' || summary.workspaceId !== workspaceId || !owner) throw appError('forbidden', 'Guests see the changes this session made.');
          const hostWs = await workspaceManager.open(owner, workspaceId).catch((e: unknown) => {
            throw e instanceof WorkspaceError ? appError('workspace_unavailable', e.message) : e;
          });
          return sessionDiff(hostWs, await checkpointStore.firstVersions(sessionId, hostWs.id), path);
        }
      }
      const ws = await openWorkspace(ctx, workspaceId);
      if (compare !== 'session') return gitDiff(ws, path, compare);
      if (!sessionId) throw appError('invalid_request', 'Say which session’s changes to show.');
      await sessionOrThrow(sessionId, ctx);
      return sessionDiff(ws, await checkpointStore.firstVersions(sessionId, ws.id), path);
    },
    'workspaces.grep': async ({ workspaceId, query }, ctx) => grepFiles(await openWorkspace(ctx, workspaceId), query),
    'git.branches': ({ workspaceId }, ctx) => gitOp(ctx, workspaceId, (ws) => git.branches(ws)),
    'git.checkout': ({ workspaceId, branch, create }, ctx) => gitOp(ctx, workspaceId, async (ws) => (await git.checkout(ws, branch, create), { ok: true as const })),
    'git.stage': ({ workspaceId, paths, staged }, ctx) => gitOp(ctx, workspaceId, async (ws) => (await git.stage(ws, paths, staged), { ok: true as const })),
    'git.commit': ({ workspaceId, message }, ctx) =>
      gitOp(ctx, workspaceId, async (ws) => {
        const { authorName, authorEmail } = (await prefs.get(me(ctx).id)).git;
        return { commit: await git.commit(ws, message, { name: authorName, email: authorEmail }) };
      }),
    'git.revertHunk': ({ workspaceId, patch }, ctx) => gitOp(ctx, workspaceId, async (ws) => (await git.revertPatch(ws, patch), { ok: true as const })),
    'git.push': ({ workspaceId }, ctx) => gitOp(ctx, workspaceId, async (ws) => (await git.push(ws), { ok: true as const })),
    'git.pullRequest': ({ workspaceId, title, body, base }, ctx) =>
      gitOp(ctx, workspaceId, async (ws) => ({ url: await git.createPullRequest(ws, { title, body, ...(base ? { base } : {}) }) })),
    'terminals.open': async ({ workspaceId, cols, rows, dir, pane }, ctx) => {
      if (pane) await sessionOrThrow(pane.sessionId, ctx);
      return { terminalId: await terminals.open(ctx.connection(), me(ctx).id, await openWorkspace(ctx, workspaceId), { cols, rows }, dir, pane) };
    },
    'terminals.watch': ({ terminalId, command, title }, ctx) => {
      terminals.watch(ctx.connection(), terminalId, command, title);
      return { ok: true as const };
    },
    'terminals.attach': ({ terminalId, since }, ctx) => {
      try {
        return terminals.attach(ctx.connection(), me(ctx).id, terminalId, since);
      } catch (e) {
        throw appError('not_found', (e as Error).message);
      }
    },
    'terminals.write': async ({ terminalId, data }, ctx) => {
      await terminals.write(ctx.connection(), terminalId, data);
      return { ok: true as const };
    },
    'terminals.status': ({ terminalId }, ctx) => terminals.statusFor(ctx.connection(), terminalId),
    'terminals.resize': async ({ terminalId, cols, rows }, ctx) => {
      await terminals.resize(ctx.connection(), terminalId, cols, rows);
      return { ok: true as const };
    },
    // Reading pages turned off by the admin covers this too: then a link shows what the conversation knows.
    'links.card': async ({ url }) => ({ card: settings.effective.capabilities.webFetch ? await linkCards.card(url) : null }),
    'maps.tile': async ({ z, x, y }) => ({ dataBase64: await maps.tile(z, x, y) }),
    'panes.able': (_input, ctx) => {
      ctx.connection().panes = true;
      return { ok: true as const };
    },
    'panes.ready': async ({ sessionId, ready }, ctx) => {
      await sessionOrThrow(sessionId, ctx);
      const connection = ctx.connection();
      if (ready) {
        paneWindows.set(sessionId, connection);
        panesSeen.add(sessionId);
      } else if (paneWindows.get(sessionId) === connection) paneWindows.delete(sessionId);
      return { ok: true };
    },
    'panes.answer': async ({ askId, answer }, ctx) => {
      const waiting = paneAsks.get(askId);
      // Only the window that was asked; a late answer is dropped.
      if (waiting?.connection === ctx.connection()) waiting.resolve(answer);
      return { ok: true };
    },
    'terminals.close': async ({ terminalId }, ctx) => {
      await terminals.close(ctx.connection(), terminalId);
      return { ok: true as const };
    },

    'files.upload': async ({ name, mime, dataBase64, sessionId }, ctx) => {
      if (sessionId) await sessionFor(sessionId, ctx, 'files.upload');
      return files.upload({ name, mime, bytes: new Uint8Array(Buffer.from(dataBase64, 'base64')), kind: 'upload', userId: me(ctx).id, sessionId: sessionId ?? null });
    },
    'files.get': async ({ id }, ctx) => {
      const row = await fileOrThrow(id, ctx);
      return { id: row.id, name: row.name, mime: row.mime, size: row.size, blob: row.blob, kind: row.kind, tokens: row.tokens, createdAt: row.createdAt };
    },
    'files.extractText': async ({ id }, ctx) => {
      const row = await fileOrThrow(id, ctx);
      if (!canExtractText(row.mime)) throw appError('unsupported', 'This file type has no text to extract.');
      return files.text(row, 200_000);
    },

    'projects.list': (_input, ctx) => projects.list(me(ctx).id),
    'projects.get': async ({ id }, ctx) => {
      await projectOrThrow(id, ctx);
      return { ...(await projects.get(id))!, files: await files.forProject(id) };
    },
    'projects.create': async (input, ctx) => {
      const p = await projects.create({ ...input, userId: me(ctx).id });
      emitToUser(me(ctx).id, 'projects.changed', {});
      return p;
    },
    'projects.update': async ({ id, ...patch }, ctx) => {
      await projectOrThrow(id, ctx);
      const p = await projects.update(id, patch);
      emitToUser(me(ctx).id, 'projects.changed', {});
      return p;
    },
    'projects.delete': async ({ id }, ctx) => {
      await projectOrThrow(id, ctx);
      const inIt = await sessions.list({ userId: me(ctx).id, projectId: id, archived: 'all', limit: 10_000 });
      await projects.delete(id);
      emitToUser(me(ctx).id, 'projects.changed', {});
      // Its chats leave it (the database clears their project): their windows hear it, as their memory does.
      for (const { id: sessionId } of inIt) {
        const summary = await sessions.get(sessionId);
        if (summary) emitToUser(me(ctx).id, 'sessions.changed', summary);
      }
      emitToUser(me(ctx).id, 'memory.changed', {});
      return { ok: true as const };
    },
    'projects.addFile': async ({ projectId, fileId }, ctx) => {
      await projectOrThrow(projectId, ctx);
      await fileOrThrow(fileId, ctx);
      const ref = await files.attachToProject(fileId, projectId);
      await projects.touch(projectId);
      emitToUser(me(ctx).id, 'projects.changed', {});
      return ref;
    },
    'projects.removeFile': async ({ projectId, fileId }, ctx) => {
      await projectOrThrow(projectId, ctx);
      await files.removeFromProject(projectId, fileId);
      emitToUser(me(ctx).id, 'projects.changed', {});
      return { ok: true as const };
    },

    'mcp.status': async (_input, ctx) => [...mcpStatusFor(ctx.connection(), mcp.status()), ...(platform.surface === 'web' ? await personal.status(me(ctx).id) : [])],
    'mcp.test': async ({ name }) => {
      const status = await mcp.test(name);
      if (!status) throw appError('not_found', `There is no connector named ${name}.`);
      return status;
    },
    'mcp.logs': ({ name }) => {
      const lines = mcp.logs(name);
      if (!lines) throw appError('not_found', `There is no connector named ${name}.`);
      return { lines };
    },
    'mcp.signIn': ({ name }, ctx) =>
      signInError(async () => {
        const c = ctx.connection();
        // A browser's callback must carry the same person's cookie; a desktop app's system browser has none.
        return { url: await mcp.signIn(name, { userId: me(ctx).id, browser: c.client.clientKind === 'web', origin: c.origin }) };
      }),
    'mcp.cancelSignIn': ({ name }) => (mcp.cancelSignIn(name), { ok: true as const }),
    'mcp.signOut': async ({ name }) => (await mcp.signOut(name), { ok: true as const }),
    'developer.requests': () => inspector.list(),
    'developer.clearRequests': () => (inspector.clear(), { ok: true as const }),
    'developer.reload': () => {
      mcp.restart();
      for (const c of connections) if (c.auth) c.rpc.emit('extensions.changed', {});
      return { ok: true as const };
    },
    'mcp.import': async (_input, ctx) => {
      if (platform.surface !== 'desktop') throw appError('unsupported', 'Importing from Claude Code works in the desktop app, where its settings live.');
      // Shared project servers come from `.mcp.json` in the folders this person opened on this computer.
      const folders = (await workspaceManager.list(me(ctx).id)).filter((w) => w.kind === 'local' && !w.deviceId).map((w) => w.root);
      return importClaudeCode(homedir(), folders);
    },

    // A person's own connectors (on a server): theirs to add, change and sign in; their values never come back.
    'connectors.list': (_input, ctx) => (platform.surface === 'web' ? personal.list(me(ctx).id) : []),
    'connectors.save': (input, ctx) => connectorOp(() => personal.save(me(ctx).id, input)),
    'connectors.remove': ({ id }, ctx) => connectorOp(async () => (await personal.remove(me(ctx).id, id), { ok: true as const })),
    'connectors.test': ({ id }, ctx) => connectorOp(() => personal.test(me(ctx).id, id)),
    'connectors.logs': ({ id }, ctx) => connectorOp(async () => ({ lines: await personal.logs(me(ctx).id, id) })),
    'connectors.signIn': ({ id }, ctx) =>
      connectorOp(() =>
        signInError(async () => {
          const c = ctx.connection();
          return { url: await personal.signIn(me(ctx).id, id, { userId: me(ctx).id, browser: c.client.clientKind === 'web', origin: c.origin }) };
        }),
      ),
    'connectors.import': (_input, ctx) =>
      connectorOp(async () => {
        // Claude Code's settings are on the person's computer: the desktop asking reads them there.
        const deviceId = callerDevice(ctx, 'mcp');
        if (!deviceId) throw appError('unsupported', 'Import from Claude Code in the desktop app on the computer that has it.');
        const found = await links.request(me(ctx).id, deviceId, { op: 'mcp.import' }).catch((e: unknown) => {
          throw e instanceof DeviceLinkError ? appError(e.code === 'refused' ? 'forbidden' : 'unsupported', e.message) : e;
        });
        return McpImportList.parse(found);
      }),

    'artifacts.list': async ({ sessionId }, ctx) => {
      await sessionFor(sessionId, ctx, 'artifacts.list');
      return artifacts.list(sessionId);
    },
    'artifacts.get': async ({ id, version }, ctx) => {
      const a = await artifacts.get(id, version);
      if (!a) throw appError('not_found', 'Artifact not found.');
      await sessionOrThrow(a.summary.sessionId, ctx);
      return { ...a.summary, content: a.content };
    },
    'artifacts.setState': async ({ id, version, state, initial }, ctx) => {
      const a = await artifacts.get(id, version);
      if (!a) throw appError('not_found', 'Artifact not found.');
      await sessionOrThrow(a.summary.sessionId, ctx);
      try {
        JSON.parse(state);
      } catch {
        throw appError('invalid_request', 'The state must be JSON.');
      }
      artifacts.setState(id, a.summary.sessionId, version, state, initial);
      return { ok: true };
    },
    'widgets.list': (_input, ctx) => widgets.list(me(ctx).id),
    'widgets.sync': (input, ctx) => ofWidget(input.id, ctx, (userId) => widgets.sync(userId, input)),
    'widgets.fetch': (input, ctx) => ofWidget(input.id, ctx, (userId) => widgets.fetch(userId, input, (sessionId, url) => chat.readsFreely(sessionId, url))),
    'widgets.ask': ({ id, prompt, system }, ctx) => ofWidget(id, ctx, async (userId) => ({ text: await widgets.ask(userId, id, prompt, system) })),
    'artifacts.listAll': (page, ctx) => artifacts.listForUser(me(ctx).id, page),

    'memory.list': async (_input, ctx) => ({ entries: await memory.repo.list(me(ctx).id) }),
    'memory.get': async ({ id }, ctx) => {
      const entry = await memory.repo.get(me(ctx).id, id);
      if (!entry) throw appError('not_found', 'That memory no longer exists.');
      return entry;
    },
    'memory.delete': async ({ id }, ctx) => {
      const userId = me(ctx).id;
      if (!(await memory.repo.delete(userId, id))) throw appError('not_found', 'That memory no longer exists.');
      emitToUser(userId, 'memory.changed', {});
      return { ok: true as const };
    },
    'memory.instruct': ({ text, entryId, section, model }, ctx) =>
      memoryErrors(async () => ({ changes: await memory.instruct(me(ctx).id, text, { ...(entryId ? { entryId } : {}), ...(section ? { section } : {}) }, model ? { model } : {}) })),
    'memory.update': ({ id, section, ...patch }, ctx) => memoryErrors(() => memory.edit(me(ctx).id, { ...(id ? { id } : {}), ...(section ? { section } : {}) }, patch)),
    'memory.import': ({ text, model }, ctx) => memoryErrors(async () => ({ changes: await memory.import(me(ctx).id, text, model ? { model } : {}) })),

    'dictation.status': (_input, ctx) => dictation.status(me(ctx).role === 'admin'),
    'dictation.prepare': (_input, ctx) => dictation.prepare(me(ctx).role === 'admin'),
    'dictation.start': (input, ctx) => {
      const connection = ctx.connection();
      return dictationErrors(() => dictation.start(connection, me(ctx).id, input, (update) => connection.rpc.emit('dictation.update', update)));
    },
    'dictation.audio': ({ id, seq, pcm }, ctx) =>
      dictationErrors(() => {
        dictation.audio(ctx.connection(), id, seq, new Uint8Array(Buffer.from(pcm, 'base64')));
        return { ok: true as const };
      }),
    'dictation.stop': ({ id }, ctx) => dictationErrors(() => dictation.stop(ctx.connection(), id)),
    'dictation.cancel': ({ id }, ctx) => {
      dictation.cancel(ctx.connection(), id);
      return { ok: true as const };
    },

    'decisions.status': (_input, ctx) => decisions.status(me(ctx).role === 'admin'),
    'decisions.decide': (input, ctx) => decisionErrors(() => decisions.decide(input, { admin: me(ctx).role === 'admin', priority: 'foreground', signal: ctx.signal })),
    'decisions.testService': async (draft) => {
      const { config, key } = await decisionServiceFrom(draft);
      return decisions.testService(config, key);
    },
    'decisions.saveService': async (draft) => {
      const { config } = await decisionServiceFrom(draft);
      let apiKey = config.apiKey;
      if (draft.apiKey) apiKey = `\${secret:${await secrets.set({ id: `decision-${config.id}`, label: `${config.name} key`, kind: 'api_key', value: draft.apiKey })}}`;
      const saved = { ...config, ...(apiKey ? { apiKey } : {}) };
      const all = settings.effective.decisions.services;
      const next = all.some((s) => s.id === saved.id) ? all.map((s) => (s.id === saved.id ? saved : s)) : [...all, saved];
      await writeSettings(() => settings.set('global', ['decisions', 'services'], next));
      decisions.changed();
      return decisions.status(true);
    },
    'decisions.removeService': async ({ id }) => {
      const all = settings.effective.decisions.services;
      const gone = all.find((s) => s.id === id);
      if (!gone) throw appError('not_found', 'That decision service is gone.');
      await writeSettings(() => settings.set('global', ['decisions', 'services'], all.filter((s) => s.id !== id)));
      // A choice of one of its models goes back to the automatic one.
      if (settings.effective.decisions.source?.startsWith(`service:${id}:`)) await writeSettings(() => settings.reset('global', ['decisions', 'source']));
      // Its own key goes with it; a key it shared with something else stays.
      if (gone.apiKey === `\${secret:decision-${id}}` && !(secretUsage().get(`decision-${id}`) ?? []).length) await secrets.delete(`decision-${id}`).catch(() => undefined);
      decisions.changed();
      return decisions.status(true);
    },
    'decisions.resetComparison': () => {
      decisions.resetComparison();
      return decisions.status(true);
    },
  };

  /** What an activity log rule may look at (audit-rules.ts). */
  const auditEnv: AuditEnv = {
    settings: () => settings.effective,
    user: (id) => accounts.get(id).catch(() => null),
    secretIds: async () => new Set((await secrets.list(() => [])).map((s) => s.id)),
  };
  /**
   * Writes the activity log entry for an admin call that succeeded. Everything here is allowed to fail: the call has
   * already done its work, and a log that can't be written must never turn that into an error.
   */
  const audited = (method: string, input: unknown, ctx: Ctx, before: unknown, result: unknown) => {
    try {
      const entry = auditEntry(method);
      const user = ctx.connection().auth?.user;
      if (!entry || isSkip(entry) || !user) return;
      const drafts = (entry.describe as (call: unknown) => unknown)({ input, result, before, env: auditEnv });
      if (drafts) audit.record({ actorId: user.id, actor: user.username, ip: ctx.connection().client.ip ?? null }, drafts as never);
    } catch (e) {
      platform.logger.error(`describing ${method} for the activity log failed`, e);
    }
  };
  /** Every procedure passes this gate: sign-in, admin role, and a forced password change come first. */
  const guarded = Object.fromEntries(
    Object.entries(handlers).map(([name, handler]) => [
      name,
      async (input: never, ctx: Ctx & { signal: AbortSignal }) => {
        const c = ctx.connection();
        await c.ready;
        const method = name as keyof AppContract['procedures'];
        if (c.client.network && NOT_OVER_NETWORK.has(method)) throw appError('forbidden', 'Only Atelier on the computer you’re connected to can do this.');
        // The screen lock is for whoever sits at this computer; devices on the network signed in with the password.
        if (screenLock.locked && !c.client.network && !LOCKED_PROCEDURES.has(method)) throw appError('locked', 'Atelier is locked. Unlock it to continue.');
        if (!PUBLIC_PROCEDURES.has(method)) {
          if (!c.auth) throw appError('unauthenticated', 'Sign in to continue.');
          if (c.auth.user.mustChangePassword && !method.startsWith('account.') && method !== 'auth.logout' && method !== 'prefs.get') {
            throw appError('password_change_required', 'Choose a new password to continue.');
          }
          if (ADMIN_PROCEDURES.has(method) && c.auth.user.role !== 'admin') throw appError('forbidden', 'Only admins can do this.');
          // The browser extension's own sign-in: only what its side panel may call. The rest stays in the apps.
          if (c.auth.clientKind === 'extension' && !extensionMayCall(method)) throw appError('forbidden', 'Open Atelier itself to do this; the browser extension can’t.');
        }
        const run = handler as unknown as (i: never, x: Ctx & { signal: AbortSignal }) => unknown;
        // A session joined on another computer: the call goes to its host, if it is one a guest may make there.
        const mirror = mirrorOf(ctx, input);
        // A sub-agent's session in one goes by the host's id: never one of this computer's own sessions.
        if (mirror && c.auth && (isCoopMirror(mirror) || !(await sessions.getRow(mirror)))) {
          if (method === 'sessions.subscribe') c.subscriptions.add(mirror);
          if (method === 'sessions.unsubscribe' || method === 'sessions.leave') c.subscriptions.delete(mirror);
          const watching = [...connections].some((o) => o !== c && o.subscriptions.has(mirror));
          return coopGateway!.call(c.auth.user.id, method, input as Record<string, unknown>, watching);
        }
        if (!ADMIN_PROCEDURES.has(method) || local) return run(input, ctx);
        // What the call is about to change (the old value, whether the thing existed) is read first, if its rule asks.
        const entry = auditEntry(method);
        let before: unknown;
        if (entry && !isSkip(entry) && entry.before) before = await Promise.resolve((entry.before as (i: unknown, e: AuditEnv) => unknown)(input, auditEnv)).catch(() => undefined);
        const result = await run(input, ctx);
        audited(method, input, ctx, before, result);
        return result;
      },
    ]),
  ) as unknown as Handlers<AppContract, Ctx>;

  /**
   * A server: an image of a session the account joined on another computer comes from its host (which checks it belongs
   * to the session), and is then theirs to read. One already here may be another account's: only their host's word counts.
   */
  const mirrorBlob = async (userId: string, sha256: string): Promise<boolean> =>
    !!coopGateway && platform.surface === 'web' && coopGateway.connectedFor(userId) && (await coopGateway.fetchBlob(userId, sha256).catch(() => false));

  const backend: Backend = {
    accounts,
    authenticate: (token) => accounts.authenticate(token),
    connect(transport, options) {
      // Handlers reach their connection through the context; the RPC endpoint is attached right after.
      const connection = { subscriptions: new Set(), client: options.client, auth: null, deviceId: options.client.deviceId ?? null, origin: options.origin } as unknown as Connection;
      connection.ready = options.token
        ? accounts.authenticate(options.token).then(
            // From the network only a sign-in made there counts, so turning sharing off locks every device out.
            // The browser extension's sockets count only with its own sign-in, never another app's token.
            (auth) => void (connection.auth = auth && (!options.client.network || auth.fromNetwork) && (options.client.clientKind !== 'extension' || auth.clientKind === 'extension') ? auth : null),
            () => undefined,
          )
        : Promise.resolve();
      const rpc = serveRpc(contract, guarded, transport, { connection: () => connection }, (method, error) => platform.logger.error(`rpc ${method} failed`, error));
      connection.rpc = rpc;
      connections.add(connection);
      return () => {
        rpc.close();
        connections.delete(connection);
        const open = [...connection.subscriptions];
        const phone = connection.launch;
        if (phone && open.length) {
          // A phone app that went quiet has not left: its temporary chats wait for it (see `phoneHeld`).
          void (async () => {
            const held = phoneHeld.get(phone.key);
            const ids = held?.launch === phone.id ? held.ids : new Set<string>();
            for (const id of open) {
              const row = await sessions.getRow(id);
              if (row?.temporary && !row.parentSessionId) ids.add(id);
            }
            if (ids.size) phoneHeld.set(phone.key, { launch: phone.id, ids });
          })().catch((e: unknown) => platform.logger.error('holding temporary chats failed', e));
        } else if (open.length) afterGrace(async () => {
          for (const id of open) {
            const row = await sessions.getRow(id);
            if (row?.temporary && !row.parentSessionId && !openAnywhere(id)) await removeTemporary(row);
          }
        });
        // Its terminals wait a few minutes for the same person to attach them again (a reload, a dropped socket).
        terminals.detachAll(connection);
        for (const [id, c] of paneWindows) if (c === connection) paneWindows.delete(id);
        for (const waiting of [...paneAsks.values()]) if (waiting.connection === connection) waiting.resolve({ ok: false, error: 'The Atelier window went away.' });
        dictation.dropAll(connection);
      };
    },
    async logout(sessionId) {
      await accounts.logout(sessionId);
      signInsEnded((id) => id === sessionId);
    },
    async removeScreenLock() {
      if (!local) return;
      lockChanged(await screenLock.removeTrusted());
    },
    finishSignIn: (params, userId) =>
      openrouter.owns(params) ? openrouter.finish(params, userId) : personal.owns(params) ? personal.finishSignIn(params, userId) : mcp.finishSignIn(params, userId),
    readBlob,
    async readBlobFor(userId, sha256) {
      if (!local && !(await blobAccess.canRead(userId, sha256)) && !(await mirrorBlob(userId, sha256))) return undefined;
      if (local && coopGateway && !(await blobs.info(sha256).catch(() => undefined))) await coopGateway.fetchBlob(null, sha256).catch(() => false);
      return readBlob(sha256);
    },
    async blobSource(userId, sha256) {
      // As `readBlobFor`: a blob is for accounts that hold something referring to it. "This computer" has one person.
      if (!local && !(await blobAccess.canRead(userId, sha256)) && !(await mirrorBlob(userId, sha256))) return undefined;
      // An image in a session joined on another computer comes from its host the first time.
      if (local && coopGateway && !(await blobs.info(sha256).catch(() => undefined))) await coopGateway.fetchBlob(null, sha256).catch(() => false);
      const info = await blobs.info(sha256).catch(() => undefined);
      if (!info) return undefined;
      return { mime: info.mime, size: info.size, whole: () => blobs.stream(sha256), slice: (start, end) => blobs.readRange(sha256, start, end) };
    },
    passkeys,
    oidc,
    async linkDevice(socket, token, device) {
      const auth = await accounts.authenticate(token);
      if (!auth || auth.user.mustChangePassword) return null;
      // The browser extension signed in by itself links as a browser and lends only that; its device row knows its
      // sign-in, so removing the device signs it out.
      const extension = auth.clientKind === 'extension';
      if (extension !== isExtensionPlatform(device.platform)) return null;
      await devices.register(auth.user.id, device, extension ? auth.sessionId : null);
      return links.attach(auth.user.id, device.id, socket, { signInId: auth.sessionId, ...(extension ? { only: ['browser'] as const } : {}) });
    },
    async dispose(options) {
      autoUpdate?.stop();
      scheduled.dispose();
      reminders.dispose();
      attention.dispose();
      liveProgress.dispose();
      practice.dispose();
      stopWatchingProviders();
      await stopSharing();
      clearInterval(cleanupTimer);
      await audit.idle();
      clearInterval(temporaryTimer);
      for (const timer of graceTimers) clearTimeout(timer);
      openrouter.cancel();
      chatgpt.dispose();
      claudeCode.close();
      shareHost.close();
      for (const link of sharedLinks.values()) void link.then((l) => l?.close()).catch(() => undefined);
      links.closeAll();
      await chat.stopAll();
      await coopHost?.shutdown();
      coopGateway?.shutdown();
      memory.dispose();
      await terminals.closeAll();
      dictation.dispose();
      builtinSpeech?.dispose();
      await mcp.close();
      await personal.close();
      await workspaceManager.disposeAll();
      if (!options?.exiting) {
        stopPromptWatch();
        stopExtensionWatch();
        settings.unwatch();
      }
      for (const c of connections) c.rpc.close();
      connections.clear();
      db.$client.close();
    },
  };

  if (shareAvailable) {
    shareListener = {
      connect: (transport, options) => backend.connect(transport, options),
      authenticate: async (token) => {
        const auth = await accounts.authenticate(token);
        return auth?.fromNetwork ? auth : null;
      },
      login: (input, client) => accounts.login(input, client),
      logout: (sessionId) => backend.logout(sessionId),
      blobSource: (userId, sha256) => backend.blobSource(userId, sha256),
    };
    if (shareChoice.enabled) await startSharing();
  }
  return backend;
}
