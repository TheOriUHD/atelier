/** Drizzle schema (SQLite via node:sqlite). Timestamps are epoch milliseconds. */
import type { Draft, LiveValue } from '@atelier/protocol';
import { sqliteTable, text, integer, real, index, primaryKey, uniqueIndex } from 'drizzle-orm/sqlite-core';

/** Accounts (ARCHITECTURE §21). The first account is the admin; data rows reference their owner. */
export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    /** Lowercase login name. */
    username: text('username').notNull(),
    name: text('name').notNull().default(''),
    role: text('role', { enum: ['admin', 'user', 'pending'] }).notNull(),
    passwordHash: text('password_hash').notNull(),
    /** Set for admin-created accounts and resets: the next login must choose a new password. */
    mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
    avatarBlob: text('avatar_blob'),
    /** Where the person is, as their latest device said (an IANA name): what "at 7 in the morning" goes by. */
    timeZone: text('time_zone'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    lastActiveAt: integer('last_active_at'),
    disabledAt: integer('disabled_at'),
    /** The admin's safeguards override for this person; `inherit` follows the system setting. */
    safeguards: text('safeguards', { enum: ['inherit', 'on', 'off'] }).notNull().default('inherit'),
    /** The admin's usage-limit override for this person as JSON (`UserLimits`); null follows the system limits. */
    limits: text('limits'),
  },
  (t) => [uniqueIndex('users_username').on(t.username)],
);

export const authSessions = sqliteTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    /** sha256 of the bearer token; the token itself is never stored. */
    tokenHash: text('token_hash').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientKind: text('client_kind', { enum: ['web', 'desktop', 'cli', 'mobile', 'extension'] }).notNull(),
    deviceId: text('device_id'),
    userAgent: text('user_agent').notNull().default(''),
    ip: text('ip').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [uniqueIndex('auth_sessions_token').on(t.tokenHash), index('auth_sessions_user').on(t.userId)],
);

export const invites = sqliteTable(
  'invites',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    /** The last group of an invite code; null for the invite links made before codes. */
    codeHint: text('code_hint'),
    role: text('role', { enum: ['admin', 'user'] }).notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
    usedBy: text('used_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [uniqueIndex('invites_token').on(t.tokenHash)],
);

/** Per-user preferences (appearance, profile, personalization …), validated by the protocol's `UserPrefs`. */
export const userPrefs = sqliteTable('user_prefs', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  prefs: text('prefs', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Folders a user trusted for Code and Work sessions (ARCHITECTURE §6, §21). */
export const workspaces = sqliteTable(
  'workspaces',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['local', 'ssh', 'codespace'] }).notNull(),
    name: text('name').notNull(),
    /** Absolute path on the machine that hosts the workspace. */
    root: text('root').notNull(),
    /** SSH workspaces: the host as `ssh` knows it (an alias from ~/.ssh/config, or user@host); codespaces: the codespace's name. */
    host: text('host'),
    /** The desktop device hosting it in server mode; null when it is on the backend's own machine. */
    deviceId: text('device_id'),
    /** A folder Atelier made, empty, for one session started without a folder; it isn't one of the person's folders. */
    scratch: integer('scratch', { mode: 'boolean' }).notNull().default(false),
    /** A chat's sandbox: a scratch folder whose commands run under fixed rules instead of permission prompts. */
    sandbox: integer('sandbox', { mode: 'boolean' }).notNull().default(false),
    /**
     * The person answered "Trust this workspace?". Until then the backend ignores what the folder brings itself (its settings
     * files, hooks, instruction files, skills, commands and agents). Folders on a computer or an SSH host are trusted when
     * they are added (the desktop app asks first); a codespace's only when the call that adds it says so.
     */
    trusted: integer('trusted', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at').notNull(),
  },
  (t) => [index('workspaces_user').on(t.userId)],
);

/** WebAuthn credentials for signing in on the web without a password (ARCHITECTURE §14). */
export const passkeys = sqliteTable(
  'passkeys',
  {
    /** The credential id (base64url). */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** COSE public key, base64url. */
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull(),
    transports: text('transports', { mode: 'json' }).$type<string[]>().notNull().default([]),
    name: text('name').notNull(),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
  },
  (t) => [index('passkeys_user').on(t.userId)],
);

/**
 * Identity providers browsers sign in with (OpenID Connect, ARCHITECTURE §21). A table of their own and not settings:
 * project settings merge into settings, and no project may decide who signs in to a server. The client secret is the
 * secret `oidc-<id>`.
 */
export const oidcProviders = sqliteTable('oidc_providers', {
  /** From the name when added; part of the redirect URI, so it never changes. */
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Exactly as the provider states it, trailing slash and all. */
  issuer: text('issuer').notNull(),
  clientId: text('client_id').notNull(),
  newAccounts: text('new_accounts', { enum: ['none', 'pending', 'user'] }).notNull(),
  createdAt: integer('created_at').notNull(),
});

/**
 * Who a person is at an identity provider. Issuer and subject are the only stable names OpenID Connect gives, and
 * only the pair is unique; email addresses and usernames can change hands, so nothing is matched on those.
 */
export const userIdentities = sqliteTable(
  'user_identities',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    providerId: text('provider_id')
      .notNull()
      .references(() => oidcProviders.id, { onDelete: 'cascade' }),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    /** An email address or username to tell it by; never used to find anyone. */
    label: text('label').notNull(),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
  },
  (t) => [uniqueIndex('user_identities_subject').on(t.issuer, t.subject), index('user_identities_user').on(t.userId)],
);

