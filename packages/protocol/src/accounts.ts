/**
 * Accounts, sessions, devices and per-user preferences (ARCHITECTURE §21). System-wide settings live in
 * `settings.ts` and are admin-only; everything here belongs to one user.
 */
import { z } from 'zod';
import { Mode, ModelOverride, SignupPolicy, type SafeguardCategories, type SafeguardsSettings } from './settings.ts';
import { TemporaryMode } from './domain.ts';
import { SshConnection } from './ssh.ts';
import { UserLimits } from './limits.ts';
import { DeviceLending } from './device-link.ts';
import { PersonalConnector } from './mcp.ts';
import { ShortcutPrefs } from './shortcuts.ts';

export const UserRole = z.enum(['admin', 'user', 'pending']);
export type UserRole = z.infer<typeof UserRole>;

export const Username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{1,31}$/, '2–32 characters: letters, digits, dot, dash or underscore');
export const Password = z.string().min(8, 'At least 8 characters').max(256);

/** An admin's per-person override of the system safeguards setting. */
export const SafeguardsOverride = z.enum(['inherit', 'on', 'off']);
export type SafeguardsOverride = z.infer<typeof SafeguardsOverride>;

/**
 * What the optional safeguards cover for one person: their override, or the system switch when it is `inherit`. Null
 * when nothing applies, also when they are on with every category off and the adult profile.
 */
export function effectiveSafeguards(
  system: SafeguardsSettings,
  person: SafeguardsOverride,
): { categories: (keyof SafeguardCategories)[]; younger: boolean } | null {
  const on = person === 'inherit' ? system.enabled : person === 'on';
  const categories = (Object.keys(system.categories) as (keyof SafeguardCategories)[]).filter(
    (c) => system.categories[c],
  );
  const younger = system.profile === 'younger';
  return on && (categories.length > 0 || younger) ? { categories, younger } : null;
}

export const UserSummary = z.object({
  id: z.string(),
  username: z.string(),
  name: z.string(),
  role: UserRole,
  /** Blob sha256 of the profile photo. */
  avatar: z.string().nullable(),
  mustChangePassword: z.boolean(),
  /** False for an account made through an identity provider, until its owner sets one in Settings › Account. */
  hasPassword: z.boolean(),
  disabled: z.boolean(),
  /** Admin-set: `inherit` follows the system safeguards setting. */
  safeguards: SafeguardsOverride,
  /** Admin-set: this person's own usage limits over the system's (absent on servers from before limits). */
  limits: UserLimits.optional(),
  createdAt: z.number(),
  lastActiveAt: z.number().nullable(),
});
export type UserSummary = z.infer<typeof UserSummary>;

/**
 * Who a sign-in is for: a browser (cookie), the desktop app or the terminal app (each keeps its own token), the phone app,
 * or the browser extension (Atelier for Chrome or Firefox) signed in to a server by itself: it may only call what its
 * side panel may (`panelMayCall`).
 */
export const ClientKind = z.enum(['web', 'desktop', 'cli', 'mobile', 'extension']);
export type ClientKind = z.infer<typeof ClientKind>;

export const AuthSessionSummary = z.object({
  id: z.string(),
  clientKind: ClientKind,
  userAgent: z.string(),
  ip: z.string(),
  createdAt: z.number(),
  lastSeenAt: z.number(),
  /** The session this connection uses. */
  current: z.boolean(),
});
export type AuthSessionSummary = z.infer<typeof AuthSessionSummary>;

export const DeviceSummary = z.object({
  id: z.string(),
  name: z.string(),
  platform: z.string(),
  createdAt: z.number(),
  lastSeenAt: z.number(),
  /** The device this connection comes from. */
  current: z.boolean(),
  online: z.boolean(),
  /** While its link is up: what it lends this server, and what the person allowed it to do here. */
  services: z.array(z.string()).optional(),
  lending: DeviceLending.optional(),
});
export type DeviceSummary = z.infer<typeof DeviceSummary>;

