/** Pieces the Chat and Code session pages share: the header, following the stream, the context meter and the built-in commands. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject, type UIEvent } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowDown,
  Box,
  ChevronDown,
  FoldVertical,
  FolderMinus,
  FolderPlus,
  Goal,
  Pencil,
  Pin,
  PinOff,
  Repeat,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import { formatInterval, parseLoopCommand, type SessionSummary } from '@atelier/protocol';
import {
  ConfirmDialog,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSubmenu,
  MenuTrigger,
  ThinkingDots,
  cn,
  toast,
} from '../../components/ui/index.ts';
import { trafficLightInset, useSidebarHidden } from '../../app/chrome.tsx';
import { MODE_HOME } from '../../app/navigation.ts';
import { RenameDialog } from '../../app/session-rows.tsx';
import { describeError, rpc } from '../../lib/rpc.ts';
import { useSplitCell } from '../../lib/split-cell.tsx';
import { isLocal } from '../auth/screen-lock.ts';
import { usePrefs, useProjects } from '../../lib/queries.ts';
import { sessionNoun, sessionTitle } from '../../lib/sessions.ts';
import { CoopButton } from '../coop/coop-button.tsx';
import { useCoopView } from '../coop/coop.ts';
import type { SlashCommand } from './composer-menu.tsx';

/** How long a smooth scroll to the bottom keeps the reader's own scroll events from ending the following. */
const SMOOTH_MS = 700;

/** This near the bottom, a reader who is scrolling down (or just arrived) is taken to be at it, and followed again. */
const NEAR_BOTTOM_PX = 32;

/**
 * Follows new content while the reader is at the bottom; stays put once they scroll up, by however little: a slow scroll
 * up while a reply streams used to stay inside the "near the bottom" margin, so every new line pulled the page down
 * again and the two fought, up and down. `followSmooth` is for the
 * moment a message is sent (and the arrow button): it brings the reader down to the new message with a scroll
 * animation instead of leaving them where they were.
 */
export function useFollowScroll(content: unknown, streaming = false) {
  const ref = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const following = useRef(true);
  following.current = atBottom;
  // Until then the page scrolls to the bottom with an animation, and its scroll events aren't the reader's.
  const smoothUntil = useRef(0);
  /** Where the scroll stood at the last scroll event, to tell which way this one went. */
  const lastTop = useRef(0);
  const live = useRef(streaming);
  live.current = streaming;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !atBottom) return;
    // The animation that followSmooth started is under way and aims at the end as it grows: starting it again for
    // every new word (a fast local model writes a hundred a second) made it stutter. The size watch below snaps at its end.
    if (Date.now() < smoothUntil.current) return;
    el.scrollTop = el.scrollHeight;
  }, [content, atBottom]);
  // Height that changes after React is done (Streamdown draws new blocks a moment later, code is highlighted, pictures
  // load) is followed too, before the frame is painted, so the page doesn't lag a step behind and catch up with a jump.
  // While a reply streams the text never gets shorter: a half-written table or list that draws shorter for a moment
  // would pull the page down and back up, so the height it reached is held until the reply ends.
  const watched = useRef<{ el: HTMLDivElement; observer: ResizeObserver; tallest: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    if (watched.current?.el !== el) {
      watched.current?.observer.disconnect();
      const state = {
        el,
        tallest: 0,
        observer: new ResizeObserver(() => {
          const body = el.firstElementChild as HTMLElement | null;
          if (body) {
            const height = body.getBoundingClientRect().height;
            if (live.current && following.current && height < state.tallest - 1) body.style.minHeight = `${state.tallest}px`;
            else state.tallest = Math.max(height, live.current ? state.tallest : 0);
          }
          if (following.current && Date.now() >= smoothUntil.current) el.scrollTop = el.scrollHeight;
        }),
      };
      watched.current = state;
    }
    const { observer } = watched.current;
    observer.disconnect();
    observer.observe(el);
    const body = el.firstElementChild;
    if (body) observer.observe(body);
  });
  useEffect(() => {
    const state = watched.current;
    if (streaming || !state) return;
    // The reply ended: its own height again.
    state.tallest = 0;
    const body = state.el.firstElementChild as HTMLElement | null;
    if (body?.style.minHeight) body.style.minHeight = '';
  }, [streaming]);
  useEffect(() => () => watched.current?.observer.disconnect(), []);
  // The wheel (and a trackpad's two fingers) say which way the reader wants to go before the page has moved. Waiting for
  // the scroll event is too late while a reply streams: the next line may have pulled the page down in between, and the
  // reader's small step up is lost, again and again.
  const wheeled = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || wheeled.current === el) return;
    wheeled.current = el;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY >= 0 || e.ctrlKey || el.scrollHeight - el.clientHeight <= 1) return;
      smoothUntil.current = 0;
      setAtBottom(false);
    };
    el.addEventListener('wheel', onWheel, { passive: true });
  });
  return {
    ref,
    atBottom,
    follow: () => setAtBottom(true),
    followSmooth: () => {
      setAtBottom(true);
      const el = ref.current;
      if (!el || typeof el.scrollTo !== 'function') return;
      smoothUntil.current = Date.now() + SMOOTH_MS;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      // Whatever arrived during the animation: the end, once it is over.
      setTimeout(() => {
        if (following.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
      }, SMOOTH_MS);
    },
    onScroll: (e: UIEvent<HTMLElement>) => {
      const el = e.currentTarget;
      const up = el.scrollTop < lastTop.current - 0.5;
      lastTop.current = el.scrollTop;
      if (Date.now() < smoothUntil.current) return;
      const below = el.scrollHeight - el.scrollTop - el.clientHeight;
      // Up and no longer at the very end: the reader moved, and is left alone until they come back down. (Content that
      // shrinks also lowers the scroll position, but leaves it at the end.) Following never scrolls up by itself.
      setAtBottom(up ? below <= 1 : below < NEAR_BOTTOM_PX);
    },
  };
}