/**
 * Desktop apps signed in to an account; they lend their machine to that user's sessions. A device id is
 * the app's own, so each account that signs in on the same machine has its own row for it.
 */
export const devices = sqliteTable(
  'devices',
  {
    id: text('id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    platform: text('platform').notNull(),
    createdAt: integer('created_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
    /** The browser extension's own sign-in (auth_sessions.id): removing the device signs it out. Null for apps. */
    signInId: text('sign_in_id'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] })],
);

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  instructions: text('instructions').notNull().default(''),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  archivedAt: integer('archived_at'),
  pinnedAt: integer('pinned_at'),
});

/** A person's own named groups for their Code and Cowork sessions in the sidebar. */
export const sessionGroups = sqliteTable('session_groups', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  collapsed: integer('collapsed', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    mode: text('mode', { enum: ['chat', 'work', 'code'] }).notNull(),
    title: text('title').notNull().default(''),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    workspaceId: text('workspace_id'),
    parentSessionId: text('parent_session_id'),
    model: text('model'),
    effort: text('effort'),
    permissionMode: text('permission_mode'),
    /** JSON: per-session tool/connector toggles. */
    overrides: text('overrides', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    headMessageId: text('head_message_id'),
    status: text('status', { enum: ['idle', 'running', 'waiting', 'interrupted', 'error'] }).notNull().default('idle'),
    /** JSON: pending permission / question / elicitation, survives restarts. */
    pending: text('pending', { mode: 'json' }).$type<{ kind: string; id: string; payload: unknown } | null>(),
    todos: text('todos', { mode: 'json' }).$type<unknown[]>().notNull().default([]),
    /** Blob refs of the frozen system prompt and tool list (prompt-cache stability). */
    systemSnapshot: text('system_snapshot'),
    toolsSnapshot: text('tools_snapshot'),
    seq: integer('seq').notNull().default(0),
    pinnedAt: integer('pinned_at'),
    /** When a turn last finished without the person looking (null once they have opened the session since). */
    finishedUnseenAt: integer('finished_unseen_at'),
    /** Whether that turn ended on a question to the person. */
    finishedAsking: integer('finished_asking', { mode: 'boolean' }).notNull().default(false),
    /** The sidebar group it was filed under (its own group list), if any. */
    groupId: text('group_id').references(() => sessionGroups.id, { onDelete: 'set null' }),
    /** Put away: left out of the lists until someone asks for archived sessions. */
    archivedAt: integer('archived_at'),
    /** Put away only until then (personal/chat-reminders.ts). */
    remindAt: integer('remind_at'),
    /** A temporary chat and how private it is (sessions/temporary.ts); null for every other session. */
    temporary: text('temporary', { enum: ['private', 'fresh'] }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('sessions_updated').on(t.updatedAt),
    index('sessions_temporary').on(t.temporary),
    index('sessions_parent').on(t.parentSessionId),
    index('sessions_project').on(t.projectId),
    index('sessions_user').on(t.userId, t.updatedAt),
  ],
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    parentId: text('parent_id'),
    role: text('role', { enum: ['user', 'assistant', 'tool'] }).notNull(),
    parts: text('parts', { mode: 'json' }).$type<unknown[]>().notNull(),
    model: text('model'),
    usage: text('usage', { mode: 'json' }).$type<Record<string, number> | null>(),
    stopReason: text('stop_reason'),
    error: text('error', { mode: 'json' }).$type<{ code: string; message: string; fix?: string; retryable?: boolean } | null>(),
    kind: text('kind', { enum: ['normal', 'compaction_summary', 'context'] }).notNull().default('normal'),
    summarizesThroughId: text('summarizes_through_id'),
    /** Co-op: the participant who wrote it, or for whom it answered (packages/protocol/src/coop.ts); null outside co-op. */
    author: text('author'),
    /** Co-op: the model a person's message asked to answer it (an @mention), a model ref; null for the usual one. */
    answerWith: text('answer_with'),
    /** Plain text for full-text search (kept in sync with messages_fts by triggers). */
    searchText: text('search_text').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('messages_session').on(t.sessionId, t.createdAt), index('messages_parent').on(t.parentId)],
);

/**
 * Co-op (ARCHITECTURE §24): who takes part in a session besides its owner, the host. An account on this backend
 * (`userId`) or a peer from another computer (`peerKey`, its pinned device key). The per-viewer state that sessions keep
 * for their owner (pinned, group, archived, unseen) lives here for everyone else.
 */
export const sessionParticipants = sqliteTable(
  'session_participants',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    /** `account:<userId>` or `peer:<key id>`. */
    id: text('id').notNull(),
    kind: text('kind', { enum: ['account', 'peer'] }).notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    /** A peer's X25519 static key, base64. */
    peerKey: text('peer_key'),
    name: text('name').notNull(),
    avatar: text('avatar'),
    role: text('role', { enum: ['editor', 'viewer'] }).notNull(),
    models: text('models', { enum: ['host', 'own'] }).notNull().default('host'),
    model: text('model'),
    trusted: integer('trusted', { mode: 'boolean' }).notNull().default(false),
    /** Their own name for the session in their sidebar; the host's title when null. */
    title: text('title'),
    pinnedAt: integer('pinned_at'),
    groupId: text('group_id'),
    archivedAt: integer('archived_at'),
    finishedUnseenAt: integer('finished_unseen_at'),
    joinedAt: integer('joined_at').notNull(),
    leftAt: integer('left_at'),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.id] }), index('session_participants_user').on(t.userId)],
);

