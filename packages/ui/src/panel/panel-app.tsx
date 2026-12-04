/**
 * Atelier in the browser's side panel (Atelier for Chrome, Atelier for Firefox): the app's own chat (ChatPage, its
 * composer with + , the permission mode, model and effort, dictation) next to the page, about the tab in front.
 *
 * Each tab keeps its own chat: the extension's worker remembers which (`panelChats` in its session storage) and shares
 * that tab with the chat, so the Browser tool reads and acts in it. The first message in a tab starts its chat; Recent
 * sessions puts an earlier one in the tab instead; New session starts over. The worker puts the tab in an orange group,
 * "Atelier" at first and then named after the chat, and takes a group away again when the panel leaves a tab that never
 * got a chat.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router';
import { Check, Ellipsis, ExternalLink, History, LogIn, MessageSquarePlus, Settings, X } from 'lucide-react';
import { panelNote, type Effort, type PermissionMode } from '@atelier/protocol';
import { Button, IconButton, Menu, MenuContent, MenuItem, MenuTrigger, Spinner, cn } from '../components/ui/index.ts';
import { BrandMark } from '../components/brand-mark.tsx';
import { useAppearance } from '../lib/appearance.ts';
import { draftKeys } from '../lib/drafts.ts';
import { queryClient, useLiveQueries, useModels, usePrefs, useProviderType, useSessions } from '../lib/queries.ts';
import { sendHooks } from '../lib/send-hooks.ts';
import { sessionTitle } from '../lib/sessions.ts';
import { ChatPage } from '../features/chat/chat-page.tsx';
import { ToolCardsOpen } from '../features/code/tool-cards.tsx';
import { Composer, FileDropZone, type ComposerHandle } from '../features/chat/composer.tsx';
import { ModelPicker } from '../features/chat/model-picker.tsx';
import { useDefaultModel } from '../features/chat/models.ts';
import { modelCommand } from '../features/chat/session-view.tsx';
import { useNewConnectors } from '../features/chat/connector-switches.ts';
import { useNewImageModel } from '../features/chat/image-model.ts';
import { useNewResearch } from '../features/chat/research.ts';
import { useStartSession } from '../features/chat/start-session.ts';
import { useAttachments } from '../features/chat/use-attachments.ts';
import { NewSessionContextButton } from '../features/code/context-popover.tsx';
import { CHAT_MODES, chatMode, PermissionModePicker, useEffectiveMode } from '../features/code/permission-mode.tsx';
import { extensionApi, panelLink, type ExtensionTab, type LinkState } from './link.ts';

// ---------------------------------------------------------------- the tab and its chat

/** The tab in front in the panel's window (a test pins one with `?tab=`), kept as it changes. */
function usePanelTab(): ExtensionTab | null {
  const [tab, setTab] = useState<ExtensionTab | null>(null);
  useEffect(() => {
    const api = extensionApi();
    const pinned = Number(new URLSearchParams(location.search).get('tab')) || null;
    let windowId: number | undefined;
    let current: number | undefined;
    let alive = true;
    const take = (t: ExtensionTab | undefined) => {
      if (!alive || !t || t.id === undefined) return;
      current = t.id;
      setTab({ ...t });
    };
    const refresh = async () => {
      if (pinned) return take(await api.tabs.get(pinned).catch(() => undefined));
      const [t] = await api.tabs.query({ active: true, ...(windowId !== undefined ? { windowId } : { currentWindow: true }) });
      take(t);
    };
    void api.windows.getCurrent().then((w) => {
      windowId = w.id;
      void refresh();
    });
    api.tabs.onActivated.addListener((info) => {
      if (!pinned && (windowId === undefined || info.windowId === windowId)) void refresh();
    });
    api.tabs.onUpdated.addListener((id, change, value) => {
      if (id === current && (change.title !== undefined || change.url !== undefined || change.favIconUrl !== undefined)) take(value);
    });
    api.tabs.onRemoved.addListener((id) => {
      if (id === current) void refresh();
    });
    return () => void (alive = false);
  }, []);
  return tab;
}

const PANEL_CHATS = 'panelChats';

/** Which chat each tab has (the worker's `panelChats`), undefined until read. */
function usePanelChats(): Record<string, string> | undefined {
  const [chats, setChats] = useState<Record<string, string>>();
  useEffect(() => {
    const api = extensionApi();
    let alive = true;
    void api.storage.session.get(PANEL_CHATS).then((stored) => alive && setChats((stored[PANEL_CHATS] as Record<string, string> | undefined) ?? {}));
    api.storage.onChanged.addListener((changes, area) => {
      if (alive && area === 'session' && PANEL_CHATS in changes) setChats((changes[PANEL_CHATS]!.newValue as Record<string, string> | undefined) ?? {});
    });
    return () => void (alive = false);
  }, []);
  return chats;
}