/** Where the reader was before the whole transcript was drawn again: at the bottom, or a turn at some height in the window. */
type Place = { bottom: true } | { index: number; offset: number };

/**
 * Keeps the reader's place across a change that draws the whole transcript again (Code's Normal, Thinking and Verbose
 * views open and close every card, so everything moves): `capture` before the change, `restore` right after it is laid
 * out. At the bottom it stays at the bottom; scrolled up, the first turn that starts in the window stays at the same height.
 * Turns are found by their place among the transcript's rows, which a view change leaves as they were.
 */
export function useKeepPlace(ref: RefObject<HTMLDivElement | null>, atBottom: boolean) {
  const saved = useRef<Place | null>(null);
  const bottom = useRef(atBottom);
  useLayoutEffect(() => {
    bottom.current = atBottom;
  }, [atBottom]);
  return useMemo(() => {
    const rows = (el: HTMLElement) => [...(el.querySelector('[data-transcript-turns]')?.children ?? [])];
    const restoreOnce = () => {
      const el = ref.current;
      const place = saved.current;
      if (!el || !place) return;
      if ('bottom' in place) {
        el.scrollTop = el.scrollHeight;
        return;
      }
      const row = rows(el)[place.index];
      if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - place.offset;
    };
    return {
      capture() {
        const el = ref.current;
        if (!el) return;
        if (bottom.current) {
          saved.current = { bottom: true };
          return;
        }
        const top = el.getBoundingClientRect().top;
        const list = rows(el);
        // The first turn that starts in the window: one cut off above may shrink out of sight in the new view. A turn taller
        // than the window, started above it, is kept by the part in view instead.
        const starts = list.findIndex((row) => row.getBoundingClientRect().top >= top);
        const index = starts >= 0 ? starts : list.findIndex((row) => row.getBoundingClientRect().bottom > top);
        saved.current = index < 0 ? null : { index, offset: list[index]!.getBoundingClientRect().top - top };
      },
      restore() {
        if (!saved.current) return;
        restoreOnce();
        // Code and pictures that finish drawing a moment later change heights again: once more on the next frame.
        requestAnimationFrame(() => {
          restoreOnce();
          saved.current = null;
        });
      },
    };
  }, [ref]);
}

/** The arrow that brings a reader who scrolled up back down; while the model works it shows that it still does. */
export function ScrollToBottom({ onClick, working = false }: { onClick(): void; working?: boolean }) {
  return (
    <button
      type="button"
      aria-label={working ? 'Scroll to bottom, still working' : 'Scroll to bottom'}
      onClick={onClick}
      className={cn(
        'absolute bottom-6 left-1/2 flex h-8 -translate-x-1/2 items-center justify-center gap-1.5 rounded-full bg-popover text-fg-secondary shadow-popover outline-none focus-ring hover:text-fg',
        working ? 'px-3' : 'w-8',
      )}
    >
      <Icon icon={ArrowDown} />
      {working && <ThinkingDots aria-hidden="true" />}
    </button>
  );
}

/** Summarizes the conversation so far (Code: `/compact [focus]` and the context popover's Compact session). */
export function compactSession(sessionId: string, focus?: string): void {
  // The conversation itself shows the command, the compacting line and the divider: only a failure needs a word here.
  void rpc()
    .call('chat.compact', { sessionId, ...(focus ? { focus } : {}) })
    .catch((e: unknown) => toast.error(describeError(e).message));
}