/** Crockford's base32 has no I, L, O or U, so a typed I or L can only mean 1 and O only 0. */
export const INVITE_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The 16 symbols (80 bits) of an invite code however it was typed, or null when it can't be one. */
export function normalizeInviteCode(input: string): string | null {
  const code = input
    .toUpperCase()
    .replace(/[\s\-\u2010-\u2015]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(code) ? code : null;
}

/** `A1B2C3D4E5F6G7H8` → `A1B2-C3D4-E5F6-G7H8`. */
/**
 * Signing in a terminal through the browser (ARCHITECTURE §25): the terminal asks for a code, shows it with a link, and
 * a person signed in on the server approves it on its /link page. 8 symbols (40 bits) of the invite codes' alphabet,
 * shown as two groups of four; a request lasts 10 minutes and gives out its token once.
 */
export const TERMINAL_CODE_LENGTH = 8;
export const TERMINAL_SIGN_IN_PATH = '/link';

/** The 8 symbols of a terminal sign-in code however it was typed, or null when it can't be one. */
export function normalizeTerminalCode(input: string): string | null {
  const code = input
    .toUpperCase()
    .replace(/[\s\-\u2010-\u2015]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(code) ? code : null;
}

export const TerminalSignInStart = z.object({
  /** What the person compares on the page: `K7QF-3MZD`. */
  code: z.string(),
  /** Only the terminal knows it; it polls with it and gets the token once. */
  pollToken: z.string(),
  /** The page to open: `<server>/link`, and the same with the code filled in. */
  verifyUrl: z.string(),
  verifyUrlComplete: z.string(),
  expiresAt: z.number(),
  /** Seconds between polls. */
  interval: z.number(),
});
export type TerminalSignInStart = z.infer<typeof TerminalSignInStart>;

export const TerminalSignInPoll = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending') }),
  z.object({ state: z.literal('denied') }),
  z.object({ state: z.literal('expired') }),
  z.object({ state: z.literal('approved'), token: z.string(), user: UserSummary }),
]);
export type TerminalSignInPoll = z.infer<typeof TerminalSignInPoll>;

/**
 * Signing in the person's own phone with a QR code (ARCHITECTURE §25): a person signed in and at their screen asks for a
 * code (`account.pairStart`), which is a terminal sign-in approved in advance. The phone scans it and polls with its
 * token (`auth.terminalPoll`), once, within five minutes.
 */
export const PAIR_REQUEST_TTL_MS = 5 * 60_000;
export const PAIR_LINK_SCHEME = 'atelier';

export const PairStart = z.object({
  /** The secret in the QR code: whoever scans it before it expires signs in as this person, once. */
  pollToken: z.string(),
  /** Addresses a phone can try for this server, best first. */
  addresses: z.array(z.string()).min(1),
  expiresAt: z.number(),
});
export type PairStart = z.infer<typeof PairStart>;

/** What a QR code holds: `atelier://pair?token=…&server=https://…&server=http://192.168.1.20:7340`. */
export function pairingLink(addresses: readonly string[], pollToken: string): string {
  const query = new URLSearchParams();
  query.set('token', pollToken);
  for (const address of addresses) query.append('server', address);
  return `${PAIR_LINK_SCHEME}://pair?${query.toString()}`;
}

/** The token and addresses a pairing link holds, or null when `text` is something else. */
export function parsePairingLink(text: string): { pollToken: string; addresses: string[] } | null {
  const url = URL.parse(text.trim());
  if (!url || url.protocol !== `${PAIR_LINK_SCHEME}:` || url.hostname !== 'pair') return null;
  const pollToken = url.searchParams.get('token') ?? '';
  const addresses = url.searchParams.getAll('server').filter((a) => /^https?:\/\//.test(a));
  return pollToken.length >= 16 && addresses.length > 0 ? { pollToken, addresses } : null;
}

/** What the /link page shows about a request before the person approves it. */
export const TerminalSignInRequest = z.object({
  code: z.string(),
  deviceName: z.string(),
  platform: z.string(),
  ip: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
});
export type TerminalSignInRequest = z.infer<typeof TerminalSignInRequest>;

export function formatInviteCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-');
}

export const InviteSummary = z.object({
  id: z.string(),
  role: z.enum(['admin', 'user']),
  /** The last group of an invite code, so admins can tell codes apart; null for invite links made before codes. */
  hint: z.string().nullable(),
  createdAt: z.number(),
  expiresAt: z.number(),
  usedAt: z.number().nullable(),
  usedBy: z.string().nullable(),
});
export type InviteSummary = z.infer<typeof InviteSummary>;