/** Until the worker has written the tab's chat (it shares the tab before the first message goes). */
function sharedOnce(tab: number, session: string): Promise<void> {
  const api = extensionApi();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 2_000);
    const check = (chats: Record<string, string> | undefined) => {
      if (chats?.[String(tab)] !== session) return;
      clearTimeout(timer);
      resolve();
    };
    api.storage.onChanged.addListener((changes, area) => {
      if (area === 'session' && PANEL_CHATS in changes) check(changes[PANEL_CHATS]!.newValue as Record<string, string> | undefined);
    });
    void api.storage.session.get(PANEL_CHATS).then((stored) => check(stored[PANEL_CHATS] as Record<string, string> | undefined));
  });
}

// ---------------------------------------------------------------- the panel

function PanelShell() {
  const { prefs } = usePrefs();
  useAppearance(prefs);
  useLiveQueries();
  const tab = usePanelTab();
  const chats = usePanelChats();
  const tabId = tab?.id;
  const sessionId = tabId !== undefined ? chats?.[String(tabId)] : undefined;
  const navigate = useNavigate();
  const location = useRouterState({ select: (s) => s.location });
  const { data: sessions } = useSessions({ mode: 'chat' });
  const title = sessions?.find((s) => s.id === sessionId)?.title;
  const [recent, setRecent] = useState(false);
  useLinkState();
  const on = panelLink.on();
  const onServer = on === 'server';
  const choices = panelLink.choices();

  // The panel shows the tab's chat, or a new one.
  useEffect(() => {
    if (chats === undefined || tabId === undefined) return;
    void navigate(sessionId ? { to: '/chat/$sessionId', params: { sessionId } } : { to: '/' });
  }, [tabId, sessionId, chats === undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  // The worker groups the tab the panel is used in.
  useEffect(() => {
    if (tabId !== undefined) panelLink.showing(tabId);
  }, [tabId]);

  // Its group is named after the chat, as the chat gets its title.
  useEffect(() => {
    if (tabId !== undefined && sessionId && title) panelLink.title(tabId, title);
  }, [tabId, sessionId, title]);

  // Sending from here shares the tab with the chat first, and tells the model which tab it is.
  const latest = useRef({ tab, chats });
  useEffect(() => {
    latest.current = { tab, chats };
  }, [tab, chats]);
  useEffect(() => {
    sendHooks.beforeSend = async (session) => {
      const { tab: t, chats: c } = latest.current;
      if (t?.id === undefined || c?.[String(t.id)] === session) return;
      panelLink.share(t.id, session);
      await sharedOnce(t.id, session);
    };
    sendHooks.extraParts = () => {
      const t = latest.current.tab;
      return t?.id === undefined ? [] : [{ type: 'context', text: panelNote({ tab: t.id, url: t.url ?? '', title: t.title ?? '' }) }];
    };
    return () => {
      sendHooks.beforeSend = async () => {};
      sendHooks.extraParts = () => [];
    };
  }, []);

  // A link to a settings page goes to the app's window, which has them.
  const settings = (location.search as { settings?: unknown }).settings;
  useEffect(() => {
    if (typeof settings !== 'string') return;
    panelLink.reveal({ settings });
    void navigate({ to: location.pathname, search: {} });
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (session: string | null) => {
    setRecent(false);
    if (tabId === undefined) return;
    if (!session && !sessionId) return void navigate({ to: '/' });
    panelLink.share(tabId, session, session ? sessions?.find((s) => s.id === session)?.title : undefined);
  };

  return (
    <div className="relative flex h-full flex-col overflow-clip bg-bg text-fg">
      <header className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-3">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-footnote text-fg-muted">
          {tab?.favIconUrl && /^(https?|data):/.test(tab.favIconUrl) ? <img src={tab.favIconUrl} alt="" className="size-4 shrink-0 rounded-xs" /> : null}
          <span className="truncate" title={tab?.url}>
            {tab?.title || tab?.url || ''}
          </span>
        </span>
        <IconButton icon={History} label="Recent sessions" iconSize="md" onClick={() => setRecent((o) => !o)} aria-expanded={recent} />
        <IconButton icon={MessageSquarePlus} label="New session" iconSize="md" onClick={() => pick(null)} />
        <Menu>
          <MenuTrigger render={<Button variant="ghost" iconOnly aria-label="More" />}>
            <Ellipsis className="size-5" />
          </MenuTrigger>
          <MenuContent className="w-64" align="end">
            {sessionId && (
              <MenuItem icon={ExternalLink} onClick={() => panelLink.reveal({ session: sessionId })}>
                {onServer ? 'Open on the server' : 'Open in the Atelier app'}
              </MenuItem>
            )}
            {choices.length > 1 && (
              <>
                <MenuItem icon={on === 'app' ? Check : undefined} onClick={() => on !== 'app' && panelLink.chatsOn('app')}>
                  Chats in the Atelier app
                </MenuItem>
                <MenuItem icon={on === 'server' ? Check : undefined} onClick={() => on !== 'server' && panelLink.chatsOn('server')}>
                  Chats on the server
                </MenuItem>
              </>
            )}
            {!onServer && (
              <MenuItem icon={Settings} onClick={() => panelLink.reveal({ settings: 'computer' })}>
                Browser settings in the app
              </MenuItem>
            )}
            <MenuItem icon={LogIn} onClick={panelLink.openSettings}>
              This browser’s sign-in…
            </MenuItem>
          </MenuContent>
        </Menu>
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <Outlet />
      </div>
      {recent && <RecentSessions current={sessionId ?? null} onPick={pick} onClose={() => setRecent(false)} />}
    </div>
  );
}

/** Recent sessions: the person's chats, to go on with one next to this tab. */
function RecentSessions({ current, onPick, onClose }: { current: string | null; onPick(id: string): void; onClose(): void }) {
  const { data: sessions, isLoading } = useSessions({ mode: 'chat' });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-x-2 top-12 bottom-2 z-50 flex flex-col overflow-hidden rounded-xl border border-line-subtle bg-bg shadow-lg" role="dialog" aria-label="Recent sessions">
      <div className="flex h-12 shrink-0 items-center justify-between pr-2 pl-4">
        <h2 className="text-body font-medium">Recent sessions</h2>
        <IconButton icon={X} label="Close" onClick={onClose} />
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {isLoading && (
          <li className="flex justify-center py-6">
            <Spinner label="Loading chats" />
          </li>
        )}
        {sessions?.length === 0 && <li className="px-3 py-4 text-footnote text-fg-muted">No chats yet.</li>}
        {sessions?.slice(0, 100).map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onPick(s.id)}
              className={cn(
                'flex h-10 w-full min-w-0 items-center gap-3 rounded-md px-3 text-left text-body outline-none focus-ring hover:bg-fill-ghost-hover',
                s.id === current && 'bg-fill-ghost-hover',
              )}
            >
              <span className={cn('size-2 shrink-0 rounded-full border', s.status === 'running' || s.status === 'waiting' ? 'border-accent bg-accent' : 'border-fg-muted')} aria-hidden />
              <span className="truncate text-fg-secondary">{sessionTitle(s)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A new chat for the tab: the composer at the bottom, with the permission mode, the model and its effort. */
function PanelHome() {
  const { data: models } = useModels();
  const defaultModel = useDefaultModel('chat');
  const [modelRef, setModelRef] = useState<string | null>(null);
  const [effort, setEffort] = useState<Effort | null>(null);
  const [pickedMode, setPickedMode] = useState<PermissionMode | null>(null);
  const mode = useEffectiveMode(pickedMode);
  const [pickingModel, setPickingModel] = useState(false);
  const attachments = useAttachments(draftKeys.newChat);
  const { sending, start } = useStartSession(attachments);
  const connectors = useNewConnectors();
  const research = useNewResearch();
  const imageModel = useNewImageModel();
  const composer = useRef<ComposerHandle>(null);
  const model = models?.find((m) => m.ref === modelRef) ?? defaultModel;
  const providerType = useProviderType(model?.providerId);

  const send = (text: string) => {
    if (!model) return;
    void start(
      {
        mode: 'chat',
        model: model.ref,
        effort,
        permissionMode: chatMode(mode),
        ...(connectors.off.length ? { connectorsOff: [...connectors.off] } : {}),
        ...(research?.on ? { research: true } : {}),
        ...(imageModel?.ref ? { imageModel: imageModel.ref } : {}),
      },
      text,
    ).then((result) => {
      if (result === 'updating') composer.current?.append(text);
    });
  };

  return (
    <FileDropZone onFiles={(files) => void attachments.add(files)}>
      <div className="flex min-h-0 flex-1 flex-col justify-end px-3 pb-3">
        <Composer
          ref={composer}
          variant="new"
          draftKey={draftKeys.newChat}
          connectors={connectors}
          research={research}
          imageModel={imageModel}
          autoFocus
          attachments={attachments}
          model={model}
          streaming={sending}
          commands={[modelCommand(() => setPickingModel(true))]}
          onSubmit={send}
          footerStart={<PermissionModePicker value={chatMode(mode)} onChange={setPickedMode} modes={CHAT_MODES} hint={false} />}
          footerEnd={
            <>
              {model && <NewSessionContextButton limit={model.contextLength} provider={providerType} providerId={model.providerId} />}
              <ModelPicker open={pickingModel} onOpenChange={setPickingModel} model={model} mode="chat" effort={effort} onModelChange={setModelRef} onEffortChange={setEffort} />
            </>
          }
        />
      </div>
    </FileDropZone>
  );
}

/** A page of the app that isn't in the panel (a project, a folder): it opens in the app's window. */
function ElsewhereInApp() {
  const navigate = useNavigate();
  return (
    <PanelMessage title="This is in the Atelier app">
      <Button
        variant="secondary"
        onClick={() => {
          panelLink.reveal({});
          void navigate({ to: '/' });
        }}
      >
        Open the Atelier app
      </Button>
    </PanelMessage>
  );
}

const rootRoute = createRootRoute({ component: PanelShell });
const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: PanelHome });
const chatRoute = createRoute({ getParentRoute: () => rootRoute, path: '/chat/$sessionId', component: ChatPage, remountDeps: ({ params }) => params.sessionId });
const elsewhereRoute = createRoute({ getParentRoute: () => rootRoute, path: '$', component: ElsewhereInApp });

const panelRouter = createRouter({
  routeTree: rootRoute.addChildren([homeRoute, chatRoute, elsewhereRoute]),
  history: createMemoryHistory({ initialEntries: ['/'] }),
});

// ---------------------------------------------------------------- before the connection

function PanelMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-bg px-8 text-center text-fg">
      <BrandMark className="size-8" />
      <p className="text-body text-fg-secondary">{title}</p>
      {children}
    </div>
  );
}

function useLinkState(): LinkState {
  return useSyncExternalStore(panelLink.onState, panelLink.state);
}

function linkProblem(state: LinkState): string {
  if (state.kind === 'offline')
    return panelLink.on() === 'server' && panelLink.hasOpened()
      ? 'Can’t reach the Atelier server right now. Trying again…'
      : 'Atelier isn’t running. Open the Atelier app on this computer, or sign this browser in to an Atelier server, and the chat appears here.';
  if (state.kind === 'closed') return state.problem ?? 'The Atelier app closed the connection.';
  return 'Connecting to Atelier…';
}

/** The chat once the app has answered; until then (and when it can't), what is wrong and a way to try again. */
export function PanelRoot() {
  const state = useLinkState();
  // Moved to the other connection (the app went, the person chose): what showed was the other backend's.
  useEffect(
    () =>
      panelLink.onSwitch(() => {
        queryClient.clear();
        void panelRouter.navigate({ to: '/' });
      }),
    [],
  );
  // Once the chat has shown, a lost connection is a bar above it rather than taking it away.
  if (!panelLink.hasOpened())
    return (
      <PanelMessage title={linkProblem(state)}>
        {state.kind === 'connecting' ? (
          <Spinner label="Connecting" />
        ) : (
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="secondary" onClick={panelLink.retry}>
              Try again
            </Button>
            {state.kind === 'offline' && (
              <Button variant="ghost" onClick={panelLink.openSettings}>
                Sign in to a server
              </Button>
            )}
          </div>
        )}
      </PanelMessage>
    );
  return (
    <div className="flex h-full flex-col">
      {state.kind !== 'open' && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line-subtle bg-surface-raised px-3 py-2 text-footnote text-fg-secondary" role="status">
          <span className="min-w-0 flex-1">{linkProblem(state)}</span>
          {state.kind !== 'connecting' && (
            <Button size="sm" variant="secondary" onClick={panelLink.retry}>
              Try again
            </Button>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {/* Minimal: tool cards start closed (and their rows don't open in the panel, chat/parts.tsx Summary). */}
        <ToolCardsOpen.Provider value={false}>
          <RouterProvider router={panelRouter} />
        </ToolCardsOpen.Provider>
      </div>
    </div>
  );
}