export function compactCommand(sessionId: string): SlashCommand {
  return {
    name: 'compact',
    description: 'Summarize the conversation so far to free up context',
    argumentHint: '[focus]',
    icon: FoldVertical,
    run: (focus) => compactSession(sessionId, focus),
  };
}

/**
 * `/loop [interval] <prompt>` (Code and Cowork): sends the prompt now and again every interval while the session is
 * idle. `/loop` alone shows the session's loops (`list`), `/loop stop [n]` stops them. The backend keeps the loops.
 */
export function loopCommand(sessionId: string, list: () => void): SlashCommand {
  return {
    name: 'loop',
    description: 'Send a prompt now and again every interval while the session is idle',
    argumentHint: '[interval] <prompt>',
    icon: Repeat,
    run: (args) => void runLoopCommand(sessionId, args, list),
  };
}

async function runLoopCommand(sessionId: string, args: string, list: () => void): Promise<void> {
  const command = parseLoopCommand(args);
  try {
    switch (command.action) {
      case 'error':
        toast.error(command.message);
        return;
      case 'list':
        list();
        return;
      case 'stop': {
        const { stopped } = await rpc().call('loops.stop', { sessionId, target: command.target });
        if (stopped) toast.success(stopped === 1 ? 'Stopped the loop.' : `Stopped ${stopped} loops.`);
        else
          toast.error(
            command.target
              ? `There is no loop “${command.target}” in this session.`
              : 'This session has no loops running.',
          );
        return;
      }
      case 'start': {
        const { intervalMs } = await rpc().call('loops.start', {
          sessionId,
          prompt: command.prompt,
          intervalMs: command.intervalMs,
        });
        const rounded = intervalMs > command.intervalMs ? ' (the shortest interval)' : '';
        toast.success(`Loop started: every ${formatInterval(intervalMs)}${rounded}`, { description: command.prompt });
      }
    }
  } catch (e) {
    toast.error(describeError(e).message);
  }
}

export function clearCommand(startNew: () => void): SlashCommand {
  return { name: 'clear', description: 'Start a new session', icon: SquarePen, run: startNew };
}

export function modelCommand(openPicker: () => void): SlashCommand {
  return { name: 'model', description: 'Choose the model', icon: Box, run: openPicker };
}

/**
 * 48px header: the title menu (pin, rename, delete), then `children` (Code adds the workspace and pane toggle), then the
 * Co-op button at the end (`coopButton={false}`: the page places it itself). A co-op guest's title is only the title:
 * renaming, pinning and deleting the session are the host's.
 */
