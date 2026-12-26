/** TanStack Query hooks over the RPC contract; backend events keep caches fresh without polling. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { defaultUserPrefs, type AppInfo, type DictationStatus, type DiffCompare, type ImageModelInfo, type Mode, type ProviderType, type SessionSummary, type Settings, type SettingsLayer, type SettingsSnapshot, type SettingsPath, type SidebarView, type UserPrefs, type WorkspaceSummary } from '@atelier/protocol';
import { toast } from '../components/ui/index.ts';
import { setPath } from './json-path.ts';
import { describeError, rpc } from './rpc.ts';
import { clearServerUpdating, markServerUpdating, UPDATING_TOAST_ID, updatingWords } from './server-updating.ts';

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, refetchOnWindowFocus: false, retry: 1 } },
});

export const keys = {
  settings: ['settings'] as const,
  sessions: (mode?: Mode, projectId?: string, query?: string, archived: 'active' | 'archived' | 'all' = 'active') => ['sessions', mode ?? null, projectId ?? null, query ?? '', archived] as const,
  /** The person's own sidebar groups. */
  groups: ['groups'] as const,
  models: ['models'] as const,
  providers: ['providers'] as const,
  /** The person's own model servers on their computers (server mode). */
  personalProviders: ['personalProviders'] as const,
  /** The person's own image servers on their computers (server mode). */
  personalImageProviders: ['personalImageProviders'] as const,
  imageModels: ['imageModels'] as const,
  imageProviders: ['imageProviders'] as const,
  /** The person's generated images; each list is keyed further by its search and filter. */
  generatedImages: ['generatedImages'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  secrets: ['secrets'] as const,
  appInfo: ['appInfo'] as const,
  prefs: ['prefs'] as const,
  account: ['account'] as const,
  authSessions: ['account', 'sessions'] as const,
  devices: ['account', 'devices'] as const,
  /** What this desktop lets the server it is signed in to do here (its `lending.json`). */
  lending: ['lending'] as const,
  /** The desktop app's connection (its own backend, or a server). */
  connection: ['connection'] as const,
  passkeys: ['account', 'passkeys'] as const,
  identities: ['account', 'identities'] as const,
  screenLock: ['screenLock'] as const,
  /** Every usage summary; each is keyed further by period and scope. */
  usage: ['usage'] as const,
  /** The person's own usage against their limits, and (admins) everyone's. */
  limits: ['limits'] as const,
  limitsEveryone: ['limits', 'everyone'] as const,
  github: ['github'] as const,
  codespaces: ['codespaces'] as const,
  githubRepos: ['github', 'repos'] as const,
  /** Which web search engines answer, and which are being limited. */
  searchStatus: ['search', 'status'] as const,
  /** The ChatGPT subscription's sign-in (a browser on the desktop, a device code on a server). */
  chatgpt: ['chatgpt'] as const,
  planUsage: (providerId: string) => ['plan-usage', providerId] as const,
  copilot: ['copilot'] as const,
  claudeCode: ['claudeCode'] as const,
  /** Connecting OpenRouter in the browser. */
  openrouter: ['openrouter'] as const,
  /** The person's SSH connections (desktop). */
  ssh: ['ssh'] as const,
  users: ['users'] as const,
  invites: ['invites'] as const,
  systemInstructions: ['systemInstructions'] as const,
  workspaces: ['workspaces'] as const,
  /** Every skills list; each is keyed further by the folder whose project skills it includes. */
  skills: ['skills'] as const,
  plugins: ['plugins'] as const,
  /** Connectors' live status; `mcp.changed` replaces it. */
  mcp: ['mcp'] as const,
  /** The person's memory (Settings › Memory); `memory.changed` reloads it. */
  memory: ['memory'] as const,
  /** Everything read from one workspace (files, git); invalidated after the agent's tool calls. */
  workspace: (id: string) => ['workspace', id] as const,
  /** Whether dictation works and with which service: read again when settings or providers change. */
  dictation: ['dictation'] as const,
  /** Decision models: which one this backend asks (and for admins every one, the comparison); `decisions.changed` replaces it. */
  decisions: ['decisions'] as const,
  savedPrompts: ['savedPrompts'] as const,
};