/** Where browsers go through an identity provider (OpenID Connect): `<path>/<id>/start` and `<path>/<id>/callback`. */
export const OIDC_PATH = '/api/auth/oidc';

/** An identity provider's button on the sign-in page. */
export const OidcSignInOption = z.object({ id: z.string(), name: z.string() });
export type OidcSignInOption = z.infer<typeof OidcSignInOption>;

/** Someone the provider vouches for who has no account here: turned away, waiting for an admin, or let straight in. */
export const OidcNewAccounts = z.enum(['none', 'pending', 'user']);
export type OidcNewAccounts = z.infer<typeof OidcNewAccounts>;

/** An identity provider as admins see it (Settings › Admin › Server). */
export const OidcProviderSummary = OidcSignInOption.extend({
  issuer: z.string(),
  clientId: z.string(),
  /** The client secret's masked tail; null for a public client. */
  secret: z.string().nullable(),
  newAccounts: OidcNewAccounts,
  /** How many accounts sign in with it. */
  people: z.number(),
});
export type OidcProviderSummary = z.infer<typeof OidcProviderSummary>;

export const OidcProviderInput = z.object({
  /** The provider to change; without it a new one is added, under `oidcProviderId(name)`. */
  id: z.string().max(40).optional(),
  name: z.string().trim().min(1).max(60),
  issuer: z.url().trim().max(2048),
  clientId: z.string().trim().min(1).max(512),
  /** A new client secret; left out keeps the stored one, empty removes it (a public client). */
  clientSecret: z.string().max(4096).optional(),
  newAccounts: OidcNewAccounts,
});
export type OidcProviderInput = z.infer<typeof OidcProviderInput>;

/** A sign-in with an identity provider connected to the person's account. */
export const IdentitySummary = z.object({
  id: z.string(),
  providerId: z.string(),
  provider: z.string(),
  /** Who the provider says they are there (an email address or username). */
  label: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.number().nullable(),
});
export type IdentitySummary = z.infer<typeof IdentitySummary>;

/** The id a new provider gets from its name. It is part of the redirect URI, so it stays when the name changes. */
export function oidcProviderId(name: string): string {
  const id = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return id || 'sso';
}

/** The port other devices reach a shared desktop app at (Settings › Connection); 7340 is the one apps look for. */
export const SharePort = z.number().int().min(1024).max(65535);

/**
 * "Share on your network": the desktop app's own backend is a server for the other devices on the network too, signed in
 * to as its one person with a password (Settings › Connection). Changed only from this computer.
 */
export const NetworkShare = z.object({
  /** The person turned it on. It may still have failed to start: see `error`. */
  enabled: z.boolean(),
  port: SharePort,
  /** It answers on the network now. */
  listening: z.boolean(),
  /** Why it doesn't, in words for the person ("Port 7340 is in use by another program."). */
  error: z.string().nullable(),
  /** The addresses other devices open, most useful first: `http://192.168.1.20:7340`, `http://studio.local:7340`. */
  addresses: z.array(z.string()),
  /** What they sign in with: the person's username, and the password chosen here (none yet: false). */
  username: z.string(),
  passwordSet: z.boolean(),
  /** Sign-ins from the network that still work. */
  signedIn: z.number().int(),
});
export type NetworkShare = z.infer<typeof NetworkShare>;

export const NetworkShareChange = z.object({
  enabled: z.boolean(),
  port: SharePort.optional(),
  /** Needed to turn it on until a password was chosen; a new one signs every device on the network out. */
  password: Password.optional(),
});
export type NetworkShareChange = z.infer<typeof NetworkShareChange>;

export const AuthStatus = z.object({
  /** No account exists yet: the first one created becomes the admin. */
  setupRequired: z.boolean(),
  signup: SignupPolicy,
  /** The signed-in user of this connection, if any. */
  user: UserSummary.nullable(),
  /** The desktop app's own backend ("Run on this computer"): one person, no password, no sign-in screen. */
  local: z.boolean(),
  /** Identity providers this server signs people in with; browsers offer them on the sign-in page. */
  oidc: z.array(OidcSignInOption),
  /** A desktop app's own computer, shared on the network: its one person signs in with its password, nothing else (no invites, sign-up or passkeys). */
  passwordOnly: z.boolean().optional(),
});
export type AuthStatus = z.infer<typeof AuthStatus>;

