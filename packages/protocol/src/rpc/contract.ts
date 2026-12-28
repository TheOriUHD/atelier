/** The UI ↔ backend contract. Methods are added here in the milestone that implements them. */
import { z } from 'zod';
import {
  InspectedRequest,
  AppInfo,
  ArtifactListItem,
  ARTIFACT_STATE_MAX,
  ArtifactSummary,
  ArtifactType,
  ArtifactVersion,
  CodespaceMachine,
  CodespaceSummary,
  GitHubRepo,
  ContextUsage,
  DiffCompare,
  ElicitationAnswer,
  FileRef,
  GitStatus,
  PluginSummary,
  SkillSummary,
  StatsSummary,
  UsageRow,
  ChangePreview,
  PermissionAnswer,
  QuestionAnswer,
  Project,
  RunEvent,
  SecretSummary,
  SessionSnapshot,
  SessionGroup,
  SessionSummary,
  SessionUsage,
  SettingsSnapshot,
  WorkspaceEntry,
  WorkspaceFile,
  WorkspaceSummary,
} from '../domain.ts';
import { AuditExport, AuditFilter, AuditPage } from '../audit.ts';
import { McpImportEntry, McpServerName, McpServerStatus, PersonalConnector, PersonalConnectorInput, PersonalConnectorView } from '../mcp.ts';
import { MEMORY_DETAILS_MAX, MEMORY_SUMMARY_MAX, MEMORY_TITLE_MAX, MemoryChange, MemoryEntry, MemorySection } from '../memory.ts';
import { LOOP_MAX_INTERVAL_MS } from '../loops.ts';
import { DeviceNotice, PracticeCard, PracticeDraft, ScheduledDraft, ScheduledItem } from '../scheduled.ts';
import { LimitsStatus, PersonLimits, UserLimits } from '../limits.ts';
import { ServerUpdateStatus } from '../versions.ts';
import { Part } from '../messages.ts';
import { PaneAnswer, PaneAsk } from '../panes.ts';
import { LinkCard } from '../link-card.ts';
import { WidgetAnswer, WidgetCopy, WidgetFetch, WidgetSummary, WidgetSync } from '../widgets.ts';
import { Draft, LiveProgressState, PhoneRegistration, SavedPrompt, SavedPromptDraft } from '../personal.ts';
import { REPORT_LIMITS, ReportApp, ReportChat, ReportDiagnostics, ReportImageType, ReportKind, ReportReceipt } from '../reports.ts';
import { SshAnswer, SshConnectionInput, SshConnectionView, SshPrompt, SshTestResult } from '../ssh.ts';
import { ClaudeCodeStatus, Effort, ModelInfo, PlanUsage, ProviderShare, ProviderStatus, ProviderType, ShareTerms } from '../models.ts';
import { CoopSettings, CoopState, CoopTrack, ModelsChoice } from '../coop.ts';
import { DecideInput, DecideResult, DecisionServiceDraft, DecisionServiceTest, DecisionStatus } from '../decisions.ts';
import { DictationAudio, DictationId, DictationStart, DictationStatus, DictationUpdate } from '../dictation.ts';
import { AudioKind, DetectedImageServer, GeneratedImage, ImageModelInfo, ImageProviderConfig, ImageProviderDraft, ImageWorkflow, ImageWorkflowSource, PersonalImageProvider, PersonalImageProviderDraft, SavedImageWorkflow } from '../images.ts';
import { LocalServer, PersonalProvider, PersonalProviderDraft } from '../personal-providers.ts';
import { Mode, PermissionMode, ProviderConfig, SettingsLayer, SettingsPath } from '../settings.ts';
import {
  AuthSessionSummary,
  AuthStatus,
  AutoLockMinutes,
  ClientKind,
  TerminalSignInPoll,
  TerminalSignInRequest,
  PairStart,
  TerminalSignInStart,
  DeviceSummary,
  IdentitySummary,
  InviteSummary,
  NetworkShare,
  NetworkShareChange,
  NewScreenLock,
  OidcProviderInput,
  OidcProviderSummary,
  OidcSignInOption,
  PasskeySummary,
  Password,
  SafeguardsOverride,
  ScreenLockStatus,
  UserPrefs,
  UserRole,
  UserSummary,
  Username,
} from '../accounts.ts';
import type { Contract } from './jsonrpc.ts';

const Empty = z.object({});
const Ok = z.object({ ok: z.literal(true) });
const Id = z.object({ id: z.string() });
const TerminalSize = z.number().int().min(2).max(1000);
const ChatGptLimit = z.object({ usedPercent: z.number(), windowMinutes: z.number().nullable(), resetsAt: z.number().nullable() });
const ChatGptStatus = z.object({
  /** This backend can sign in with a ChatGPT subscription. */
  available: z.boolean(),
  signedIn: z.boolean(),
  /** A sign-in is open in the browser. */
  signingIn: z.boolean(),
  /** A server sign-in's one-time code and verification page. */
  device: z.object({ url: z.string(), userCode: z.string() }).optional(),
  email: z.string().optional(),
  plan: z.string().optional(),
  /** Why the last sign-in or refresh failed. */
  error: z.string().optional(),
  /** The plan's usage windows as the last reply reported them. */
  limits: z.object({ primary: ChatGptLimit.optional(), secondary: ChatGptLimit.optional() }).optional(),
});
const CopilotStatus = z.object({
  signedIn: z.boolean(),
  /** A device sign-in is waiting for the code to be entered on GitHub. */
  signingIn: z.boolean(),
  /** The GitHub account signed in. */
  login: z.string().optional(),
  /** While signing in: the code to enter and where. */
  userCode: z.string().optional(),
  verificationUri: z.string().optional(),
  expiresAt: z.number().optional(),
  /** Why the last sign-in or token exchange failed. */
  error: z.string().optional(),
});

const OpenRouterStatus = z.object({
  /** The connect page is open in the browser. */
  connecting: z.boolean(),
  /** The provider the last connect saved. */
  provider: ProviderConfig.optional(),
  /** Why the last connect failed. */
  error: z.string().optional(),
});

const SearchStatus = z.object({
  mode: z.enum(['auto', 'searxng', 'brave', 'tavily']),
  engines: z.array(z.object({ id: z.string(), name: z.string(), kind: z.enum(['web', 'news', 'dev']), state: z.enum(['ok', 'limited', 'unknown']), retryAt: z.number().optional(), lastOkAt: z.number().optional() })),
});

const Repo = z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'Use owner/repo.');

export const DetectedProvider = z.object({
  type: ProviderType,
  baseUrl: z.string(),
  label: z.string(),
  /** Where it was found: a local port probe or an environment variable. */
  via: z.enum(['port', 'env']),
  envVar: z.string().optional(),
});
export type DetectedProvider = z.infer<typeof DetectedProvider>;

/** Provider config as entered in the wizard: the key is passed raw and stored in the secret store by the backend. */
export const ProviderDraft = ProviderConfig.omit({ apiKey: true }).extend({
  apiKey: z.string().optional(),
  /** Import the key from this environment variable instead of a raw value. */
  apiKeyFromEnv: z.string().optional(),
});
export type ProviderDraft = z.infer<typeof ProviderDraft>;

const SignedIn = z.object({ token: z.string(), user: UserSummary });
const Credentials = z.object({ username: Username, password: z.string().min(1).max(256) });
const NewAccount = z.object({ username: Username, name: z.string().trim().min(1).max(80), password: Password });