/** Wires backend events into the query cache once, at app start. */
export function useLiveQueries(): void {
  const qc = useQueryClient();
  useEffect(() => {
    // Folders read again for a session that named them, once each: a removed folder's sessions keep naming it.
    const rechecked = new Set<string>();
    const offs = [
      rpc().on('settings.changed', (snapshot) => {
        qc.setQueryData(keys.settings, snapshot);
        void qc.invalidateQueries({ queryKey: keys.dictation });
        void qc.invalidateQueries({ queryKey: keys.decisions });
      }),
      rpc().on('dictation.changed', (status) => qc.setQueryData(keys.dictation, status)),
      rpc().on('decisions.changed', (status) => qc.setQueryData(keys.decisions, status)),
      rpc().on('prefs.changed', (prefs) => {
        qc.setQueryData(keys.prefs, withUnanswered(prefs));
        void qc.invalidateQueries({ queryKey: keys.ssh });
      }),
      rpc().on('account.changed', (user) => qc.setQueryData(keys.account, user)),
      // The server restarts into a new version in a moment: say so calmly (the screens do too while it is away), and let go if it doesn't.
      rpc().on('server.updating', ({ installing, version }) => {
        if (installing) {
          markServerUpdating(version);
          toast.info(updatingWords(version), { id: UPDATING_TOAST_ID, duration: 60_000 });
        } else {
          clearServerUpdating();
          toast.dismiss(UPDATING_TOAST_ID);
        }
      }),
      rpc().on('models.changed', (models) => {
        qc.setQueryData(keys.models, models);
        void qc.invalidateQueries({ queryKey: keys.personalProviders });
      }),
      rpc().on('providers.changed', (status) => {
        qc.setQueryData(keys.providers, status);
        void qc.invalidateQueries({ queryKey: keys.dictation });
        void qc.invalidateQueries({ queryKey: keys.decisions });
      }),
      rpc().on('imageModels.changed', (models) => {
        qc.setQueryData(keys.imageModels, models);
        void qc.invalidateQueries({ queryKey: keys.personalImageProviders });
      }),
      rpc().on('imageProviders.changed', (status) => {
        qc.setQueryData(keys.imageProviders, status);
        void qc.invalidateQueries({ queryKey: keys.dictation });
      }),
      rpc().on('sessions.changed', (summary) => {
        qc.setQueriesData<SessionSummary[]>({ queryKey: ['sessions'] }, (list) => {
          if (!list) return list;
          const i = list.findIndex((s) => s.id === summary.id);
          if (i === -1) return undefined; // unknown position: refetch
          const next = list.slice();
          // Events don't carry what only lists compute (`produced`); keep it until the refetch.
          next[i] = { ...list[i], ...summary };
          return next;
        });
        void qc.invalidateQueries({ queryKey: ['sessions'] });
        // A session in a folder these windows don't know yet (one the agent moved it to): read the folders again.
        const known = qc.getQueryData<WorkspaceSummary[]>(keys.workspaces);
        if (summary.workspaceId && known && !known.some((w) => w.id === summary.workspaceId) && !rechecked.has(summary.workspaceId)) {
          rechecked.add(summary.workspaceId);
          void qc.invalidateQueries({ queryKey: keys.workspaces });
        }
        // Artifacts and images are listed with the chat they belong to (only read again while their page is open).
        void qc.invalidateQueries({ queryKey: ['artifacts'] });
        void qc.invalidateQueries({ queryKey: keys.generatedImages });
      }),
      rpc().on('sessions.removed', () => {
        void qc.invalidateQueries({ queryKey: ['sessions'] });
        void qc.invalidateQueries({ queryKey: ['artifacts'] });
        void qc.invalidateQueries({ queryKey: keys.generatedImages });
        // It may have been a side chat closed in another window.
        void qc.invalidateQueries({ queryKey: ['sideChats'] });
      }),
      rpc().on('sideChats.changed', ({ sessionId }) => void qc.invalidateQueries({ queryKey: ['sideChats', sessionId] })),
      rpc().on('savedPrompts.changed', (list) => qc.setQueryData(keys.savedPrompts, list)),
      rpc().on('groups.changed', (list) => {
        qc.setQueryData(keys.groups, list);
        void qc.invalidateQueries({ queryKey: ['sessions'] });
      }),
      rpc().on('workspaces.changed', (list) => qc.setQueryData(keys.workspaces, list)),
      rpc().on('devices.changed', () => {
        void qc.invalidateQueries({ queryKey: keys.devices });
        // What this computer lends may have changed in another of its windows (the server hears it and says so).
        void qc.invalidateQueries({ queryKey: keys.lending });
        void qc.invalidateQueries({ queryKey: keys.personalProviders });
        void qc.invalidateQueries({ queryKey: keys.personalImageProviders });
      }),
      rpc().on('extensions.changed', () => {
        for (const queryKey of [keys.skills, keys.plugins, ['slash']]) void qc.invalidateQueries({ queryKey });
      }),
      rpc().on('memory.changed', () => void qc.invalidateQueries({ queryKey: keys.memory })),
      rpc().on('projects.changed', () => {
        void qc.invalidateQueries({ queryKey: keys.projects });
        void qc.invalidateQueries({ queryKey: ['project'] });
      }),
    ];
    // Another app (an editor, a terminal, git) may have changed the folder while this window was in the background.
    const onFocus = () => void qc.invalidateQueries({ queryKey: ['workspace'] });
    window.addEventListener('focus', onFocus);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener('focus', onFocus);
    };
  }, [qc]);
}