/** The optional screen lock of the desktop app's own backend: a PIN of 4–8 digits or a password. */
export const ScreenLockKind = z.enum(['pin', 'password']);
export type ScreenLockKind = z.infer<typeof ScreenLockKind>;

export const LOCK_PIN_RE = /^\d{4,8}$/;
export const LOCK_PASSWORD_MIN = 6;

/** A new PIN or password, checked against its kind. */
export const NewScreenLock = z.object({ kind: ScreenLockKind, secret: z.string().max(256) }).superRefine((v, ctx) => {
  if (v.kind === 'pin' && !LOCK_PIN_RE.test(v.secret))
    ctx.addIssue({ code: 'custom', path: ['secret'], message: 'Use 4 to 8 digits.' });
  if (v.kind === 'password' && v.secret.length < LOCK_PASSWORD_MIN)
    ctx.addIssue({ code: 'custom', path: ['secret'], message: `At least ${LOCK_PASSWORD_MIN} characters.` });
});
export type NewScreenLock = z.infer<typeof NewScreenLock>;

export const AUTO_LOCK_MINUTES = [0, 5, 15, 30, 60] as const;
export const AutoLockMinutes = z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30), z.literal(60)]);
export type AutoLockMinutes = z.infer<typeof AutoLockMinutes>;

export const ScreenLockStatus = z.object({
  /** Off unless the person set a PIN or password. */
  enabled: z.boolean(),
  kind: ScreenLockKind.nullable(),
  /** Locks after this many minutes without input in any window; 0 is never. */
  autoLockMinutes: AutoLockMinutes,
  locked: z.boolean(),
  /** After too many wrong tries: when the next one is accepted (ms since epoch), else null. */
  retryAt: z.number().nullable(),
});
export type ScreenLockStatus = z.infer<typeof ScreenLockStatus>;

/** A syntax theme: `atelier-light`, `atelier-dark` or one of Shiki's bundled theme ids. */
const SyntaxTheme = z.string().regex(/^[a-z0-9-]{1,64}$/, 'Not a syntax theme id');

/** Per-user preferences. Keys are added in the milestone that uses them. */
export const PasskeySummary = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.number().nullable(),
});
export type PasskeySummary = z.infer<typeof PasskeySummary>;

export const TranscriptView = z.enum(['normal', 'thinking', 'verbose']);
export type TranscriptView = z.infer<typeof TranscriptView>;

export const SidebarEnvironment = z.enum(['local', 'cloud', 'remote', 'ssh']);
export type SidebarEnvironment = z.infer<typeof SidebarEnvironment>;

/** How the Code and Cowork session lists are shown (the sidebar's view options). */
export const SidebarView = z.object({
  /** Archived sessions are shown only when asked for. */
  status: z.enum(['active', 'archived', 'all']).default('active'),
  /** Which environments' sessions are listed. */
  environments: z.array(SidebarEnvironment).default(['local', 'cloud', 'remote', 'ssh']),
  groupBy: z.enum(['date', 'folder', 'state', 'custom', 'none']).default('folder'),
  sortBy: z.enum(['name', 'created', 'activity']).default('activity'),
  showEmptyGroups: z.boolean().default(false),
});
export type SidebarView = z.infer<typeof SidebarView>;

/** The longest personal ATELIER.md, as long as the system AGENTS.md may be. */
export const PERSONAL_INSTRUCTIONS_MAX = 60_000;

export const CUSTOM_PERSONALITY_MAX = 4_000;
export const CUSTOM_PERSONALITY_LIMIT = 20;
export const CustomPersonality = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  name: z.string().trim().min(1).max(80),
  instructions: z.string().trim().min(1).max(CUSTOM_PERSONALITY_MAX),
});
export type CustomPersonality = z.infer<typeof CustomPersonality>;