export const contract = {
  procedures: {
    'app.info': { input: Empty, output: AppInfo },
    /**
     * A phone app says which install of it this connection belongs to and which start of the app. iOS suspends an app that is only
     * in the background and drops its connection; the temporary chats it had open then stay (instead of going after a minute, as
     * a closed window's do) until that install starts again, which means the system ended the old process. Not needed by windows.
     */
    'app.launch': { input: z.object({ install: z.string().min(8).max(80), launch: z.string().min(8).max(80) }), output: z.object({ ok: z.literal(true) }) },

    /**
     * Issue reports and feature requests (ARCHITECTURE §26). `prepare` collects what would be attached: this backend's
     * diagnostics (redacted) and an excerpt of one of the person's chats; the app shows it, adds its own half and sends
     * it with `submit`, which posts it to the collector. Refused when an admin turned reports off.
     */
    'reports.prepare': {
      input: z.object({ kind: ReportKind, diagnostics: z.boolean(), chatSessionId: z.string().max(200).nullable() }),
      output: z.object({ diagnostics: ReportDiagnostics.nullable(), chat: ReportChat.nullable() }),
    },
    'reports.submit': {
      input: z.object({
        kind: ReportKind,
        title: z.string().max(REPORT_LIMITS.titleMax),
        description: z.string().max(REPORT_LIMITS.descriptionMax),
        contact: z.string().max(REPORT_LIMITS.contactMax).optional(),
        app: ReportApp,
        diagnostics: ReportDiagnostics.nullable(),
        chat: ReportChat.nullable(),
        screenshots: z.array(z.object({ mime: ReportImageType, dataBase64: z.string().max(Math.ceil((REPORT_LIMITS.screenshotBytes * 4) / 3) + 8), width: z.number().int().positive(), height: z.number().int().positive() })).max(REPORT_LIMITS.screenshots),
      }),
      output: ReportReceipt,
    },

    // Public: allowed before sign-in. The returned token is for clients that keep their own (desktop);
    // browsers sign in over HTTP and get an HttpOnly cookie instead.
    'auth.status': { input: Empty, output: AuthStatus },
    /** The first account. Servers also require the one-time setup token printed to their log. */
    'auth.setup': { input: NewAccount.extend({ clientKind: ClientKind, setupToken: z.string().optional() }), output: SignedIn },
    'auth.login': { input: Credentials.extend({ clientKind: ClientKind }), output: SignedIn },
    /** Whether an invite code (or an older invite link's token) is open, before the account form; wrong ones count against the address. */
    'auth.checkInvite': { input: z.object({ invite: z.string().min(1).max(200) }), output: Ok },
    'auth.acceptInvite': { input: NewAccount.extend({ invite: z.string().min(16).max(200), clientKind: ClientKind }), output: SignedIn },
    'auth.signup': { input: NewAccount, output: z.object({ pending: z.literal(true) }) },
    'auth.logout': { input: Empty, output: Ok },
    /** "Run on this computer" only: the first account from a name alone (no password; the username is derived). */
    'auth.setupLocal': { input: z.object({ name: z.string().trim().min(1).max(80), clientKind: ClientKind }), output: SignedIn },
    /** "Run on this computer" only: signs the owner in without a password (the backend is reachable only through the app). */
    'auth.localSignIn': { input: z.object({ clientKind: ClientKind }), output: SignedIn },
    /** Servers: a terminal asks to be signed in through the browser (ARCHITECTURE §25); it shows the code and link it gets. */
    'auth.terminalStart': { input: z.object({ deviceName: z.string().trim().min(1).max(120), platform: z.string().trim().min(1).max(40) }), output: TerminalSignInStart },
    /** The terminal asks how its request stands; once approved, the answer signs this connection in and carries the token, once. */
    'auth.terminalPoll': {
      input: z.object({
        pollToken: z.string().min(16).max(200),
        /** A phone that signs in by QR code says what it is; the person's other windows show it ("iPhone 17 Pro · Atelier 1.0"). */
        device: z.object({ name: z.string().trim().max(120).optional(), model: z.string().trim().max(80).optional(), appVersion: z.string().trim().max(40).optional() }).optional(),
      }),
      output: TerminalSignInPoll,
    },
    /** Signed in: what asks with this code, for the /link page. */
    'auth.terminalRequest': { input: z.object({ code: z.string().min(1).max(40) }), output: TerminalSignInRequest },
    /** Signed in: approve the terminal (it is signed in as you) or deny it. */
    'auth.terminalDecide': { input: z.object({ code: z.string().min(1).max(40), approve: z.boolean() }), output: Ok },

    // The screen lock of "Run on this computer" (status and unlock are public, so a locked app can ask).
    'lock.status': { input: Empty, output: ScreenLockStatus },
    'lock.unlock': { input: z.object({ secret: z.string().min(1).max(256) }), output: ScreenLockStatus },
    'lock.lock': { input: Empty, output: ScreenLockStatus },
    /** Sets or replaces the PIN or password; `current` is required while one is set. */
    'lock.set': { input: z.object({ lock: NewScreenLock, current: z.string().max(256).optional() }), output: ScreenLockStatus },
    'lock.clear': { input: z.object({ current: z.string().min(1).max(256) }), output: ScreenLockStatus },
    'lock.setAutoLock': { input: z.object({ minutes: AutoLockMinutes }), output: ScreenLockStatus },

    // The desktop app's own backend shared on the network (Settings › Connection); only its own windows may call these.
    'network.status': { input: Empty, output: NetworkShare },
    'network.set': { input: NetworkShareChange, output: NetworkShare },
    /** Ends every sign-in from the network; sharing stays on. */
    'network.signOutAll': { input: Empty, output: NetworkShare },

    'account.get': { input: Empty, output: UserSummary },
    'account.update': { input: z.object({ name: z.string().trim().min(1).max(80).optional(), avatar: z.string().nullable().optional() }), output: UserSummary },
    /** Where the device in use is (an IANA zone name): what the person's reminders and "today" go by. Said once per connection. */
    'account.clock': { input: z.object({ timeZone: z.string().min(1).max(60) }), output: Ok },
    /** `current` may be empty only for an account without a password. */
    'account.changePassword': { input: z.object({ current: z.string().max(256), next: Password }), output: Ok },
    'account.sessions': { input: Empty, output: z.array(AuthSessionSummary) },
    'account.revokeSession': { input: Id, output: Ok },
    'account.logoutEverywhere': { input: Empty, output: Ok },
    /** The person's passkeys (added and used through the web sign-in routes). */
    'account.passkeys': { input: Empty, output: z.array(PasskeySummary) },
    'account.removePasskey': { input: Id, output: Ok },
    /** Sign-ins with identity providers on this account, and the server's providers it can still connect. */
    'account.identities': { input: Empty, output: z.object({ connected: z.array(IdentitySummary), available: z.array(OidcSignInOption) }) },
    'account.removeIdentity': { input: Id, output: Ok },
    /** A sign-in for the person's own phone, already approved: shown as a QR code, redeemed once through `auth.terminalPoll`. */
    'account.pairStart': { input: Empty, output: PairStart },
    'account.devices': { input: Empty, output: z.array(DeviceSummary) },
    'account.removeDevice': { input: Id, output: Ok },
    /** Desktop apps register the machine they run on for the signed-in user. */
    'devices.register': { input: z.object({ id: z.string().uuid(), name: z.string().min(1).max(120), platform: z.string().min(1).max(40) }), output: DeviceSummary },

    'prefs.get': { input: Empty, output: UserPrefs },
    'prefs.set': { input: z.object({ path: SettingsPath, value: z.unknown() }), output: UserPrefs },
    'prefs.reset': { input: z.object({ path: SettingsPath }), output: UserPrefs },

    // Admin only (see ADMIN_PROCEDURES).
    'users.list': { input: Empty, output: z.array(UserSummary) },
    'users.create': {
      input: z.object({ username: Username, name: z.string().trim().min(1).max(80), role: UserRole.exclude(['pending']) }),
      output: z.object({ user: UserSummary, temporaryPassword: z.string() }),
    },
    'users.update': {
      input: z.object({ id: z.string(), name: z.string().trim().min(1).max(80).optional(), role: UserRole.optional(), disabled: z.boolean().optional(), safeguards: SafeguardsOverride.optional(), limits: UserLimits.optional() }),
      output: UserSummary,
    },
    'users.resetPassword': { input: Id, output: z.object({ temporaryPassword: z.string() }) },
    'users.delete': { input: Id, output: Ok },
    'invites.list': { input: Empty, output: z.array(InviteSummary) },
    'invites.create': { input: z.object({ role: z.enum(['admin', 'user']) }), output: z.object({ invite: InviteSummary, code: z.string() }) },
    'invites.revoke': { input: Id, output: Ok },
    /** This server's version, the newest published one and how to update (null on the desktop app's own backend). `refresh` skips the 10-minute cache. */
    /** The admin activity log (a server's admins only): newest first, a page at a time. */
    'audit.list': { input: AuditFilter.extend({ cursor: z.string().max(100).optional(), limit: z.number().int().min(1).max(200).optional() }), output: AuditPage },
    /** Every event matching the filter (at most AUDIT_EXPORT_MAX, the newest), for saving as JSON. */
    'audit.export': { input: AuditFilter, output: AuditExport },
    'server.updates': { input: z.object({ refresh: z.boolean().optional() }), output: ServerUpdateStatus.nullable() },
    /** Asks the compose file's updater service to pull the images and recreate the server; progress shows in `server.updates`. */
    'server.update': { input: Empty, output: ServerUpdateStatus },
    /** The system AGENTS.md: instructions every Code and Work session on this backend follows. */
    'instructions.get': { input: Empty, output: z.object({ content: z.string() }) },
    'instructions.set': { input: z.object({ content: z.string().max(60_000) }), output: Ok },

    'settings.get': { input: Empty, output: SettingsSnapshot },
    'settings.set': { input: z.object({ layer: SettingsLayer.default('global'), path: SettingsPath, value: z.unknown() }), output: Ok },
    'settings.reset': { input: z.object({ layer: SettingsLayer, path: SettingsPath }), output: Ok },

    /** Identity providers for browsers' sign-in; null on the desktop app's own backend. */
    'oidc.list': { input: Empty, output: z.object({ redirectBase: z.string(), providers: z.array(OidcProviderSummary) }).nullable() },
    'oidc.save': { input: OidcProviderInput, output: OidcProviderSummary },
    'oidc.remove': { input: Id, output: Ok },
    'secrets.list': { input: Empty, output: z.array(SecretSummary) },
    /** Stores (or rotates) a secret; returns its masked summary. The value never comes back. */
    'secrets.set': {
      input: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), label: z.string().min(1).max(120), kind: SecretSummary.shape.kind, value: z.string().min(1).max(10_000) }),
      output: SecretSummary,
    },
    'secrets.delete': { input: Id, output: Ok },

    /**
     * "Sign in with ChatGPT": desktop browser OAuth or a server device code, through the sign-in OpenAI's Codex uses.
     * `signIn` returns the address to open and, on servers, a code to enter; its result shows in `status`.
     */
    'chatgpt.status': { input: Empty, output: ChatGptStatus },
    'chatgpt.signIn': { input: Empty, output: z.object({ url: z.string(), userCode: z.string().optional() }) },
    'chatgpt.cancel': { input: Empty, output: Ok },
    'chatgpt.signOut': { input: Empty, output: Ok },
    /**
     * "Sign in with GitHub" for GitHub Copilot (desktop and server): the device flow, so no redirect is needed. `signIn`
     * returns the code to enter at `verificationUri`; the backend polls GitHub and the result shows in `status`.
     */
    'copilot.status': { input: Empty, output: CopilotStatus },
    /** A subscription provider's allowance as it reports it (Mistral Vibe); null where it doesn't. Read on demand. */
    'providers.planUsage': { input: z.object({ id: z.string() }), output: PlanUsage.nullable() },
    'copilot.signIn': { input: Empty, output: z.object({ userCode: z.string(), verificationUri: z.string(), expiresAt: z.number() }) },
    'copilot.cancel': { input: Empty, output: Ok },
    'copilot.signOut': { input: Empty, output: Ok },
    /**
     * Claude Plan: the person's own Claude subscription, by running Claude Code on the backend's machine. `install`
     * downloads the program as Anthropic publishes it (admins); `signIn` starts Claude Code's own sign-in for the
     * person calling, and `submitCode` passes it the code its page showed where no browser could answer by itself.
     */
    /**
     * Sharing a provider with another Atelier (core/src/sharing): `create` gives a code that works once, for five
     * minutes; requests then run here with this Atelier's credentials, which never leave it. `revoke` ends a share at
     * once. `redeem` (on the other Atelier) turns a code into a provider; `received` is what such a provider allows.
     */
    'shares.list': { input: Empty, output: z.array(ProviderShare) },
    'shares.create': {
      input: z.object({
        providerId: z.string(),
        label: z.string().max(100),
        models: z.array(z.string()).min(1).nullable(),
        durationMs: z.number().int().positive().max(366 * 86_400_000).nullable(),
        maxTokens: z.number().int().positive().nullable(),
        maxCostUsd: z.number().positive().max(100_000).nullable(),
        /** A plan: stop once its allowance is this many percent used. */
        maxPlanPercent: z.number().min(1).max(100).nullable().optional(),
        /** A plan: the sharer accepts that sharing it may break the plan's terms. Required for plans. */
        acceptPlanTerms: z.boolean().optional(),
      }),
      output: z.object({ share: ProviderShare, code: z.string(), codeExpiresAt: z.number() }),
    },
    'shares.revoke': { input: z.object({ id: z.string() }), output: Ok },
    'shares.forget': { input: z.object({ id: z.string() }), output: Ok },
    'shares.redeem': { input: z.object({ code: z.string().min(10).max(500) }), output: ProviderConfig },
    'shares.received': { input: z.object({ providerId: z.string() }), output: z.object({ terms: ShareTerms, ended: z.string().optional() }).nullable() },
    'claudeCode.status': { input: Empty, output: ClaudeCodeStatus },
    'claudeCode.install': { input: z.object({ update: z.boolean().optional() }), output: ClaudeCodeStatus },
    'claudeCode.signIn': { input: Empty, output: ClaudeCodeStatus },
    'claudeCode.submitCode': { input: z.object({ code: z.string().min(1).max(4000) }), output: Ok },
    'claudeCode.cancel': { input: Empty, output: Ok },
    'claudeCode.signOut': { input: Empty, output: Ok },
    /**
     * "Connect with OpenRouter": its OAuth PKCE flow mints a key in the person's account, and the drafted provider is
     * saved with it. `connect` returns the address to open; the result shows in `status`.
     */
    'openrouter.connect': { input: ProviderDraft.omit({ apiKey: true, apiKeyFromEnv: true }), output: z.object({ url: z.string() }) },
    'openrouter.status': { input: Empty, output: OpenRouterStatus },
    'openrouter.cancel': { input: Empty, output: Ok },
    'providers.status': { input: Empty, output: z.array(ProviderStatus) },
    'providers.detect': { input: Empty, output: z.array(DetectedProvider) },
    'providers.test': { input: ProviderDraft, output: z.object({ status: ProviderStatus, models: z.array(ModelInfo) }) },
    'providers.save': { input: ProviderDraft, output: ProviderConfig },
    'providers.remove': { input: Id, output: Ok },
    'providers.refresh': { input: z.object({ id: z.string().optional() }), output: z.array(ProviderStatus) },
    'models.list': { input: Empty, output: z.array(ModelInfo) },
    'models.probeTools': { input: z.object({ ref: z.string() }), output: z.object({ native: z.boolean(), detail: z.string() }) },
    /** Reads one model's size and metadata from its server again and works out its context from the provider's memory budget. */
    'models.calculate': { input: z.object({ ref: z.string() }), output: ModelInfo },
    /** Image providers (ARCHITECTURE §23), separate from text providers. */
    'imageProviders.status': { input: Empty, output: z.array(ProviderStatus) },
    'imageProviders.detect': { input: Empty, output: z.array(DetectedImageServer) },
    'imageProviders.test': { input: ImageProviderDraft, output: z.object({ status: ProviderStatus, models: z.array(ImageModelInfo) }) },
    /** Makes one small real image, so a person sees it works. It can cost money, so only a click asks for it. */
    'imageProviders.tryImage': { input: z.object({ draft: ImageProviderDraft, modelId: z.string().optional() }), output: z.object({ blob: z.string(), mime: z.string(), width: z.number(), height: z.number(), durationMs: z.number() }) },
    /** One short real sound from a sound model of the draft: a sentence for speech, a few seconds of music or an effect. */
    'imageProviders.trySound': { input: z.object({ draft: ImageProviderDraft, modelId: z.string().optional() }), output: z.object({ blob: z.string(), mime: z.string(), seconds: z.number().nullable(), kind: AudioKind, text: z.string(), durationMs: z.number() }) },
    'imageProviders.save': { input: ImageProviderDraft, output: ImageProviderConfig },
    'imageProviders.remove': { input: Id, output: Ok },
    'imageProviders.refresh': { input: z.object({ id: z.string().optional() }), output: z.array(ProviderStatus) },
    /** Reads a workflow into what it can do. A refusal is an error with a message for the person. */
    'imageProviders.parseWorkflow': { input: ImageWorkflowSource, output: ImageWorkflow },
    'imageProviders.savedWorkflows': { input: Id, output: z.array(SavedImageWorkflow) },
    'imageModels.list': { input: Empty, output: z.array(ImageModelInfo) },
    /** The person's generated images, newest first; `before` is the `createdAt` of the last one so far. */
    'generatedImages.list': {
      input: z.object({ before: z.number().optional(), query: z.string().max(200).optional(), ref: z.string().optional(), kind: z.enum(['image', 'video', 'audio']).optional(), limit: z.number().int().min(1).max(100).optional() }),
      output: z.object({ items: z.array(GeneratedImage), next: z.number().nullable(), totalBytes: z.number() }),
    },
    /**
     * The caller's personal providers (personal-providers.ts): their own model servers, on their computers. `detect`,
     * `test` and adding one run on the desktop app the call comes from, which lends the address first, under the
     * draft's id.
     */
    'personalProviders.list': { input: Empty, output: z.array(PersonalProvider) },
    'personalProviders.detect': { input: Empty, output: z.array(LocalServer) },
    'personalProviders.test': { input: PersonalProviderDraft, output: z.object({ status: ProviderStatus, models: z.array(ModelInfo) }) },
    'personalProviders.save': { input: PersonalProviderDraft, output: PersonalProvider },
    'personalProviders.remove': { input: Id, output: Ok },
    'personalProviders.refresh': { input: z.object({ id: z.string().optional() }), output: z.array(PersonalProvider) },
    'personalProviders.probeTools': { input: z.object({ ref: z.string() }), output: z.object({ native: z.boolean(), detail: z.string() }) },
    /**
     * The caller's own image servers on their computers, any signed-in person's and only their own rows. `detect`, `test`
     * and adding one run on the desktop app the call comes from, which lends the address first, under the draft's id.
     */
    'personalImageProviders.list': { input: Empty, output: z.array(PersonalImageProvider) },
    'personalImageProviders.detect': { input: Empty, output: z.array(DetectedImageServer) },
    'personalImageProviders.test': { input: PersonalImageProviderDraft, output: z.object({ status: ProviderStatus, models: z.array(ImageModelInfo) }) },
    'personalImageProviders.save': { input: PersonalImageProviderDraft, output: PersonalImageProvider },
    'personalImageProviders.remove': { input: Id, output: Ok },
    'personalImageProviders.refresh': { input: z.object({ id: z.string().optional() }), output: z.array(PersonalImageProvider) },

    'sessions.list': {
      input: z.object({
        mode: Mode.optional(),
        projectId: z.string().optional(),
        query: z.string().optional(),
        /** Archived sessions are left out unless asked for. */
        archived: z.enum(['active', 'archived', 'all']).default('active'),
        limit: z.number().int().positive().max(500).default(200),
      }),
      output: z.array(SessionSummary),
    },
    'sessions.create': {
      input: z.object({
        mode: Mode,
        projectId: z.string().optional(),
        model: z.string().optional(),
        effort: Effort.nullable().optional(),
        thinking: z.boolean().optional(),
        remoteControl: z.boolean().optional(),
        /** Code and Work sessions run in a workspace. */
        workspaceId: z.string().optional(),
        /**
         * Code and Work sessions with no folder (instead of `workspaceId`): each runs in a new, empty scratch folder,
         * made on this computer (the desktop's own backend) or under `~/.atelier/scratch-workspaces` on `sshHost`.
         */
        scratch: z.object({ sshHost: z.string().min(1).max(255).optional() }).optional(),
        permissionMode: PermissionMode.optional(),
        connectorsOff: z.array(McpServerName).max(200).optional(),
        research: z.boolean().optional(),
        imageModel: z.string().max(300).optional(),
        /** File the new session under one of the person's sidebar groups. */
        groupId: z.string().optional(),
        /** A temporary chat (Chat only), private as the person's `privacy.temporaryChats` says. */
        temporary: z.boolean().optional(),
      }),
      output: SessionSummary,
    },
    'sessions.update': {
      input: z.object({
        id: z.string(),
        title: z.string().min(1).max(200).optional(),
        pinned: z.boolean().optional(),
        model: z.string().optional(),
        effort: Effort.nullable().optional(),
        thinking: z.boolean().optional(),
        remoteControl: z.boolean().optional(),
        projectId: z.string().nullable().optional(),
        permissionMode: PermissionMode.optional(),
        /** Takes effect from the next turn (and restarts the prompt cache, like any change of tools). */
        connectorsOff: z.array(McpServerName).max(200).optional(),
        /** Takes effect from the next message. */
        research: z.boolean().optional(),
        /** The image model for this session; null goes back to the person's default. */
        imageModel: z.string().max(300).nullable().optional(),
        /** A sidebar group of the person's (null: ungrouped). Doesn't count as activity. */
        groupId: z.string().nullable().optional(),
        /** Puts it away (true) or brings it back (false). Doesn't count as activity. */
        archived: z.boolean().optional(),
        /** Marks it as having news (the blue dot) until it is opened again. */
        unread: z.boolean().optional(),
      }),
      output: SessionSummary,
    },
    /**
     * Moves a Code or Cowork session to another of the person's folders on the same computer; the conversation goes on
     * there. While a reply runs it moves when the reply ends (`pending`); its own folder calls a waiting move off.
     * `workspace_unavailable` with the reason when it can't move there.
     */
    'sessions.move': { input: z.object({ id: z.string(), workspaceId: z.string(), files: z.boolean().optional() }), output: z.object({ pending: z.boolean() }) },
    /** A copy of a session's conversation (the branch it is on) as a new session in the same folder. */
    'sessions.fork': { input: Id, output: SessionSummary },
    /** A chat continued as a Cowork task: the same conversation, in the chat's sandbox folder when it has one. */
    'sessions.continueInCowork': { input: Id, output: SessionSummary },
    'groups.list': { input: Empty, output: z.array(SessionGroup) },
    'groups.create': { input: z.object({ name: z.string().trim().min(1).max(80) }), output: SessionGroup },
    'groups.update': {
      input: z.object({ id: z.string(), name: z.string().trim().min(1).max(80).optional(), collapsed: z.boolean().optional() }),
      output: SessionGroup,
    },
    /** Its sessions become ungrouped; none is deleted. */
    'groups.delete': { input: Id, output: Ok },
    /** The person has looked at a session whose turn finished meanwhile: its sidebar dot goes back to idle. */
    'sessions.markSeen': { input: Id, output: Ok },
    /** Puts a chat away until `at`, when it comes back as one that needs the person; null brings it back now. */
    'sessions.remind': { input: z.object({ id: z.string(), at: z.number().int().nullable() }), output: SessionSummary },
    'sessions.delete': { input: Id, output: Ok },
    'sessions.subscribe': { input: Id, output: SessionSnapshot },
    'sessions.unsubscribe': { input: Id, output: Ok },
    /**
     * The person left a session: it is unsubscribed, and a temporary chat that no other window has open is deleted
     * (`deleted`). For other sessions it is the same as `sessions.unsubscribe`.
     */
    'sessions.leave': { input: Id, output: z.object({ deleted: z.boolean() }) },
    /**
     * Makes a temporary chat an ordinary one: it is listed, searched and kept like any chat (its side chats with it).
     * Only the chat's own person may. A chat that is not temporary comes back unchanged; a side chat or sub-agent
     * follows its parent and answers `invalid_request`.
     */
    'sessions.keep': { input: Id, output: SessionSummary },

    'chat.send': {
      input: z.object({ sessionId: z.string(), parentId: z.string().nullable().optional(), parts: z.array(Part).min(1), answerWith: z.string().max(300).optional(), clientMutationId: z.string().uuid().optional() }),
      output: z.object({ userMessageId: z.string() }),
    },
    'chat.stop': { input: z.object({ sessionId: z.string() }), output: Ok },
    /**
     * Sends a message while the agent works: it is shown as waiting, joins the conversation at the agent's next step,
     * and can be taken back (`chat.unqueue`) or sent at once (`chat.sendNow`). When no run is going it is a plain send.
     * The same `clientMutationId` again (after a lost connection) is the same message, not a second one; a backend whose
     * `app.info` has no `sendsOnce` ignores it.
     */
    'chat.queue': { input: z.object({ sessionId: z.string(), parts: z.array(Part).min(1), joinTurn: z.boolean().optional(), answerWith: z.string().max(300).optional(), clientMutationId: z.string().uuid().optional() }), output: z.object({ id: z.string(), queued: z.boolean() }) },
    /** Co-op: the same question answered again by another model the caller may use, as a sibling of `messageId` (an assistant reply). */
    'chat.secondOpinion': { input: z.object({ sessionId: z.string(), messageId: z.string(), model: z.string().min(1).max(300) }), output: Ok },
    /** Co-op: puts an emoji on a message, or takes it off. */
    'chat.react': { input: z.object({ sessionId: z.string(), messageId: z.string(), emoji: z.string().min(1).max(16), on: z.boolean() }), output: Ok },
    /** Takes a waiting message back; its parts, or none when the agent already took it. */
    'chat.unqueue': { input: z.object({ sessionId: z.string(), id: z.string() }), output: z.object({ parts: z.array(Part) }) },
    /** Interrupts the agent's current step and sends this waiting message now; the agent carries on from there. */
    'chat.sendNow': { input: z.object({ sessionId: z.string(), id: z.string() }), output: Ok },
    'chat.retry': { input: z.object({ sessionId: z.string(), messageId: z.string() }), output: Ok },
    /** Carries on with a reply a restart cut off: what it had done stays, and the model hears that it was cut off. */
    'chat.continue': { input: z.object({ sessionId: z.string() }), output: Ok },
    'chat.edit': { input: z.object({ sessionId: z.string(), messageId: z.string(), parts: z.array(Part).min(1) }), output: z.object({ userMessageId: z.string() }) },
    'chat.switchBranch': { input: z.object({ sessionId: z.string(), messageId: z.string() }), output: SessionSnapshot },
    /** Summarizes the conversation so far (Code's `/compact [focus]`; Chat and Cowork only compact automatically). */
    'chat.compact': { input: z.object({ sessionId: z.string(), focus: z.string().optional() }), output: Ok },
    /** `/goal <what must be true>` sets the session's goal (the message that states it is sent as usual); null clears it. */
    'chat.goal': { input: z.object({ sessionId: z.string(), goal: z.string().trim().min(1).max(4000).nullable() }), output: Ok },
    /** What fills the context window now (null before a model is chosen), and the tokens the session used. */
    'chat.contextBreakdown': { input: z.object({ sessionId: z.string() }), output: z.object({ context: ContextUsage.nullable(), usage: SessionUsage }) },
    /** The person's messages whose turns changed files, with those files (for Rewind). */
    'checkpoints.list': { input: z.object({ sessionId: z.string() }), output: z.array(z.object({ messageId: z.string(), paths: z.array(z.string()) })) },
    /**
     * Rewinds to before one of the person's messages: `files` restores what Write and Edit changed since then,
     * `conversation` moves the conversation back so the message can be sent again (the old branch stays).
     */
    'checkpoints.rewind': {
      input: z.object({ sessionId: z.string(), messageId: z.string(), files: z.boolean(), conversation: z.boolean() }),
      output: z.object({ restored: z.array(z.string()), snapshot: SessionSnapshot }),
    },
    /** Answers the permission prompt, question or connector request a run is waiting on. */
    'chat.respond': { input: z.object({ sessionId: z.string(), interactionId: z.string(), answer: z.union([PermissionAnswer, QuestionAnswer, ElicitationAnswer]) }), output: Ok },
    /** The file behind the permission card that is open, with its change in place, read now through the session's workspace. `not_waiting` once it was answered. */
    'chat.changePreview': { input: z.object({ sessionId: z.string(), interactionId: z.string() }), output: ChangePreview },
    /** An Edit the session made (`callId`), put back in the file as it is now: the whole file with that change in place. `not_found` for any other call. */
    'chat.editPreview': { input: z.object({ sessionId: z.string(), callId: z.string() }), output: ChangePreview },
    /**
     * `/btw`: a side chat beside a session, asking `question` at once when there is one. It sees the session's
     * conversation, only reads, and never enters the session or waits for it. Closed with `sessions.delete`.
     */
    /**
     * Co-op (ARCHITECTURE §24): people working in one session. The host turns it on (`coop.start`): on a server they
     * add teammates (`coop.add`, from `coop.directory`); a desktop opens a room on the relay and makes an invite link
     * (`coop.invite`), and lets in whoever knocks (`coop.admit`). Each participant chooses whose models answer them
     * (`coop.models`). On a guest's desktop, `coop.join` takes an invite and adds the session to its sidebar.
     */
    'coop.state': { input: z.object({ sessionId: z.string() }), output: CoopState.nullable() },
    'coop.start': { input: z.object({ sessionId: z.string() }), output: CoopState },
    'coop.invite': { input: z.object({ sessionId: z.string() }), output: z.object({ url: z.string(), expiresAt: z.number() }) },
    'coop.directory': { input: Empty, output: z.array(z.object({ userId: z.string(), name: z.string(), avatar: z.string().nullable() })) },
    'coop.add': { input: z.object({ sessionId: z.string(), userIds: z.array(z.string()).min(1).max(3), role: z.enum(['editor', 'viewer']) }), output: CoopState },
    'coop.admit': { input: z.object({ sessionId: z.string(), knockId: z.string(), allow: z.boolean() }), output: Ok },
    'coop.settings': { input: z.object({ sessionId: z.string(), settings: CoopSettings.partial() }), output: CoopState },
    'coop.participant': { input: z.object({ sessionId: z.string(), participantId: z.string(), role: z.enum(['editor', 'viewer']).optional(), trusted: z.boolean().optional() }), output: CoopState },
    'coop.remove': { input: z.object({ sessionId: z.string(), participantId: z.string() }), output: Ok },
    'coop.models': { input: z.object({ sessionId: z.string(), models: ModelsChoice, model: z.string().nullable() }), output: CoopState },
    'coop.typing': { input: z.object({ sessionId: z.string() }), output: Ok },
    /** Co-op, Code: an agent works on `task` for the caller in a git worktree of the session's folder (a parallel track). */
    'coop.track': { input: z.object({ sessionId: z.string(), task: z.string().min(1).max(20_000) }), output: CoopTrack },
    'coop.tracks': { input: z.object({ sessionId: z.string() }), output: z.array(CoopTrack) },
    /** What a track changed against where it started. */
    'coop.trackDiff': { input: z.object({ sessionId: z.string(), trackId: z.string() }), output: z.object({ diff: z.string(), truncated: z.boolean(), base: z.string().nullable() }) },
    /** The host merges a finished track's branch into the session's folder; a conflict is refused with what conflicts. */
    'coop.mergeTrack': { input: z.object({ sessionId: z.string(), trackId: z.string() }), output: CoopTrack },
    /** The host ends a track: its agent stops, its worktree and branch go. */
    'coop.closeTrack': { input: z.object({ sessionId: z.string(), trackId: z.string() }), output: Ok },
        /** A participant's model looks over the agent's edits (navigator), or stops; one at a time. */
    'coop.navigate': { input: z.object({ sessionId: z.string(), on: z.boolean() }), output: CoopState },
    /** A guest lends their own connectors to their turns (each call still asks them), or stops. */
    'coop.lend': { input: z.object({ sessionId: z.string(), lend: z.boolean() }), output: Ok },
    'coop.leave': { input: z.object({ sessionId: z.string() }), output: Ok },
    'coop.end': { input: z.object({ sessionId: z.string() }), output: Ok },
    'coop.join': {
      input: z.object({ invite: z.string().max(2000), models: ModelsChoice.default('host') }),
      output: z.object({ sessionId: z.string(), waiting: z.boolean(), fingerprint: z.array(z.string()).length(4).optional() }),
    },
    'sideChats.start': { input: z.object({ sessionId: z.string(), question: z.string().max(100_000).optional() }), output: SessionSummary },
    /** A session's side chats, oldest first. */
    'sideChats.list': { input: z.object({ sessionId: z.string() }), output: z.array(SessionSummary) },

    /** What `/` offers besides the built-ins: skills people may start and custom commands, for a workspace or none. */
    'slash.list': {
      input: z.object({ workspaceId: z.string().optional() }),
      output: z.array(z.object({ name: z.string(), description: z.string(), kind: z.enum(['skill', 'command']), argumentHint: z.string().optional() })),
    },
    'skills.list': { input: z.object({ workspaceId: z.string().optional() }), output: z.array(SkillSummary) },
    /** Installs the skills under `owner/repo[@ref][/path]` (or a github.com URL); `replace` overwrites same-named skills from elsewhere. */
    'skills.install': { input: z.object({ source: z.string().min(3).max(500), replace: z.boolean().optional() }), output: z.object({ installed: z.array(z.string()) }) },
    'skills.uninstall': { input: z.object({ name: z.string().min(1).max(64) }), output: Ok },
    /** Usage per day, provider, model and mode; `everyone` (admins only) covers all accounts. `timezoneOffset` as `Date#getTimezoneOffset()`. */
    'usage.summary': {
      input: z.object({ days: z.number().int().min(1).max(366), timezoneOffset: z.number().int().min(-840).max(840), everyone: z.boolean().optional() }),
      output: z.array(UsageRow),
    },
    /** The signed-in person's usage against the limits that apply to them (none: an empty `rows`). */
    'limits.mine': { input: Empty, output: LimitsStatus },
    /** Everyone's usage against their limits, for the Limits page (admins only). */
    'limits.everyone': { input: Empty, output: z.array(PersonLimits) },
    /** The signed-in person's stats for a mode's home over the last `days` days (null: all time). */
    'stats.summary': {
      input: z.object({ mode: Mode, days: z.union([z.literal(7), z.literal(30)]).nullable().optional(), timezoneOffset: z.number().int().min(-840).max(840) }),
      output: StatsSummary,
    },
    /** Everything the person has, as a zip in the blob store (download it from the blob URL). */
    'privacy.export': { input: Empty, output: z.object({ sha256: z.string(), name: z.string() }) },
    /** Deletes all of the person's conversations (projects stay). */
    'privacy.deleteConversations': { input: Empty, output: z.object({ deleted: z.number() }) },
    'plugins.list': { input: Empty, output: z.array(PluginSummary) },
    'plugins.setEnabled': { input: z.object({ id: z.string().min(1).max(200), enabled: z.boolean() }), output: Ok },
    /** A marketplace's plugins (`repo`: owner/repo or a github.com URL with `.claude-plugin/marketplace.json`). */
    'plugins.browse': {
      input: z.object({ repo: z.string().min(3).max(300) }),
      output: z.object({ name: z.string(), plugins: z.array(z.object({ name: z.string(), description: z.string(), version: z.string(), unsupported: z.string().optional() })) }),
    },
    'plugins.install': { input: z.object({ repo: z.string().min(3).max(300), plugin: z.string().min(1).max(64) }), output: z.object({ id: z.string() }) },
    'plugins.uninstall': { input: z.object({ id: z.string().min(1).max(200) }), output: Ok },
    'workspaces.list': { input: Empty, output: z.array(WorkspaceSummary) },
    /** Trusts a folder on this backend's machine (desktop "Run on this computer"). Its git toplevel becomes the root. */
    'workspaces.addLocal': { input: z.object({ path: z.string().min(1).max(4096) }), output: WorkspaceSummary },
    /** Desktop: the person's SSH connections (their own list; ~/.ssh/config's hosts only suggest what to type). */
    'ssh.list': { input: Empty, output: z.array(SshConnectionView) },
    /** Adds a connection, or changes one (`id`). The host must be new to the list. */
    'ssh.save': { input: SshConnectionInput.extend({ id: z.string().optional() }), output: SshConnectionView },
    /** Removes a connection and its saved password. Folders already opened on its host stay in the list. */
    'ssh.remove': { input: Id, output: Ok },
    'ssh.forgetPassword': { input: Id, output: Ok },
    /**
     * Connects with what is filled in, asking about an unknown host key or a password through `ssh.prompt` events
     * (answered with `ssh.answer`), and says whether it worked.
     */
    'ssh.test': { input: SshConnectionInput.extend({ id: z.string().optional() }), output: SshTestResult },
    'ssh.answer': { input: SshAnswer, output: Ok },
    /** The folders of an SSH host's file system, for choosing one: `path` (default: its home), its subfolders by name. */
    'ssh.browse': {
      input: z.object({ host: z.string().min(1).max(255), path: z.string().max(4096).optional() }),
      output: z.object({ path: z.string(), home: z.string(), dirs: z.array(z.string()) }),
    },
    /** Creates a folder named `name` inside `parent` on an SSH host; its path. */
    'ssh.mkdir': {
      input: z.object({ host: z.string().min(1).max(255), parent: z.string().min(1).max(4096), name: z.string().min(1).max(255) }),
      output: z.object({ path: z.string() }),
    },
    /** Desktop: hosts from ~/.ssh/config (without patterns), for adding SSH workspaces. */
    'workspaces.sshHosts': { input: Empty, output: z.array(z.string()) },
    /** Desktop: a folder on an SSH host (`~/` paths start in its home); the runner is uploaded on first use. */
    'workspaces.addSsh': { input: z.object({ host: z.string().min(1).max(255), path: z.string().min(1).max(4096) }), output: WorkspaceSummary },
    /**
     * A codespace's checkout as a workspace (its runner is uploaded through `gh codespace ssh`). It is trusted only with
     * `trust: true`, which says the person answered "Trust this workspace?"; otherwise its own settings, hooks and
     * instruction files are ignored until `workspaces.trust`.
     */
    'workspaces.addCodespace': { input: z.object({ name: z.string().min(1).max(200), trust: z.boolean().optional() }), output: WorkspaceSummary },
    /** The person answered "Trust this workspace?" with yes: the folder's own settings, hooks and instruction files apply from now on. */
    'workspaces.trust': { input: Id, output: WorkspaceSummary },
    'workspaces.remove': { input: Id, output: Ok },
    'github.status': { input: Empty, output: z.object({ connected: z.boolean(), login: z.string().optional() }) },
    /** A personal access token (classic: codespace + repo scopes); checked with GitHub before it is kept. */
    'github.connectToken': { input: z.object({ token: z.string().min(10).max(500) }), output: z.object({ connected: z.boolean(), login: z.string().optional() }) },
    'github.deviceStart': { input: Empty, output: z.object({ flowId: z.string(), userCode: z.string(), verificationUri: z.string(), interval: z.number() }) },
    'github.devicePoll': {
      input: z.object({ flowId: z.string() }),
      output: z.object({ status: z.enum(['pending', 'connected', 'expired', 'denied']), interval: z.number().optional(), login: z.string().optional() }),
    },
    'github.disconnect': { input: Empty, output: Ok },
    /** The repositories the person can open in a codespace, most recently pushed first. */
    'github.repos': { input: Empty, output: z.array(GitHubRepo) },
    /** How web search is doing: which engines answer, and which are being limited until when. */
    'search.status': { input: Empty, output: SearchStatus },
    /** One real search (admin: Settings › Admin › Capabilities › Test search); throws with the reason when none works. */
    'search.test': { input: Empty, output: z.object({ engine: z.string(), ms: z.number(), results: z.array(z.object({ title: z.string(), url: z.string() })) }) },
    'codespaces.list': { input: Empty, output: z.array(CodespaceSummary) },
    /**
     * Opens a repository as a folder: its codespace (woken when asleep), or a new one on the largest machine the account
     * can use that stays on as long as GitHub allows. Resolves once it is running and ready to work in (up to three minutes).
     * `trust` as for `workspaces.addCodespace`.
     */
    'codespaces.open': { input: z.object({ repo: Repo, ref: z.string().max(250).optional(), trust: z.boolean().optional() }), output: WorkspaceSummary },
    'codespaces.machines': { input: z.object({ repo: Repo, ref: z.string().max(250).optional() }), output: z.array(CodespaceMachine) },
    /** Creates a codespace and waits until it is available (up to three minutes). */
    'codespaces.create': {
      input: z.object({ repo: Repo, ref: z.string().max(250).optional(), machine: z.string().min(1).max(100), idleTimeoutMinutes: z.number().int().min(5).max(240).optional() }),
      output: CodespaceSummary,
    },
    'codespaces.start': { input: z.object({ name: z.string() }), output: Ok },
    'codespaces.stop': { input: z.object({ name: z.string() }), output: Ok },
    'codespaces.delete': { input: z.object({ name: z.string() }), output: Ok },
    'workspaces.files': { input: z.object({ workspaceId: z.string(), dir: z.string().max(4096) }), output: z.array(WorkspaceEntry) },
    /** `@`-mentions: workspace files matching `query`, best first. */
    'workspaces.findFiles': { input: z.object({ workspaceId: z.string(), query: z.string().max(200) }), output: z.array(z.string()) },
    'workspaces.readFile': { input: z.object({ workspaceId: z.string(), path: z.string().min(1).max(4096) }), output: WorkspaceFile },
    /** A file's bytes, base64, for image previews and downloads in the browser; files over 16 MiB are refused. */
    'workspaces.fileBytes': {
      input: z.object({ workspaceId: z.string(), path: z.string().min(1).max(4096) }),
      output: z.object({ dataBase64: z.string(), mime: z.string(), size: z.number() }),
    },
    /** A PDF's pages drawn as PNGs (base64), for the file preview: the first ten, or `pages` ("2-5"). */
    'workspaces.pdfPages': {
      input: z.object({ workspaceId: z.string(), path: z.string().min(1).max(4096), pages: z.string().max(100).optional() }),
      output: z.object({ total: z.number(), pages: z.array(z.object({ number: z.number(), dataBase64: z.string() })) }),
    },
    'workspaces.gitStatus': { input: z.object({ workspaceId: z.string() }), output: GitStatus },
    /**
     * A unified diff of the working tree (the Diff pane): against HEAD (`head`, untracked files included), what is staged
     * (`staged`), everything since the branch left the default branch (`base`), or the files a session's Write and Edit
     * calls changed since it began (`session`, with `sessionId`). `base` names what the diff starts from.
     */
    'workspaces.diff': {
      input: z.object({ workspaceId: z.string(), path: z.string().max(4096).optional(), compare: DiffCompare.optional(), sessionId: z.string().optional() }),
      output: z.object({ diff: z.string(), truncated: z.boolean(), base: z.string().nullable() }),
    },
    /** The Files pane's `?` search: lines containing `query` (as typed, case-insensitive unless it has capitals). */
    'workspaces.grep': {
      input: z.object({ workspaceId: z.string(), query: z.string().min(1).max(200) }),
      output: z.object({ matches: z.array(z.object({ path: z.string(), line: z.number().int(), text: z.string() })), truncated: z.boolean() }),
    },
    /**
     * `lastCommit`: the subject of the newest commit on the current branch, which suggests a pull request's title.
     * `defaultBranch`: the repository's main line (origin's HEAD, else a local main or master), when known.
     */
    'git.branches': {
      input: z.object({ workspaceId: z.string() }),
      output: z.object({ current: z.string().nullable(), branches: z.array(z.string()), lastCommit: z.string().nullable(), defaultBranch: z.string().nullable() }),
    },
    'git.checkout': { input: z.object({ workspaceId: z.string(), branch: z.string().min(1).max(250), create: z.boolean() }), output: Ok },
    'git.stage': { input: z.object({ workspaceId: z.string(), paths: z.array(z.string().min(1).max(4096)).max(10_000), staged: z.boolean() }), output: Ok },
    /** Commits what is staged, as the person's git author (Settings) or the repository's configured one. */
    'git.commit': { input: z.object({ workspaceId: z.string(), message: z.string().min(1).max(20_000) }), output: z.object({ commit: z.string() }) },
    'git.push': { input: z.object({ workspaceId: z.string() }), output: Ok },
    /** Rejects one hunk in the Diff pane: `patch` is the file's header lines from `workspaces.diff` plus that hunk. */
    'git.revertHunk': { input: z.object({ workspaceId: z.string(), patch: z.string().min(1).max(2_000_000) }), output: Ok },
    'git.pullRequest': {
      input: z.object({ workspaceId: z.string(), title: z.string().min(1).max(256), body: z.string().max(60_000), base: z.string().max(250).optional() }),
      output: z.object({ url: z.string() }),
    },
    /**
     * `dir`: the folder the shell starts in, relative to the workspace root (Files › Open in terminal); the root when
     * absent. `pane`: the session beside which it shows, and the tab's key (panes.ts), so the assistant can work in it.
     */
    'terminals.open': {
      input: z.object({ workspaceId: z.string(), cols: TerminalSize, rows: TerminalSize, dir: z.string().min(1).max(4096).optional(), pane: z.object({ sessionId: z.string(), key: z.string().min(1).max(40) }).optional() }),
      output: z.object({ terminalId: z.string() }),
    },
    'terminals.write': { input: z.object({ terminalId: z.string(), data: z.string().max(65_536) }), output: Ok },
    /** The person ran `command` here with a code block's Play button: the session's assistant hears how it went. Sent just before the command is. */
    'terminals.watch': { input: z.object({ terminalId: z.string(), command: z.string().max(65_536), title: z.string().max(300) }), output: Ok },
    /** Whether a program runs in the terminal, and whether it reads a line unseen (a password); null where that can't be told. */
    'terminals.status': { input: z.object({ terminalId: z.string() }), output: z.object({ busy: z.boolean(), secret: z.boolean() }).nullable() },
    'terminals.resize': { input: z.object({ terminalId: z.string(), cols: TerminalSize, rows: TerminalSize }), output: Ok },
    'terminals.close': { input: z.object({ terminalId: z.string() }), output: Ok },
    /**
     * Shows a terminal on this connection again after its last one went away (a terminal outlives its connection for a
     * few minutes): the output since the first `since` characters, or all that was kept (`truncated`).
     */
    'terminals.attach': {
      input: z.object({ terminalId: z.string(), since: z.number().int().nonnegative() }),
      output: z.object({ data: z.string(), truncated: z.boolean() }),
    },
    /** One square of the map a places card shows (OpenStreetMap), fetched and kept by the backend. */
    'maps.tile': { input: z.object({ z: z.number().int().min(1).max(19), x: z.number().int().nonnegative(), y: z.number().int().nonnegative() }), output: z.object({ dataBase64: z.string() }) },
    /** What a link to a well-known site points at (link-card.ts), from that site's public API; null when it is no such page or can't be asked. */
    'links.card': { input: z.object({ url: z.string().max(2_000) }), output: z.object({ card: LinkCard.nullable() }) },
    /** This app can show panes and answer `panes.ask`: sessions written to from it get the Panes tool from their first message. */
    'panes.able': { input: z.object({}), output: Ok },
    /** This window shows the session with its panes (`ready`), and answers `panes.ask` for it, or no longer does. */
    'panes.ready': { input: z.object({ sessionId: z.string(), ready: z.boolean() }), output: Ok },
    'panes.answer': { input: z.object({ askId: z.string(), answer: PaneAnswer }), output: Ok },
    /** A background command's output from character `since` on (`offset` is where the next read starts). */
    'tasks.output': {
      input: z.object({ sessionId: z.string(), taskId: z.string(), since: z.number().int().nonnegative() }),
      output: z.object({ output: z.string(), offset: z.number().int(), truncated: z.boolean(), running: z.boolean(), exitCode: z.number().int().nullable() }),
    },
    /** Stops a background command, a sub-agent or a loop. */
    'tasks.stop': { input: z.object({ sessionId: z.string(), taskId: z.string() }), output: Ok },
    /**
     * `/loop` (Code and Cowork): sends `prompt` now, or as soon as the session is idle, and again every `intervalMs`
     * (rounded up to the shortest interval, which `intervalMs` in the answer reflects). Listed in Background tasks.
     */
    'loops.start': {
      input: z.object({ sessionId: z.string(), prompt: z.string().trim().min(1).max(20_000), intervalMs: z.number().int().positive().max(LOOP_MAX_INTERVAL_MS) }),
      output: z.object({ taskId: z.string(), intervalMs: z.number().int() }),
    },
    /** `/loop stop [n|id]`: stops the session's loops, or the one `target` names (its number among the running loops, or its id). */
    'loops.stop': { input: z.object({ sessionId: z.string(), target: z.string().max(200).nullable() }), output: z.object({ stopped: z.number().int() }) },
    /** Reminders, scheduled tasks and watches of the person's: active first, by when they are due. */
    'scheduled.list': { input: Empty, output: z.array(ScheduledItem) },
    'scheduled.create': { input: z.object({ item: ScheduledDraft, timeZone: z.string().max(60).optional() }), output: ScheduledItem },
    'scheduled.update': { input: z.object({ id: z.string(), patch: ScheduledDraft.partial(), paused: z.boolean().optional(), timeZone: z.string().max(60).optional() }), output: ScheduledItem },
    'scheduled.remove': { input: Id, output: Ok },
    /** Runs it once now, besides its times. */
    'scheduled.run': { input: Id, output: Ok },
    /** Quiz questions that come back days later: those due now, and how many there are in all. */
    'practice.list': { input: Empty, output: z.object({ due: z.array(PracticeCard), total: z.number().int(), nextAt: z.number().nullable() }) },
    'practice.add': { input: z.object({ cards: z.array(PracticeDraft).min(1).max(50) }), output: z.object({ added: z.number().int() }) },
    'practice.answer': { input: z.object({ id: z.string(), right: z.boolean() }), output: Ok },
    'practice.remove': { input: Id, output: Ok },
    /** Notifications with the page closed: the key a browser subscribes with (null where this backend can't push: the desktop's own), its subscription, and a test. */
    'push.key': { input: Empty, output: z.object({ key: z.string().nullable() }) },
    'push.subscribe': { input: z.object({ endpoint: z.string().url().max(2000), p256dh: z.string().max(200), auth: z.string().max(100) }), output: Ok },
    'push.unsubscribe': { input: z.object({ endpoint: z.string().max(2000) }), output: Ok },
    'push.test': { input: Empty, output: z.object({ sent: z.number().int() }) },

    /** An iPhone or iPad to notify with the app closed, and a test. */
    'phones.register': { input: PhoneRegistration, output: Ok },
    'phones.unregister': { input: z.object({ token: z.string().max(200) }), output: Ok },
    /** The phone shows a running chat on its lock screen under `token`, and is told how it goes on until it ends. With `key`, also in words, sealed with it. False: it won't be told, so it shouldn't show it. */
    'phones.follow': { input: z.object({ conversation: z.string().max(200), token: PhoneRegistration.shape.token, sandbox: z.boolean(), key: PhoneRegistration.shape.key.optional(), state: LiveProgressState }), output: z.object({ following: z.boolean() }) },
    'phones.test': { input: Empty, output: z.object({ sent: z.number().int() }) },
    /** Unsent messages, the same on all the person's devices. `origin` names the window that typed, which needs no echo. */
    'drafts.list': { input: Empty, output: z.array(Draft) },
    'drafts.save': { input: Draft.omit({ at: true }).extend({ origin: z.string().max(100) }), output: z.object({ at: z.number() }) },
    /**
     * The last message the person read to the end of in a conversation, on any device; null when nothing is known. It is
     * theirs alone and kept here, also for a co-op session that lives elsewhere (so it isn't a call on the session).
     */
    'reading.get': { input: z.object({ conversation: z.string().max(200) }), output: z.object({ messageId: z.string().nullable() }) },
    'reading.set': { input: z.object({ conversation: z.string().max(200), messageId: z.string().max(200) }), output: Ok },
    'savedPrompts.list': { input: Empty, output: z.array(SavedPrompt) },
    /** Adds one, or changes the one `id` names. */
    'savedPrompts.save': { input: SavedPromptDraft.extend({ id: z.string().optional() }), output: SavedPrompt },
    'savedPrompts.remove': { input: Id, output: Ok },

    /** Drops the session's finished background tasks from the list. */
    'tasks.clear': { input: z.object({ sessionId: z.string() }), output: Ok },

    'files.upload': {
      input: z.object({ name: z.string().min(1).max(255), mime: z.string().min(1).max(200), dataBase64: z.string().max(46_000_000), sessionId: z.string().optional() }),
      output: FileRef,
    },
    'files.get': { input: Id, output: FileRef },
    'files.extractText': { input: Id, output: z.object({ text: z.string(), truncated: z.boolean() }) },

    'projects.list': { input: Empty, output: z.array(Project.extend({ fileCount: z.number().int(), sessionCount: z.number().int() })) },
    'projects.get': { input: Id, output: Project.extend({ files: z.array(FileRef) }) },
    'projects.create': { input: z.object({ name: z.string().min(1).max(120), description: z.string().max(2000).default('') }), output: Project },
    'projects.update': {
      input: z.object({ id: z.string(), name: z.string().min(1).max(120).optional(), description: z.string().max(2000).optional(), instructions: z.string().max(100_000).optional(), pinned: z.boolean().optional() }),
      output: Project,
    },
    'projects.delete': { input: Id, output: Ok },
    'projects.addFile': { input: z.object({ projectId: z.string(), fileId: z.string() }), output: FileRef },
    'projects.removeFile': { input: z.object({ projectId: z.string(), fileId: z.string() }), output: Ok },

    /** Connectors and their tools; asking starts connecting the servers not tried yet (updates follow as `mcp.changed`). */
    'mcp.status': { input: Empty, output: z.array(McpServerStatus) },
    /** Connects one server now, e.g. after editing it. */
    'mcp.test': { input: z.object({ name: McpServerName }), output: McpServerStatus },
    /** Desktop: Claude Code's servers (`~/.claude.json`, its projects, and `.mcp.json` in this person's local folders), converted. Nothing is written. */
    'mcp.import': { input: Empty, output: z.array(McpImportEntry) },
    /** A connector's recent log lines (its stderr, connections, failures), credentials masked. */
    'mcp.logs': { input: z.object({ name: McpServerName }), output: z.object({ lines: z.array(z.string()) }) },
    /**
     * Starts an OAuth connector's sign-in: the page to open, where the person signs in. Its status shows `signIn: 'waiting'`
     * until the authorization server sends them back (then it connects) or the sign-in is cancelled or times out.
     */
    'mcp.signIn': { input: z.object({ name: McpServerName }), output: z.object({ url: z.string() }) },
    'mcp.cancelSignIn': { input: z.object({ name: McpServerName }), output: Ok },
    /** Forgets an OAuth connector's tokens; it needs signing in again. */
    'mcp.signOut': { input: z.object({ name: McpServerName }), output: Ok },

    /** The person's own connectors (Customize › Connectors › Your connectors); their status comes with `mcp.status`. */
    'connectors.list': { input: Empty, output: z.array(PersonalConnectorView) },
    /** Adds or changes one; its values stay on the server, encrypted, and never come back. */
    'connectors.save': { input: PersonalConnectorInput, output: PersonalConnector },
    'connectors.remove': { input: Id, output: Ok },
    /** Connects one now, e.g. after editing it or allowing it on a computer. */
    'connectors.test': { input: Id, output: McpServerStatus },
    /** Starts an OAuth connector's sign-in, as `mcp.signIn` does for an admin's. */
    'connectors.signIn': { input: Id, output: z.object({ url: z.string() }) },
    /** Its recent log lines (what its program writes to stderr, connections, failures), credentials masked. */
    'connectors.logs': { input: Id, output: z.object({ lines: z.array(z.string()) }) },
    /** Desktop signed in to a server: Claude Code's connectors on this computer, converted. Nothing is written. */
    'connectors.import': { input: Empty, output: z.array(McpImportEntry) },
    /** Settings › Admin › Developer: the newest recorded provider requests first (while `developer.inspector` is on). */
    'developer.requests': { input: Empty, output: z.array(InspectedRequest) },
    'developer.clearRequests': { input: Empty, output: Ok },
    /** Reconnects every connector and has windows read skills, commands, agents and plugins again. */
    'developer.reload': { input: Empty, output: Ok },

    'artifacts.list': { input: z.object({ sessionId: z.string() }), output: z.array(ArtifactSummary) },
    'artifacts.get': { input: z.object({ id: z.string(), version: z.number().int().positive().optional() }), output: ArtifactSummary.extend({ content: ArtifactVersion }) },
    /**
     * What the person has picked or entered in an artifact's page, as the page last reported it (JSON text): the
     * assistant is told with the next message and can read it with ArtifactState. Kept while the backend runs. `initial`:
     * reported before the person touched the page (its defaults, on every opening), which never replaces what they set.
     */
    'artifacts.setState': { input: z.object({ id: z.string(), version: z.number().int().positive(), state: z.string().max(ARTIFACT_STATE_MAX), initial: z.boolean().optional() }), output: Ok },
    /** The person's widgets (artifacts of type `widget`), for their devices to choose from. */
    'widgets.list': { input: Empty, output: z.array(WidgetSummary) },
    /** A widget as it stands, after taking what was set in it on this device: the later of the two sides stays. */
    'widgets.sync': { input: WidgetSync, output: WidgetCopy },
    /** An address for a widget's preview, from the hosts its script names; the devices read theirs themselves. */
    'widgets.fetch': { input: WidgetFetch, output: WidgetAnswer },
    /** A widget's question to the person's model, a limited number of times a day. */
    'widgets.ask': { input: z.object({ id: z.string(), prompt: z.string().min(1).max(20_000), system: z.string().max(4000).optional() }), output: z.object({ text: z.string() }) },
    /** The person's artifacts across their chats, most recently updated first; `cursor` is the previous page's `nextCursor`. */
    'artifacts.listAll': {
      input: z.object({ limit: z.number().int().positive().max(200).default(60), cursor: z.string().regex(/^\d+:[\w-]+$/).optional(), type: ArtifactType.optional() }),
      output: z.object({ items: z.array(ArtifactListItem), nextCursor: z.string().nullable() }),
    },

    // Memory (Settings › Memory): always the signed-in person's own.
    'memory.list': { input: Empty, output: z.object({ entries: z.array(MemoryEntry) }) },
    'memory.get': { input: Id, output: MemoryEntry },
    /** A fixed entry (Preferences, Profile) is emptied rather than removed. */
    'memory.delete': { input: Id, output: Ok },
    /**
     * "Tell Atelier what to change": a model updates memory from the person's words, only `entryId` when given, or only
     * a fixed section (Preferences, Profile) not written yet. `model` is the person's choice for this request (one they
     * can use); without it the server picks (the small model, else the chat defaults, else the first available).
     */
    'memory.instruct': {
      input: z.object({ text: z.string().trim().min(1).max(4_000), entryId: z.string().optional(), section: MemorySection.optional(), model: z.string().min(1).optional() }),
      output: z.object({ changes: z.array(MemoryChange) }),
    },
    /**
     * An entry edited by hand: `id`, or a fixed `section` (Preferences, Profile) not written yet. Only while the
     * administrator allows it (`memory.manualEditing`); `details` holds one fact per line.
     */
    'memory.update': {
      input: z.object({
        id: z.string().optional(),
        section: MemorySection.optional(),
        title: z.string().trim().min(1).max(MEMORY_TITLE_MAX).optional(),
        summary: z.string().max(MEMORY_SUMMARY_MAX).optional(),
        details: z.string().max(MEMORY_DETAILS_MAX).optional(),
      }),
      output: MemoryEntry,
    },
    /**
     * Memory exported from another assistant, pasted in: a model (`model` as for `memory.instruct`) merges it into the
     * person's memory. The page sends a long export in parts (`splitMemoryExport`) to show progress; a longer part is
     * split here too.
     */
    'memory.import': {
      input: z.object({ text: z.string().trim().min(1).max(200_000), model: z.string().min(1).optional() }),
      output: z.object({ changes: z.array(MemoryChange) }),
    },
    /** Dictation (ARCHITECTURE §27): whether it works for this person, and with which service. */
    'dictation.status': { input: Empty, output: DictationStatus },
    /** Gets Atelier's own speech model ready (it is fetched the first time); progress comes as `dictation.changed`. */
    'dictation.prepare': { input: Empty, output: DictationStatus },
    /** Starts listening; the words come to this connection as `dictation.update`. One at a time per connection. */
    'dictation.start': { input: DictationStart, output: z.object({ id: z.string(), live: z.boolean() }) },
    'dictation.audio': { input: DictationAudio, output: Ok },
    /** Stops listening and answers with everything said, once the service has heard the rest. */
    'dictation.stop': { input: z.object({ id: DictationId }), output: z.object({ text: z.string() }) },
    /** Stops listening and keeps nothing. */
    'dictation.cancel': { input: z.object({ id: DictationId }), output: Ok },
    /** Decision models (ARCHITECTURE §28): which one this backend asks, and for admins every one to choose from. */
    'decisions.status': { input: Empty, output: DecisionStatus },
    /** Asks the decision model: the Decide window and `atelier decide`. A `source` other than the backend's is for admins. */
    'decisions.decide': { input: DecideInput, output: DecideResult },
    /** Admins: checks a decision service before it is saved (its address, its key, its models). */
    'decisions.testService': { input: DecisionServiceDraft, output: DecisionServiceTest },
    /** Admins: adds or changes a decision service; a key in the draft is stored as a secret. */
    'decisions.saveService': { input: DecisionServiceDraft, output: DecisionStatus },
    'decisions.removeService': { input: Id, output: DecisionStatus },
    /** Admins: starts Auto mode's comparison with the reviewer afresh. */
    'decisions.resetComparison': { input: Empty, output: DecisionStatus },
  },
  events: {
    /** The person's memory changed (a chat saved something, a background update, another window). */
    'memory.changed': Empty,
    /** This connection's sign-in ended (logout elsewhere, password reset, account disabled). */
    'auth.signedOut': Empty,
    /** The screen lock was set, cleared, locked or unlocked (every window follows). */
    'lock.changed': ScreenLockStatus,
    'prefs.changed': UserPrefs,
    'account.changed': UserSummary,
    'session.event': z.object({ sessionId: z.string(), seq: z.number().int(), event: RunEvent }),
    'sessions.changed': SessionSummary,
    'sessions.removed': Id,
    /** Scheduled items came, went, ran or changed: read `scheduled.list` again. */
    'scheduled.changed': Empty,
    'practice.changed': Empty,
    /** A widget was made, changed, tapped on another device or given new content. */
    'widgets.changed': Empty,
    /** Something to notify the person of now (a reminder, a scheduled task's result). */
    notice: DeviceNotice,
    'groups.changed': z.array(SessionGroup),
    'drafts.changed': Draft.extend({ origin: z.string() }),
    'savedPrompts.changed': z.array(SavedPrompt),
    'settings.changed': SettingsSnapshot,
    'providers.changed': z.array(ProviderStatus),
    'models.changed': z.array(ModelInfo),
    'imageProviders.changed': z.array(ProviderStatus),
    'imageModels.changed': z.array(ImageModelInfo),
    'projects.changed': Empty,
    'workspaces.changed': z.array(WorkspaceSummary),
    /** One of the person's desktop devices came or went, or changed what it lends: read `account.devices` again. */
    'devices.changed': Empty,
    /** A phone just signed in with the person's QR code (`account.pairStart`): the window that shows the code says so. */
    'account.phonePaired': z.object({ name: z.string(), model: z.string(), appVersion: z.string() }),
    /** A session's side chats changed (one started, or one's title): its windows read the list again. */
    'sideChats.changed': z.object({ sessionId: z.string() }),
    /** A connection needs the person: trust a host key, or give a password (answer with `ssh.answer`). */
    'ssh.prompt': SshPrompt,
    /** A prompt is no longer waiting (answered elsewhere, or it timed out). */
    'ssh.promptClosed': Id,
    /** The server is about to restart into a new version (`installing`), or the install didn't happen: apps say so calmly instead of "connection lost". */
    'server.updating': z.object({ installing: z.boolean(), version: z.string().nullable() }),
    'mcp.changed': z.array(McpServerStatus),
    /** Skills, commands, agents or plugin installs changed in this machine's folders: lists should be read again. */
    'extensions.changed': Empty,
    /** To admins only, while the inspector is on. */
    'developer.request': InspectedRequest,
    /** Terminal output, only to the connection that opened the terminal. */
    'terminals.data': z.object({ terminalId: z.string(), data: z.string() }),
    'terminals.exit': z.object({ terminalId: z.string(), code: z.number().nullable() }),
    /** The assistant asks what the panes beside a session show, only on the connection that shows it (answer with `panes.answer`). */
    'panes.ask': z.object({ askId: z.string(), sessionId: z.string(), ask: PaneAsk }),
    /** Dictation's words so far, only to the connection that dictates. */
    'dictation.update': DictationUpdate,
    /** Dictation's status changed here (the speech model's download, a provider added): `dictation.status` again. */
    'dictation.changed': DictationStatus,
    /** Decision models changed here (a provider or service added, the choice, the comparison): as `decisions.status` answers. */
    'decisions.changed': DecisionStatus,
  },
} as const satisfies Contract;