export function SessionHeader({
  session,
  children,
  coopButton = true,
}: {
  session: SessionSummary | null;
  children?: ReactNode;
  coopButton?: boolean;
}) {
  const coop = useCoopView();
  const guest = coop.shared && !coop.isHost;
  const sidebarHidden = useSidebarHidden();
  const { prefs } = usePrefs();
  const { data: projects } = useProjects();
  const project = session?.projectId ? projects?.find((p) => p.id === session.projectId) : undefined;
  const setProject = (projectId: string | null) =>
    session &&
    void rpc()
      .call('sessions.update', { id: session.id, projectId })
      .catch((error: unknown) => toast.error(describeError(error).message));
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // In a split view each cell has its own header, and the second one doesn't sit under the window's controls.
  const cell = useSplitCell();

  return (
    <header
      className={cn(
        'app-drag titlebar-aligned flex h-(--at-layout-header-height) shrink-0 items-center gap-2 pl-4',
        !cell || cell.last ? 'pr-[calc(var(--at-window-controls)+1rem)]' : 'pr-4',
        sidebarHidden && (!cell || cell.first) && (trafficLightInset ? 'pl-[112px]' : 'pl-11'),
      )}
    >
      {session && guest && (
        <span className="flex h-7 max-w-[min(480px,60%)] min-w-0 items-center gap-1.5 px-2 text-body text-fg">
          <span className="truncate">{sessionTitle(session)}</span>
          <span className="shrink-0 text-footnote text-fg-muted">· {coop.hostName}</span>
        </span>
      )}
      {session && !guest && session.mode === 'chat' && project && (
        <>
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            className="app-no-drag flex h-7 max-w-48 min-w-0 items-center rounded-md px-2 text-body text-fg-muted outline-none focus-ring hover:bg-fill-ghost-hover hover:text-fg"
          >
            <span className="truncate">{project.name}</span>
          </Link>
          <span aria-hidden className="-mx-1 text-body text-fg-muted">/</span>
        </>
      )}
      {session && !guest && (
        <Menu>
          <MenuTrigger className="app-no-drag flex h-7 max-w-[min(480px,60%)] min-w-0 items-center gap-1 rounded-md px-2 text-body text-fg outline-none focus-ring hover:bg-fill-ghost-hover data-popup-open:bg-fill-ghost-hover">
            <span className="truncate">{sessionTitle(session)}</span>
            <Icon icon={ChevronDown} className="text-fg-muted" />
          </MenuTrigger>
          <MenuContent className="w-52">
            <MenuItem
              icon={session.pinnedAt ? PinOff : Pin}
              onClick={() => void rpc().call('sessions.update', { id: session.id, pinned: !session.pinnedAt })}
            >
              {session.pinnedAt ? 'Unpin' : 'Pin'}
            </MenuItem>
            <MenuItem icon={Pencil} onClick={() => setRenaming(true)}>
              Rename
            </MenuItem>
            {session.mode === 'chat' && !!projects?.length && (
              <MenuSubmenu label="Add to project" icon={FolderPlus}>
                {projects.map((p) => (
                  <MenuItem key={p.id} disabled={p.id === session.projectId} onClick={() => setProject(p.id)}>
                    {p.name}
                  </MenuItem>
                ))}
              </MenuSubmenu>
            )}
            {session.mode === 'chat' && session.projectId && (
              <MenuItem icon={FolderMinus} onClick={() => setProject(null)}>
                Remove from project
              </MenuItem>
            )}
            {!isLocal() && (
              <MenuItem
                disabled={prefs?.remoteControl === false}
                onClick={() =>
                  void rpc()
                    .call('sessions.update', { id: session.id, remoteControl: session.remoteControl === false })
                    .catch((error: unknown) => toast.error(describeError(error).message))
                }
              >
                {prefs?.remoteControl === false
                  ? 'Remote control disabled in account'
                  : `Remote control: ${session.remoteControl === false ? 'Off' : 'On'}`}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem icon={Trash2} danger onClick={() => setDeleting(true)}>
              Delete
            </MenuItem>
          </MenuContent>
        </Menu>
      )}
      {children}
      {session && coopButton && <CoopButton session={session} className="ml-auto" />}
      {cell && (
        <IconButton
          icon={X}
          label="Close split view"
          size="sm"
          className="app-no-drag text-fg-secondary"
          onClick={cell.close}
        />
      )}
      {session && (
        <>
          <RenameDialog session={session} open={renaming} onOpenChange={setRenaming} />
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={`Delete ${sessionNoun(session)}?`}
            description={`“${sessionTitle(session)}” and its artifacts will be deleted. This can’t be undone.`}
            onConfirm={async () => {
              await rpc().call('sessions.delete', { id: session.id });
              void navigate({ to: MODE_HOME[session.mode] });
            }}
          />
        </>
      )}
    </header>
  );
}

/** Words after `/goal` that end the goal instead of setting one. */
const GOAL_OFF = /^(clear|off|stop|none|reset|done)$/i;

/**
 * `/goal <what must be true>` (Code and Cowork): sets the session's goal and sends it as a message. From then on a
 * turn that ends goes back to work until a check of the conversation says the goal is reached, or only the person can
 * go on. `/goal` alone says what the goal is; `/goal clear` ends it.
 */
export function goalCommand(sessionId: string, current: string | undefined, send: (text: string) => void): SlashCommand {
  return {
    name: 'goal',
    description: 'Keep working until something is true',
    argumentHint: '<what must be true> | clear',
    icon: Goal,
    run: (args) => {
      const goal = args.trim();
      if (!goal) return void (current ? toast.info(`Goal: ${current}`) : toast.info('No goal is set. Write /goal and what must be true, for example "/goal the tests pass".'));
      const clear = GOAL_OFF.test(goal);
      void rpc()
        .call('chat.goal', { sessionId, goal: clear ? null : goal })
        .then(() => {
          if (clear) toast.success('Goal cleared.');
          else send(goal);
        })
        .catch((e: unknown) => toast.error(describeError(e).message));
    },
  };
}

/** Above the message box while a goal is set: what it is, and a button that ends it. */
export function GoalBar({ sessionId, goal }: { sessionId: string; goal: string }) {
  return (
    <div className="mb-1.5 flex items-center gap-2 rounded-lg bg-fill px-3 py-1.5 text-footnote text-fg-secondary" role="status">
      <Icon icon={Goal} className="shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate" title={goal}>
        <span className="text-fg-muted">Working until: </span>
        {goal}
      </span>
      <IconButton icon={X} label="Clear the goal" size="xs" onClick={() => void rpc().call('chat.goal', { sessionId, goal: null }).catch((e: unknown) => toast.error(describeError(e).message))} />
    </div>
  );
}