/** The person's memory entries, kept current by `memory.changed`. */
export function useMemory() {
  return useQuery({ queryKey: keys.memory, queryFn: async () => (await rpc().call('memory.list', {})).entries });
}

/** Connectors and their live status (asking starts connecting the ones not tried yet), kept current by `mcp.changed`. */
export function useMcpStatus() {
  const qc = useQueryClient();
  useEffect(() => rpc().on('mcp.changed', (list) => qc.setQueryData(keys.mcp, list)), [qc]);
  return useQuery({ queryKey: keys.mcp, queryFn: () => rpc().call('mcp.status', {}), staleTime: 0 }).data;
}

export function useSettings() {
  const q = useQuery({ queryKey: keys.settings, queryFn: () => rpc().call('settings.get', {}) });
  return { ...q, settings: q.data?.effective as Settings | undefined };
}

/** The type of a configured provider (anthropic, openai, chatgpt, …), or null when it isn't one. */
export function useProviderType(providerId: string | undefined): ProviderType | null {
  const { settings } = useSettings();
  return (providerId && settings?.providers.find((p) => p.id === providerId)?.type) || null;
}

export function useSetSetting() {
  return useMutation({
    mutationFn: (input: { path: SettingsPath; value: unknown; layer?: SettingsLayer }) =>
      rpc().call('settings.set', { layer: input.layer ?? 'global', path: input.path, value: input.value }),
  });
}

/** The person's own sidebar groups (Code and Cowork). */
export function useGroups({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: keys.groups, queryFn: () => rpc().call('groups.list', {}), enabled });
}

/** How the sidebar's session lists are shown, and a way to change one part of it. */
export function useSidebarView(): { view: SidebarView; set(patch: Partial<SidebarView>): void } {
  const { prefs } = usePrefs();
  const setPref = useSetPref();
  const view = prefs?.sidebar ?? defaultUserPrefs().sidebar;
  return { view, set: (patch) => Object.entries(patch).forEach(([key, value]) => setPref.mutate({ path: ['sidebar', key], value })) };
}

/** The signed-in person's preferences (appearance, how to be addressed, instructions, preferred models). */
/**
 * Whether dictation works for this person and with which service (ARCHITECTURE §27). An error means a server from
 * before dictation.
 */
export function useDictationStatus({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: keys.dictation, queryFn: () => rpc().call('dictation.status', {}), retry: false, staleTime: 60_000, enabled });
}

/**
 * Decision models (ARCHITECTURE §28): the one this backend asks, and for admins every one to choose from and how Auto
 * mode's check compares with the reviewer. Kept current by `decisions.changed`; an error means a server from before them.
 */
export function useDecisionStatus({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: keys.decisions, queryFn: () => rpc().call('decisions.status', {}), retry: false, staleTime: 60_000, enabled });
}

