import { openReporter } from '../features/reports/open-report.ts';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Command } from 'cmdk';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { Bug, CircleDot, Code2, FolderClosed, Ghost, Lightbulb, Lock, MessageCircleQuestion, MessageSquare, Plus, Search, Settings as SettingsIcon, Shapes, Signpost, Users, type LucideIcon } from 'lucide-react';
import { desktop } from '../lib/platform.ts';
import { Icon, Kbd, cn } from '../components/ui/index.ts';
import { dialogBackdropClass } from '../components/ui/styles.ts';
import { relativeTime } from '../lib/dates.ts';
import { useQuery } from '@tanstack/react-query';
import { useProjects, useSessions } from '../lib/queries.ts';
import { rpc } from '../lib/rpc.ts';
import { artifactRoute } from '../features/artifacts/artifacts-page.tsx';
import { useUnifiedChat } from '../lib/unified-chat.ts';
import { useUi } from '../lib/ui-store.ts';
import { useMode, useNewChat, useNewTemporaryChat, useOpenSettings } from './navigation.ts';
import { useNextSession } from './attention.ts';
import { useLockNow, useScreenLock } from '../features/auth/screen-lock.ts';
import { sessionTitle } from '../lib/sessions.ts';
import { JoinLinkDialog } from '../features/coop/join-link-dialog.tsx';
import { DecideDialog, useDecideOffered } from '../features/decisions/decide-dialog.tsx';

interface Action {
  id: string;
  label: string;
  icon: LucideIcon;
  run(): void;
}