/** Co-op: a session's room on the relay (desktop hosts), and what its host decided (CoopSettings). */
export const coopRooms = sqliteTable('coop_rooms', {
  sessionId: text('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  /** Null on a team server, where co-op needs no relay. */
  relayUrl: text('relay_url'),
  roomId: text('room_id'),
  /** Secret ids in the secret store: the room's host token and the open invite's secret. */
  hostTokenSecret: text('host_token_secret'),
  inviteSecret: text('invite_secret'),
  inviteExpiresAt: integer('invite_expires_at'),
  settings: text('settings', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  createdAt: integer('created_at').notNull(),
  endedAt: integer('ended_at'),
});

/**
 * Co-op on a guest's computer: the sessions it takes part in on other people's computers, mirrored under
 * `coop_<room>_<id>` while it is connected (packages/core/src/coop/gateway.ts). The conversation itself stays on the
 * host's computer; `copy` is set when the host let guests keep one and the guest left or co-op ended.
 */
export const coopMemberships = sqliteTable('coop_memberships', {
  /** The mirror's session id on this computer. */
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  relayUrl: text('relay_url').notNull(),
  roomId: text('room_id').notNull(),
  /** Secret id of the room's pre-shared key (from the invite), to join again without a new link. */
  pskSecret: text('psk_secret').notNull(),
  /** The host's pinned static key, base64. */
  hostKey: text('host_key'),
  hostName: text('host_name').notNull(),
  hostSessionId: text('host_session_id'),
  title: text('title').notNull(),
  mode: text('mode', { enum: ['chat', 'work', 'code'] }).notNull(),
  /** A local copy of the conversation (a normal session of this person's), once co-op ended or they left. */
  copySessionId: text('copy_session_id'),
  joinedAt: integer('joined_at').notNull(),
  endedAt: integer('ended_at'),
  /** This person's sidebar: their own name for the session (the host's `title` when null), pinned, group, archived, unread. */
  localTitle: text('local_title'),
  pinnedAt: integer('pinned_at'),
  groupId: text('group_id'),
  archivedAt: integer('archived_at'),
  finishedUnseenAt: integer('finished_unseen_at'),
});

/**
 * Co-op: one frozen system prompt per lane (who answers and with which model), so turns that alternate between
 * participants' models keep their own prompt cache and notes instead of rebuilding the session's single snapshot.
 */
export const sessionLanes = sqliteTable(
  'session_lanes',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    lane: text('lane').notNull(),
    systemSnapshot: text('system_snapshot', { mode: 'json' }).$type<unknown>(),
    toolsSnapshot: text('tools_snapshot', { mode: 'json' }).$type<unknown>(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.lane] })],
);