/** This backend knows decision models: its settings have their block (a server from before them has none). */
export function useDecisionsOffered(): boolean {
  const { settings } = useSettings();
  return !!(settings as Partial<Settings> | undefined)?.decisions;
}

export function usePrefs() {
  const q = useQuery({ queryKey: keys.prefs, queryFn: async () => withUnanswered(await rpc().call('prefs.get', {})) });
  return { ...q, prefs: q.data };
}

/** How many preference changes this window made (`useSetPref`, `useResetPref`), for `useSteadyPrefs`. */
let ownPrefChanges = 0;
const ownPrefListeners = new Set<() => void>();
const changedPrefsHere = () => {
  ownPrefChanges++;
  for (const listener of ownPrefListeners) listener();
};
const onOwnPrefChange = (listener: () => void) => {
  ownPrefListeners.add(listener);
  return () => void ownPrefListeners.delete(listener);
};

/**
 * The person's preferences as a screen first had them, for the picks of a conversation about to start (its model,
 * thinking): they don't move while the screen is open when another of the person's devices changes the account's
 * preferences (picking a model on a laptop that remote-controls this computer). A change made in this window applies
 * at once; the next screen starts from the preferences as they are then.
 */
export function useSteadyPrefs(): UserPrefs | undefined {
  const { prefs } = usePrefs();
  const own = useSyncExternalStore(onOwnPrefChange, () => ownPrefChanges);
  const [held, setHeld] = useState<{ own: number; prefs: UserPrefs } | null>(null);
  if (prefs && (!held || held.own !== own)) {
    setHeld({ own, prefs });
    return prefs;
  }
  return held?.prefs ?? prefs;
}

/** Changes this window sent that aren't answered yet, oldest first. */
const unanswered = new Set<{ path: SettingsPath; value: unknown }>();
/** What the backend says, with the changes it hasn't answered on top: an earlier one's answer doesn't undo a later one. */
const withUnanswered = (prefs: UserPrefs): UserPrefs => [...unanswered].reduce((p, { path, value }) => setPath(p, path, value), prefs);

/**
 * Writes one preference. The cache shows it before the backend answers; the answer replaces it. A failed one is taken
 * back and said in a toast, unless the caller shows it itself (`quiet`).
 */
export function useSetPref({ quiet = false }: { quiet?: boolean } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { path: SettingsPath; value: unknown }) => rpc().call('prefs.set', input),
    onMutate: (change) => {
      const { path, value } = change;
      unanswered.add(change);
      qc.setQueryData<UserPrefs>(keys.prefs, (prefs) => prefs && setPath(prefs, path, value));
      changedPrefsHere();
    },
    onSuccess: (prefs, change) => {
      unanswered.delete(change);
      qc.setQueryData(keys.prefs, withUnanswered(prefs));
    },
    onError: (error, change) => {
      unanswered.delete(change);
      void qc.invalidateQueries({ queryKey: keys.prefs });
      if (!quiet) toast.error(describeError(error).message);
    },
  });
}

/** Removes one preference, so its default (or the system's choice) applies again. */
export function useResetPref() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { path: SettingsPath }) => rpc().call('prefs.reset', input),
    onSuccess: (prefs) => {
      qc.setQueryData(keys.prefs, prefs);
      changedPrefsHere();
    },
  });
}

/** The signed-in user. The sign-in gate seeds it; `account.changed` keeps it current. */
export function useAccount() {
  const q = useQuery({ queryKey: keys.account, queryFn: () => rpc().call('account.get', {}) });
  return { ...q, account: q.data };
}

export function useSessions(filter: { mode?: Mode; projectId?: string; query?: string; archived?: 'active' | 'archived' | 'all' } = {}, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    enabled,
    // Between two letters of a search the last results stay, instead of an empty list for each one.
    placeholderData: (last, from) => (filter.query && from?.queryKey[3] ? last : undefined),
    queryKey: keys.sessions(filter.mode, filter.projectId, filter.query, filter.archived),
    // The backend never lists temporary chats; this keeps one out should an event or a stale page carry it.
    queryFn: async () => (await rpc().call('sessions.list', { ...filter, limit: 200 })).filter((s) => !s.temporary),
    staleTime: 0,
  });
}