export type AppContract = typeof contract;
type ProcedureName = keyof AppContract['procedures'];

/** Callable without signing in. */
export const PUBLIC_PROCEDURES: ReadonlySet<ProcedureName> = new Set<ProcedureName>([
  'app.info',
  'auth.status',
  'auth.setup',
  'auth.login',
  'auth.checkInvite',
  'auth.acceptInvite',
  'auth.signup',
  'auth.setupLocal',
  'auth.localSignIn',
  'auth.terminalStart',
  'auth.terminalPoll',
  'lock.status',
  'lock.unlock',
]);

/** Callable while the screen lock is on; everything else is refused until it is unlocked. */
export const LOCKED_PROCEDURES: ReadonlySet<ProcedureName> = PUBLIC_PROCEDURES;

/** Callable by admins only: providers, models, system settings, secrets, users, invites and connectors. */
export const ADMIN_PROCEDURES: ReadonlySet<ProcedureName> = new Set<ProcedureName>([
  'shares.list',
  'shares.create',
  'shares.revoke',
  'shares.forget',
  'shares.redeem',
  'shares.received',
  'settings.set',
  'settings.reset',
  'limits.everyone',
  'oidc.list',
  'oidc.save',
  'oidc.remove',
  'secrets.list',
  'secrets.set',
  'secrets.delete',
  'chatgpt.status',
  'chatgpt.signIn',
  'chatgpt.cancel',
  'chatgpt.signOut',
  'copilot.status',
  'providers.planUsage',
  'copilot.signIn',
  'copilot.cancel',
  'copilot.signOut',
  'openrouter.connect',
  'openrouter.status',
  'openrouter.cancel',
  'providers.status',
  'providers.detect',
  'providers.test',
  'search.test',
  'providers.save',
  'providers.remove',
  'providers.refresh',
  'models.probeTools',
  'models.calculate',
  'imageProviders.status',
  'imageProviders.detect',
  'imageProviders.test',
  'imageProviders.tryImage',
  'imageProviders.trySound',
  'imageProviders.save',
  'imageProviders.remove',
  'imageProviders.refresh',
  'imageProviders.parseWorkflow',
  'imageProviders.savedWorkflows',
  'decisions.testService',
  'decisions.saveService',
  'decisions.removeService',
  'decisions.resetComparison',
  'users.list',
  'users.create',
  'users.update',
  'users.resetPassword',
  'users.delete',
  'invites.list',
  'invites.create',
  'invites.revoke',
  'audit.list',
  'audit.export',
  'server.updates',
  'server.update',
  'instructions.get',
  'instructions.set',
  'plugins.setEnabled',
  'plugins.browse',
  'plugins.install',
  'plugins.uninstall',
  'skills.install',
  'skills.uninstall',
  'mcp.test',
  'mcp.import',
  'mcp.logs',
  'mcp.signIn',
  'mcp.cancelSignIn',
  'mcp.signOut',
  'developer.requests',
  'developer.clearRequests',
  'developer.reload',
  'lock.set',
  'lock.clear',
  'lock.setAutoLock',
]);