/** One atomic preference so deleting a selected custom mode cannot leave a dangling selection. */
export const Personality = z
  .object({
    // An id this version doesn't know (0.1.9 had two other presets) falls back to the default.
    selected: z
      .preprocess(
        (value) => (typeof value === 'string' && !value.startsWith('custom:') && !['atelier', 'technical', 'relaxed'].includes(value) ? 'atelier' : value),
        z.union([z.enum(['atelier', 'technical', 'relaxed']), z.string().regex(/^custom:[a-zA-Z0-9_-]{1,64}$/)]),
      )
      .default('atelier'),
    customModes: z.array(CustomPersonality).max(CUSTOM_PERSONALITY_LIMIT).default([]),
  })
  .superRefine((value, ctx) => {
    if (new Set(value.customModes.map((mode) => mode.id)).size !== value.customModes.length)
      ctx.addIssue({ code: 'custom', path: ['customModes'], message: 'Custom mode ids must be unique.' });
    if (
      value.selected.startsWith('custom:') &&
      !value.customModes.some((mode) => `custom:${mode.id}` === value.selected)
    )
      ctx.addIssue({ code: 'custom', path: ['selected'], message: 'Choose an existing custom mode.' });
  });
export type Personality = z.infer<typeof Personality>;

export const UserPrefs = z.object({
  appearance: z
    .object({
      theme: z.enum(['system', 'light', 'dark']).default('system'),
      /** The assistant's replies. Sans since 0.10.19; Atelier Serif stays for greetings and titles. */
      chatFont: z.enum(['serif', 'sans', 'system', 'dyslexic']).default('sans'),
      /** Menus, the sidebar and panels. */
      interfaceFont: z.enum(['sans', 'system', 'dyslexic']).default('sans'),
      textSize: z.enum(['s', 'm', 'l']).default('m'),
      transcriptWidth: z.enum(['narrow', 'medium', 'wide']).default('medium'),
      motion: z.enum(['system', 'reduced']).default('system'),
    })
    .default({
      theme: 'system',
      chatFont: 'sans',
      interfaceFont: 'sans',
      textSize: 'm',
      transcriptWidth: 'medium',
      motion: 'system',
    }),
  code: z
    .object({
      /** An installed monospace font by name; empty uses the bundled one. Quotes would break out of the CSS string. */
      font: z
        .string()
        .max(100)
        .regex(/^[^"\\\p{Cc}]*$/u, 'Use the font’s name, without quotes')
        .default(''),
      /** Highlighting for code in the light and the dark app theme. */
      syntaxTheme: z
        .object({ light: SyntaxTheme.default('atelier-light'), dark: SyntaxTheme.default('atelier-dark') })
        .default({ light: 'atelier-light', dark: 'atelier-dark' }),
      /** How Code sessions open: tool cards as usual, thinking expanded too, or every call's details expanded. */
      transcriptView: TranscriptView.default('normal'),
      /** After a reply in Code and Cowork, a short guess at the next message shows in the message box (Tab puts it in). */
      suggestions: z.boolean().default(true),
      permanentGoalMode: z.boolean().default(false),
      /** Edit and Write get a short `reason` the permission card shows. Costs tokens on every edit, and a session keeps what it started with. */
      explainChanges: z.boolean().default(false),
    })
    .default({ font: '', syntaxTheme: { light: 'atelier-light', dark: 'atelier-dark' }, transcriptView: 'normal', suggestions: true, permanentGoalMode: false, explainChanges: false }),
  sidebar: SidebarView.default({
    status: 'active',
    environments: ['local', 'cloud', 'remote', 'ssh'],
    groupBy: 'folder',
    sortBy: 'activity',
    showEmptyGroups: false,
  }),
  remoteControl: z.boolean().default(true),
  thinking: z.boolean().default(true),
  language: z.string().default('en'),
  defaultMode: Mode.default('chat'),
  notifications: z
    .object({ taskFinished: z.boolean().default(true), permissionNeeded: z.boolean().default(true) })
    .default({ taskFinished: true, permissionNeeded: true }),
  /** How the assistant should address the person; the account name is used when empty. */
  callMe: z.string().max(80).default(''),
  personalization: z
    .object({
      instructions: z.string().max(20_000).default(''),
      responseStyle: z.enum(['default', 'concise', 'explanatory', 'formal']).default('default'),
      personality: Personality.default({ selected: 'atelier', customModes: [] }),
      /** The person's own ATELIER.md: a personal instruction file for their Code and Cowork sessions and sub-agents, kept by the backend so it works on a server too. */
      atelierMd: z.string().max(PERSONAL_INSTRUCTIONS_MAX).default(''),
    })
    .default({
      instructions: '',
      responseStyle: 'default',
      personality: { selected: 'atelier', customModes: [] },
      atelierMd: '',
    }),
  /** Preferred model per mode, chosen from the models the admin enabled and the person's own (personal providers). */
  models: z.object({ chat: z.string(), work: z.string(), code: z.string(), image: z.string(), video: z.string(), speech: z.string(), music: z.string(), sound: z.string(), rememberLast: z.boolean() }).partial().default({}),
  /** The person's own models (personal providers), by ref: how they call tools, as "Test tool calling" found. */
  personalModels: z.record(z.string(), ModelOverride.pick({ toolCalling: true })).default({}),
  /** Chat: the offer under a reply that used the sandbox to continue in Cowork; off once dismissed. */
  chat: z.object({ coworkOffer: z.boolean().default(true) }).default({ coworkOffer: true }),
  /** Rules this person approved with "Always allow" (Claude Code syntax), on top of the system rules. */
  permissions: z.object({ allow: z.array(z.string()).default([]) }).default({ allow: [] }),
  /** Conversations untouched for this many days are deleted (pinned ones stay); null keeps everything. */
  privacy: z
    .object({
      historyRetentionDays: z.number().int().min(1).max(3650).nullable().default(null),
      /** Temporary chats: `private` keeps them out of history and memory; `fresh` also leaves out everything personal. */
      temporaryChats: TemporaryMode.default('private'),
    })
    .default({ historyRetentionDays: null, temporaryChats: 'private' }),
  /** Commit author for the Code view's git bar; empty fields fall back to the repository's git config. */
  git: z
    .object({ authorName: z.string().max(200).default(''), authorEmail: z.string().max(320).default('') })
    .default({ authorName: '', authorEmail: '' }),
  /** Memory (Settings › Memory): searching past chats, remembering from chats, and whether sensitive topics may be kept. */
  memory: z
    .object({
      searchChats: z.boolean().default(true),
      generate: z.boolean().default(true),
      sensitive: z.boolean().default(false),
    })
    .default({ searchChats: true, generate: true, sensitive: false }),
  /** The SSH connections this person added in the desktop app (their passwords are secrets, kept apart). */
  ssh: z.object({ connections: z.array(SshConnection).default([]) }).default({ connections: [] }),
  /**
   * The "What's new" dialog: the version whose release notes this person last saw (null: none yet), and the one they had
   * before it, so the sidebar shows again everything that update brought.
   */
  whatsNew: z.object({ seen: z.string().max(40).nullable().default(null), from: z.string().max(40).nullable().default(null) }).default({ seen: null, from: null }),
  /** Keyboard shortcuts this person changed (Settings › Keyboard shortcuts); null turns one off. */
  shortcuts: ShortcutPrefs.default({}),
  /** This person's own connectors, without their values; written only through `connectors.*`, never `prefs.set`. */
  connectors: z.array(PersonalConnector).max(50).default([]),
  /**
   * Dictation (the message box's microphone): the language spoken (`auto`: the service hears it), and whether holding
   * the button or the shortcut records until it is let go (a click still starts and stops). The microphone is this
   * computer's own choice, kept in the window.
   */
  dictation: z
    .object({ language: z.string().regex(/^(auto|[a-z]{2})$/).default('auto'), holdToRecord: z.boolean().default(true) })
    .default({ language: 'auto', holdToRecord: true }),
  /** Claude Code plugins on this person's computers they switched on or off, over the admin's `enabledPlugins`. */
  plugins: z.object({ enabled: z.record(z.string(), z.boolean()).default({}) }).default({ enabled: {} }),
});
export type UserPrefs = z.infer<typeof UserPrefs>;

export function defaultUserPrefs(): UserPrefs {
  return UserPrefs.parse({});
}