export function useModels() {
  return useQuery({ queryKey: keys.models, queryFn: () => rpc().call('models.list', {}) });
}

export function useProviderStatus() {
  return useQuery({ queryKey: keys.providers, queryFn: () => rpc().call('providers.status', {}) });
}

export function useProjects() {
  return useQuery({ queryKey: keys.projects, queryFn: () => rpc().call('projects.list', {}) });
}

export function useProject(id: string) {
  return useQuery({ queryKey: keys.project(id), queryFn: () => rpc().call('projects.get', { id }) });
}

export function useAppInfo() {
  return useQuery({ queryKey: keys.appInfo, queryFn: () => rpc().call('app.info', {}) });
}

/** For code outside React (Settings search): null before dictation's status was read (or on a server without it), else whether it is on. */
export const dictationOffered = (): boolean | null => queryClient.getQueryData<DictationStatus>(keys.dictation)?.enabled ?? null;
/** For code outside React (the Settings page list and search): the settings read so far have decision models' block. */
export const decisionsOffered = (): boolean => !!(queryClient.getQueryData<SettingsSnapshot>(keys.settings)?.effective as Partial<Settings> | undefined)?.decisions;
/** For code outside React (the Settings page list). A newer app on an older server hides image generation; something must have asked `useAppInfo`. */
export const imageGenerationOffered = (): boolean => !!queryClient.getQueryData<AppInfo>(keys.appInfo)?.imageGeneration;
/** Plan mode answered by the Auto reviewer: a server from before it knows only Plan. */
export const planAutoOffered = (): boolean => !!queryClient.getQueryData<AppInfo>(keys.appInfo)?.planAuto;

/** For code outside React: this backend keeps the admin activity log (a shared server that knows it). */
export const auditLogOffered = (): boolean => !!queryClient.getQueryData<AppInfo>(keys.appInfo)?.auditLog;

/**
 * For code outside React (the Settings page list): this is a desktop app's own computer reached over the network, with one
 * person and no accounts, limits or devices of theirs to manage. Something must have asked `useAppInfo`.
 */
export const sharedComputer = (): boolean => !!queryClient.getQueryData<AppInfo>(keys.appInfo)?.sharedComputer;

/** For code outside React (the Settings page list). A newer app on an older server hides usage limits; something must have asked `useAppInfo`. */
export const usageLimitsOffered = (): boolean => !!queryClient.getQueryData<AppInfo>(keys.appInfo)?.usageLimits;

/** The person's usage against the limits that apply to them. Nothing is asked of a server from before limits. */
export function useLimits() {
  const offered = !!useAppInfo().data?.usageLimits;
  return useQuery({ queryKey: keys.limits, queryFn: () => rpc().call('limits.mine', {}), enabled: offered, staleTime: 0 });
}

/** For code outside React: this backend can make video too. */
export const videoGenerationOffered = (): boolean => !!queryClient.getQueryData<AppInfo>(keys.appInfo)?.videoGeneration;

/** This backend can generate video: false on an older server, and until `app.info` answers. */
export function useVideoGeneration(): boolean {
  return !!useAppInfo().data?.videoGeneration;
}

/** Whether a model makes video. The picture pickers leave these out; the video ones keep only these. A model without capabilities (an older backend's cache) makes pictures. */
export const makesVideo = (model: Pick<ImageModelInfo, 'capabilities'>): boolean => (model.capabilities as ImageModelInfo['capabilities'] | undefined)?.output === 'video';

/** Whether a model makes sound (speech, music or effects); the picture and video pickers leave these out. */
export const makesAudio = (model: Pick<ImageModelInfo, 'capabilities'>): boolean => (model.capabilities as ImageModelInfo['capabilities'] | undefined)?.output === 'audio';

/** Whether a model makes pictures: neither clips nor sounds. */
export const makesPictures = (model: Pick<ImageModelInfo, 'capabilities'>): boolean => !makesVideo(model) && !makesAudio(model);

/** For code outside React: this backend can make sound too. */
export const audioGenerationOffered = (): boolean => !!queryClient.getQueryData<AppInfo>(keys.appInfo)?.audioGeneration;