/** Co-op: an emoji someone put on a message. */
export const messageReactions = sqliteTable(
  'message_reactions',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    participantId: text('participant_id').notNull(),
    emoji: text('emoji').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.participantId, t.emoji] }), index('message_reactions_session').on(t.sessionId)],
);

/**
 * File pre-images for Rewind (ARCHITECTURE §8): one row per file per turn, taken before the turn's first
 * Write or Edit of that file. Keyed by the root conversation, so sub-agent edits belong to their parent's turn.
 */
export const checkpoints = sqliteTable(
  'checkpoints',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    /** The person's message that started the turn. */
    messageId: text('message_id').notNull(),
    /**
     * Absolute, on the folder's machine. Rows from before 0.4.2 have no `workspaceId` and keep the path as the tool
     * named it: absolute, or relative to the folder the session was in.
     */
    path: text('path').notNull(),
    /** The folder the file is in: a session can move to another folder, and each file is restored in its own. */
    workspaceId: text('workspace_id'),
    /** The content before the turn changed it; null when the file didn't exist. */
    beforeBlob: text('before_blob'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('checkpoints_turn_path').on(t.sessionId, t.messageId, t.path), index('checkpoints_created').on(t.createdAt)],
);

export const blobs = sqliteTable('blobs', {
  sha256: text('sha256').primaryKey(),
  size: integer('size').notNull(),
  mime: text('mime').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const files = sqliteTable(
  'files',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'cascade' }),
    messageId: text('message_id'),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    blob: text('blob').notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    tokens: integer('tokens'),
    kind: text('kind', { enum: ['upload', 'generated', 'output', 'project'] }).notNull(),
    workspacePath: text('workspace_path'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('files_project').on(t.projectId), index('files_session').on(t.sessionId)],
);

export const artifacts = sqliteTable(
  'artifacts',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    identifier: text('identifier').notNull(),
    type: text('type', { enum: ['html', 'react', 'svg', 'mermaid', 'markdown', 'code', 'widget'] }).notNull(),
    title: text('title').notNull(),
    language: text('language'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('artifacts_session').on(t.sessionId, t.identifier)],
);

export const artifactVersions = sqliteTable(
  'artifact_versions',
  {
    artifactId: text('artifact_id')
      .notNull()
      .references(() => artifacts.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    content: text('content').notNull(),
    messageId: text('message_id'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.artifactId, t.version] })],
);