/** Cmd/Ctrl+K: app actions plus full-text search over chats (titles and message text), and old Cowork tasks with Chat and Cowork in one. */
export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPaletteOpen);
  const [query, setQuery] = useState('');
  const search = useDeferredValue(query.trim());
  const unified = useUnifiedChat();
  const chatSearch = useSessions({ mode: 'chat', ...(search ? { query: search } : {}) });
  const { data: sessions } = chatSearch;
  const taskSearch = useSessions({ mode: 'work', ...(search ? { query: search } : {}) }, { enabled: unified });
  const { data: tasks } = taskSearch;
  // Typing searches everything, as in Claude: Code sessions, projects and artifacts too, each in its own group.
  const codeSearch = useSessions({ mode: 'code', query: search }, { enabled: !!search });
  const { data: codeSessions } = codeSearch;
  const { data: projects } = useProjects();
  const artifactSearch = useQuery({
    queryKey: ['artifacts', 'palette'],
    queryFn: () => rpc().call('artifacts.listAll', { limit: 200 }),
    enabled: open && !!search,
    staleTime: 30_000,
  });
  const { data: artifactList } = artifactSearch;
  // "Nothing matches" is only true once every search has answered.
  const searches = [chatSearch, ...(unified ? [taskSearch] : []), codeSearch, artifactSearch];
  const searching = searches.some((q) => q.isPlaceholderData || (q.isPending && q.isFetching));
  const failed = searches.some((q) => q.isError);
  const openArtifact = useUi((s) => s.openArtifact);
  const needle = search.toLowerCase();
  const code = search ? (codeSessions ?? []).slice(0, 8) : [];
  const projectHits = search ? (projects ?? []).filter((p) => p.name.toLowerCase().includes(needle)).slice(0, 5) : [];
  const artifactHits = search ? (artifactList?.items ?? []).filter((a) => a.title.toLowerCase().includes(needle)).slice(0, 6) : [];
  const navigate = useNavigate();
  const newChat = useNewChat();
  const newTemporaryChat = useNewTemporaryChat();
  const goNext = useNextSession();
  const mode = useMode();
  const openSettings = useOpenSettings();
  const lock = useScreenLock();
  const lockNow = useLockNow(openSettings);
  const [joining, setJoining] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const decide = useDecideOffered();

  const close = () => {
    setOpen(false);
    setQuery('');
  };
  const actions: Action[] = [
    { id: 'new-chat', label: { chat: 'New chat', work: 'New Cowork task', code: 'New session' }[mode], icon: Plus, run: newChat },
    { id: 'new-temporary-chat', label: 'New temporary chat', icon: Ghost, run: newTemporaryChat },
    { id: 'next-session', label: 'Go to the next chat that needs you', icon: CircleDot, run: goNext },
    ...(desktop?.quick?.toggle ? [{ id: 'quick', label: 'Quick question', icon: MessageCircleQuestion, run: () => desktop?.quick?.toggle?.() }] : []),
    { id: 'join-coop', label: 'Join a co-op session…', icon: Users, run: () => setJoining(true) },
    ...(decide ? [{ id: 'decide', label: 'Decide', icon: Signpost, run: () => setDeciding(true) }] : []),
    { id: 'settings', label: 'Settings', icon: SettingsIcon, run: () => openSettings() },
    { id: 'report-issue', label: 'Report an issue…', icon: Bug, run: () => void openReporter('issue') },
    { id: 'request-feature', label: 'Request a feature…', icon: Lightbulb, run: () => void openReporter('feature') },
    ...(lock?.enabled ? [{ id: 'lock', label: 'Lock Atelier', icon: Lock, run: lockNow }] : []),
  ].filter((a) => a.label.toLowerCase().includes(search.toLowerCase()));
  const chats = [...(sessions ?? []), ...(unified ? (tasks ?? []) : [])].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, search ? 20 : 8);

  return (
    <>
    <JoinLinkDialog open={joining} onOpenChange={setJoining} />
    {(decide || deciding) && <DecideDialog open={deciding} onOpenChange={setDeciding} />}
    <BaseDialog.Root open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={dialogBackdropClass} />
        <BaseDialog.Popup
          aria-label="Search"
          className={cn(
            'fixed top-[146px] left-1/2 z-(--at-layout-z-modal) flex h-[min(582px,calc(100dvh-170px))] w-(--at-layout-palette-width) max-w-[calc(100vw-32px)] -translate-x-1/2 flex-col overflow-hidden',
            'rounded-palette bg-popover text-fg shadow-lg ring-1 ring-line outline-none',
            'transition-[opacity,scale] duration-(--at-duration-base) ease-out data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0',
          )}
        >
          <Command shouldFilter={false} loop className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-3 px-6 pt-5 pb-2">
              <Icon icon={Search} size="md" className="text-fg-muted" />
              <Command.Input
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder="Search chats, Code, projects and artifacts"
                className="h-6 flex-1 bg-transparent text-[16px] leading-6 text-fg outline-none placeholder:text-fg-muted"
              />
            </div>
            <Command.List className="min-h-0 flex-1 overflow-y-auto pr-2.5 pb-2 pl-[11px]">
              <Command.Empty className="px-3 py-8 text-center text-body text-fg-muted">
                {searching || search !== query.trim() ? 'Searching…' : failed ? 'Search isn’t available right now.' : `Nothing matches “${search}”.`}
              </Command.Empty>
              {actions.length > 0 && (
                <Group heading="Actions">
                  {actions.map((a) => (
                    <Item key={a.id} value={a.id} icon={a.icon} onSelect={() => (close(), a.run())}>
                      {a.label}
                    </Item>
                  ))}
                </Group>
              )}
              {chats.length > 0 && (
                <Group heading={search ? 'Chats' : 'Recent chats'}>
                  {chats.map((s) => (
                    <Item
                      key={s.id}
                      value={s.id}
                      icon={MessageSquare}
                      hint={relativeTime(s.updatedAt)}
                      onSelect={() => {
                        close();
                        void navigate({ to: '/chat/$sessionId', params: { sessionId: s.id } });
                      }}
                    >
                      {sessionTitle(s)}
                    </Item>
                  ))}
                </Group>
              )}
              {code.length > 0 && (
                <Group heading="Code">
                  {code.map((s) => (
                    <Item
                      key={s.id}
                      value={s.id}
                      icon={Code2}
                      hint={relativeTime(s.updatedAt)}
                      onSelect={() => {
                        close();
                        void navigate({ to: '/code/$sessionId', params: { sessionId: s.id } });
                      }}
                    >
                      {sessionTitle(s)}
                    </Item>
                  ))}
                </Group>
              )}
              {artifactHits.length > 0 && (
                <Group heading="Artifacts">
                  {artifactHits.map((a) => (
                    <Item
                      key={a.id}
                      value={`artifact:${a.id}`}
                      icon={Shapes}
                      hint={relativeTime(a.updatedAt)}
                      onSelect={() => {
                        close();
                        openArtifact(a.sessionId, a.id);
                        void navigate({ to: artifactRoute(a), params: { sessionId: a.sessionId } });
                      }}
                    >
                      {a.title}
                    </Item>
                  ))}
                </Group>
              )}
              {projectHits.length > 0 && (
                <Group heading="Projects">
                  {projectHits.map((p) => (
                    <Item
                      key={p.id}
                      value={`project:${p.id}`}
                      icon={FolderClosed}
                      onSelect={() => {
                        close();
                        void navigate({ to: '/projects/$projectId', params: { projectId: p.id } });
                      }}
                    >
                      {p.name}
                    </Item>
                  ))}
                </Group>
              )}
            </Command.List>
            <div className="flex h-10 shrink-0 items-center gap-4 border-t border-line-subtle px-6 text-footnote text-fg-muted">
              <span className="flex items-center gap-1.5">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd> Navigate
              </span>
              <span className="flex items-center gap-1.5">
                <Kbd>↵</Kbd> Open
              </span>
              <span className="flex items-center gap-1.5">
                <Kbd>Esc</Kbd> Close
              </span>
            </div>
          </Command>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
    </>
  );
}

function Group({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <Command.Group
      heading={heading}
      className="pt-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-footnote [&_[cmdk-group-heading]]:text-fg-muted"
    >
      {children}
    </Command.Group>
  );
}

function Item({ value, icon, hint, onSelect, children }: { value: string; icon: LucideIcon; hint?: string; onSelect(): void; children: ReactNode }) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex h-9 cursor-default items-center gap-2.5 rounded-lg px-3 text-body text-fg outline-none select-none data-[selected=true]:bg-fill-ghost-hover"
    >
      <Icon icon={icon} className="text-fg-secondary" />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="shrink-0 text-footnote text-fg-muted">{hint}</span>}
    </Command.Item>
  );
}