/** This backend can generate speech, music and sound effects: false on an older server, and until `app.info` answers. */
export function useAudioGeneration(): boolean {
  return !!useAppInfo().data?.audioGeneration;
}

/** This backend can generate images: false on an older server, and until `app.info` answers. */
export function useImageGeneration(): boolean {
  return !!useAppInfo().data?.imageGeneration;
}

/** Image models the person can pick from (admins also get hidden ones, to unhide them), kept current by `imageModels.changed`. */
export function useImageModels() {
  const offered = useImageGeneration();
  return useQuery({ queryKey: keys.imageModels, queryFn: () => rpc().call('imageModels.list', {}), enabled: offered });
}

/**
 * The Images page's sidebar entry: for someone with a model to make images with, or images to look at. Only a person
 * without models asks about images, as a list of models settles it for everyone else.
 */
export function useImagesOffered(): boolean {
  const offered = useImageGeneration();
  const { data: models } = useImageModels();
  const { settings } = useSettings();
  // In this order: `imageGeneration` is missing from an older server's settings.
  const usable = offered && !!settings?.imageGeneration?.enabled && !!models?.some((m) => !m.hidden);
  const { data: images } = useQuery({
    queryKey: [...keys.generatedImages, 'any'],
    queryFn: () => rpc().call('generatedImages.list', { limit: 1 }),
    enabled: offered && !!models && !usable,
  });
  return offered && (usable || !!images?.items.length);
}

/** Admins: each image provider's health, kept current by `imageProviders.changed`. */
export function useImageProviderStatus() {
  return useQuery({ queryKey: keys.imageProviders, queryFn: () => rpc().call('imageProviders.status', {}) });
}

/** The person's workspaces (folders on their devices), with whether each can run tools right now. */
export function useWorkspaces() {
  return useQuery({ queryKey: keys.workspaces, queryFn: () => rpc().call('workspaces.list', {}) });
}

/** One level of a workspace's file tree; `dir` is relative to its root ('' for the root). */
export function useWorkspaceFiles(workspaceId: string, dir: string) {
  return useQuery({ queryKey: [...keys.workspace(workspaceId), 'files', dir], queryFn: () => rpc().call('workspaces.files', { workspaceId, dir }) });
}

export function useWorkspaceFile(workspaceId: string, path: string) {
  return useQuery({ queryKey: [...keys.workspace(workspaceId), 'file', path], queryFn: () => rpc().call('workspaces.readFile', { workspaceId, path }) });
}

/** Branch and changed files; null outside a git repository. */
export function useGitStatus(workspaceId: string | null | undefined) {
  return useQuery({
    queryKey: [...keys.workspace(workspaceId ?? ''), 'git'],
    queryFn: () => rpc().call('workspaces.gitStatus', { workspaceId: workspaceId! }),
    enabled: !!workspaceId,
  });
}

/** The working tree as one unified diff against what `compare` names (HEAD by default, untracked files included). */
export function useWorkspaceDiff(workspaceId: string, compare: DiffCompare = 'head', sessionId?: string) {
  return useQuery({
    queryKey: [...keys.workspace(workspaceId), 'diff', compare, sessionId ?? null],
    queryFn: () => rpc().call('workspaces.diff', { workspaceId, compare, ...(sessionId ? { sessionId } : {}) }),
  });
}

/** Lines in the workspace's files containing `query` (the Files pane's `?` search). */
export function useWorkspaceGrep(workspaceId: string, query: string) {
  return useQuery({
    queryKey: [...keys.workspace(workspaceId), 'grep', query],
    queryFn: () => rpc().call('workspaces.grep', { workspaceId, query }),
    enabled: !!query,
    placeholderData: (previous) => previous,
  });
}

/** Workspace files whose names (or paths) contain `query`, best first (the Files pane's filter). */
export function useFindFiles(workspaceId: string, query: string) {
  return useQuery({
    queryKey: [...keys.workspace(workspaceId), 'find', query],
    queryFn: () => rpc().call('workspaces.findFiles', { workspaceId, query }),
    enabled: !!query,
    placeholderData: (previous) => previous,
  });
}