/** What a widget (an artifact of type `widget`) keeps for all of its person's devices: what they set in it and what the assistant put in. */
export const widgetStates = sqliteTable('widget_states', {
  artifactId: text('artifact_id')
    .primaryKey()
    .references(() => artifacts.id, { onDelete: 'cascade' }),
  state: text('state'),
  stateAt: integer('state_at').notNull().default(0),
  feed: text('feed'),
  feedAt: integer('feed_at').notNull().default(0),
  /** The day (UTC) the widget last asked a model, and how often it did that day. */
  askedOn: text('asked_on'),
  asked: integer('asked').notNull().default(0),
});

/** When the assistant offered to make a widget of a chat, so that it stays rare (packages/core/src/widgets/service.ts). */
export const widgetOffers = sqliteTable(
  'widget_offers',
  {
    /** The chat; it may be gone while the offer still counts. */
    sessionId: text('session_id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    at: integer('at').notNull(),
  },
  (t) => [index('widget_offers_user').on(t.userId, t.at)],
);

export const usageEvents = sqliteTable(
  'usage_events',
  {
    id: text('id').primaryKey(),
    ts: integer('ts').notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    providerId: text('provider_id').notNull(),
    modelId: text('model_id').notNull(),
    sessionId: text('session_id'),
    mode: text('mode'),
    input: integer('input').notNull(),
    output: integer('output').notNull(),
    cacheRead: integer('cache_read').notNull().default(0),
    cacheWrite: integer('cache_write').notNull().default(0),
    reasoning: integer('reasoning').notNull().default(0),
    durationMs: integer('duration_ms'),
    tokensPerSecond: real('tokens_per_second'),
    costUsd: real('cost_usd'),
    /** Images generated (ARCHITECTURE §23); these rows have no tokens. */
    images: integer('images').notNull().default(0),
    /** Clips generated, and their seconds in all. */
    videos: integer('videos').notNull().default(0),
    videoSeconds: real('video_seconds').notNull().default(0),
    /** Sounds generated, their seconds in all, and for speech the characters read out. */
    audios: integer('audios').notNull().default(0),
    audioSeconds: real('audio_seconds').notNull().default(0),
    audioChars: integer('audio_chars').notNull().default(0),
    /** The cost comes from a price list, not from the service. These rows outlive `generated_images`, so they say so themselves. */
    costEstimated: integer('cost_estimated', { mode: 'boolean' }).notNull().default(false),
    /**
     * Co-op: the participant the request was for when someone else pays for it (a guest answered with the host's
     * models), so the host's caps per guest and the Usage page can tell them apart; null otherwise.
     */
    participant: text('participant'),
  },
  (t) => [index('usage_ts').on(t.ts)],
);

export const modelCache = sqliteTable(
  'model_cache',
  {
    providerId: text('provider_id').notNull(),
    modelId: text('model_id').notNull(),
    info: text('info', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    discoveredAt: integer('discovered_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.providerId, t.modelId] })],
);

/** What image providers list, like `model_cache` for text: kept apart so an image model can never show up as a text model. */
export const imageModelCache = sqliteTable(
  'image_model_cache',
  {
    providerId: text('provider_id').notNull(),
    modelId: text('model_id').notNull(),
    info: text('info', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    discoveredAt: integer('discovered_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.providerId, t.modelId] })],
);

/** Every image the assistant made, for the Images page. The bytes are a blob, kept by its `files` row and by this one. */
export const generatedImages = sqliteTable(
  'generated_images',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'cascade' }),
    messageId: text('message_id'),
    callId: text('call_id'),
    blob: text('blob').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    prompt: text('prompt').notNull(),
    revisedPrompt: text('revised_prompt'),
    negativePrompt: text('negative_prompt'),
    providerId: text('provider_id').notNull(),
    modelId: text('model_id').notNull(),
    modelName: text('model_name').notNull(),
    params: text('params', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    seed: real('seed'),
    costUsd: real('cost_usd'),
    costEstimated: integer('cost_estimated', { mode: 'boolean' }).notNull().default(false),
    durationMs: integer('duration_ms'),
    /** `video` for a clip (mime is then mp4 or webm, width and height its frame), `audio` for a sound (width and height 0). The table keeps its name: a second one would need every list, limit and cleanup twice. */
    kind: text('kind', { enum: ['image', 'video', 'audio'] }).notNull().default('image'),
    /** A clip's or a sound's length, and a clip's frame rate, as its file says. */
    mediaSeconds: real('media_seconds'),
    fps: real('fps'),
    audio: integer('audio', { mode: 'boolean' }),
    /** Left out of the Images page: the chat it came from is temporary. */
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('generated_images_user').on(t.userId, t.createdAt), index('generated_images_session').on(t.sessionId)],
);

/** A person's own image servers on one of their computers, as `personal_providers` is for text. */
export const personalImageProviders = sqliteTable(
  'personal_image_providers',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    type: text('type').notNull(),
    preset: text('preset'),
    name: text('name').notNull(),
    baseUrl: text('base_url').notNull(),
    /** parallelRequests, freeAfterRun, models and workflows. */
    options: text('options', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('personal_image_providers_user').on(t.userId)],
);

/** A person's own model servers on one of their computers (providers/personal.ts); ids never clash with the admin's. */
export const personalProviders = sqliteTable(
  'personal_providers',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    type: text('type', { enum: ['ollama', 'llamacpp', 'basalt', 'radiance', 'openai-compatible'] }).notNull(),
    name: text('name').notNull(),
    baseUrl: text('base_url').notNull(),
    /** parallelRequests, modelsAtOnce, vramGiB. */
    options: text('options', { mode: 'json' }).$type<{ parallelRequests?: number; modelsAtOnce?: number; vramGiB?: number }>().notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('personal_providers_user').on(t.userId)],
);

export const secrets = sqliteTable('secrets', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  kind: text('kind', { enum: ['api_key', 'token', 'mcp_oauth', 'github', 'oidc'] }).notNull(),
  ciphertext: text('ciphertext').notNull(),
  /** Last four characters, stored to render the masked value without decrypting. */
  tail: text('tail').notNull(),
  expiresAt: integer('expires_at'),
  createdAt: integer('created_at').notNull(),
  rotatedAt: integer('rotated_at'),
  lastUsedAt: integer('last_used_at'),
});

/** What a person's assistant remembers about them across chats (ARCHITECTURE › Memory); every query is scoped by `userId`. */
export const memoryEntries = sqliteTable(
  'memory_entries',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    section: text('section', { enum: ['preferences', 'profile', 'topic', 'area', 'person', 'project'] }).notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    /** A Markdown bullet list, one fact per line. */
    details: text('details').notNull().default(''),
    /** Section `project`: the Atelier project whose chats read it. A deleted project's entries read as areas. */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    sensitive: integer('sensitive', { mode: 'boolean' }).notNull().default(false),
    source: text('source', { enum: ['chat', 'background', 'settings', 'import'] }).notNull().default('chat'),
    sourceSessionId: text('source_session_id'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('memory_entries_user').on(t.userId, t.section)],
);

/** How far the background memory update has read each conversation. */
export const memoryProgress = sqliteTable('memory_progress', {
  sessionId: text('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** The last message it read; null when nothing was read yet. */
  throughMessageId: text('through_message_id'),
  processedAt: integer('processed_at').notNull(),
});

/**
 * The admin activity log of a shared server (ARCHITECTURE §21): who changed what, append-only, pruned by age. No
 * foreign keys: an account that is deleted leaves its history behind (the username is kept as it was then).
 */
export const auditEvents = sqliteTable(
  'audit_events',
  {
    id: text('id').primaryKey(),
    at: integer('at').notNull(),
    /** `<category>.<what>` (AUDIT_KINDS in the protocol). */
    kind: text('kind').notNull(),
    actorId: text('actor_id'),
    /** The username then; for a failed sign-in, the one that was tried. Lowercase, so a filter finds it. */
    actor: text('actor'),
    /** What it was done to: a username, a provider or secret id, a settings path. Never a value that is secret. */
    target: text('target'),
    summary: text('summary').notNull(),
    detail: text('detail', { mode: 'json' }).$type<Record<string, string | number | boolean | null>>(),
    ip: text('ip'),
  },
  (t) => [index('audit_events_at').on(t.at), index('audit_events_kind').on(t.kind, t.at), index('audit_events_actor').on(t.actor, t.at)],
);

/** Reminders, scheduled tasks and watches (packages/core/src/scheduled). */
export const scheduledItems = sqliteTable(
  'scheduled_items',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['reminder', 'task', 'watch'] }).notNull(),
    title: text('title').notNull(),
    prompt: text('prompt').notNull(),
    when: text('when_json', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    timeZone: text('time_zone').notNull(),
    status: text('status', { enum: ['active', 'paused', 'done'] }).notNull().default('active'),
    /** Where its results go; for a reminder, the chat it was asked for in. */
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    model: text('model'),
    notify: integer('notify', { mode: 'boolean' }).notNull().default(true),
    nextAt: integer('next_at'),
    lastAt: integer('last_at'),
    lastResult: text('last_result', { enum: ['done', 'quiet', 'failed', 'running'] }),
    lastError: text('last_error'),
    runs: integer('runs').notNull().default(0),
    /** Failed runs in a row: too many pause it. */
    failures: integer('failures').notNull().default(0),
    /** What a watch last saw (protocol LiveValue). */
    live: text('live', { mode: 'json' }).$type<LiveValue>(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('scheduled_items_due').on(t.status, t.nextAt), index('scheduled_items_user').on(t.userId)],
);

const personal = () =>
  text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

/** Unsent messages, by message box (packages/core/src/personal). */
export const drafts = sqliteTable(
  'drafts',
  {
    userId: personal(),
    key: text('key').notNull(),
    text: text('text').notNull(),
    attachments: text('attachments', { mode: 'json' }).$type<Draft['attachments']>().notNull(),
    at: integer('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

/** The last message each person read in a conversation; a co-op one may live elsewhere, so nothing is referenced. */
export const readingMarks = sqliteTable(
  'reading_marks',
  { userId: personal(), sessionId: text('session_id').notNull(), messageId: text('message_id').notNull(), at: integer('at').notNull() },
  (t) => [primaryKey({ columns: [t.userId, t.sessionId] })],
);

export const savedPrompts = sqliteTable(
  'saved_prompts',
  { id: text('id').primaryKey(), userId: personal(), name: text('name').notNull(), text: text('text').notNull(), createdAt: integer('created_at').notNull() },
  (t) => [index('saved_prompts_user').on(t.userId)],
);

/** iPhones and iPads that get notifications with the app closed. They go with the sign-in that added them. */
export const phones = sqliteTable(
  'phones',
  {
    token: text('token').primaryKey(),
    userId: personal(),
    authSessionId: text('auth_session_id').references(() => authSessions.id, { onDelete: 'cascade' }),
    /** What messages to it are sealed with (base64). */
    key: text('key').notNull(),
    sandbox: integer('sandbox', { mode: 'boolean' }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('phones_user').on(t.userId)],
);

/** Quiz questions that come back days later (packages/core/src/scheduled/practice.ts). */
export const practiceCards = sqliteTable(
  'practice_cards',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    topic: text('topic'),
    question: text('question').notNull(),
    options: text('options', { mode: 'json' }).$type<string[]>().notNull(),
    answer: integer('answer').notNull(),
    why: text('why'),
    streak: integer('streak').notNull().default(0),
    dueAt: integer('due_at').notNull(),
    /** When the person was last told it is due. */
    toldAt: integer('told_at'),
  },
  (t) => [index('practice_cards_due').on(t.userId, t.dueAt)],
);

/** Browsers that get notifications with their page closed. They go with the sign-in that added them. */
export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    endpoint: text('endpoint').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    authSessionId: text('auth_session_id').references(() => authSessions.id, { onDelete: 'cascade' }),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('push_subscriptions_user').on(t.userId)],
);
