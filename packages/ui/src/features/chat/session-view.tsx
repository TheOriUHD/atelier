/** Pieces the Chat and Code session pages share: the header, following the stream, the context meter and the built-in commands. */
import { desktop } from '../../lib/platform.ts';
import { quickWindow } from '../../app/solo.ts';
import { RemindDialog, RemindMenu } from '../../app/remind.tsx';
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
  Maximize2,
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
import { useLeaveSession } from '../../app/navigation.ts';
import { RenameDialog } from '../../app/session-rows.tsx';
import { describeError, rpc } from '../../lib/rpc.ts';
import { useSplitCell } from '../../lib/split-cell.tsx';
import { isLocal } from '../auth/screen-lock.ts';
import { usePrefs, useProjects } from '../../lib/queries.ts';
import { prefersReducedMotion } from '../../lib/motion.ts';
import { sessionNoun, sessionTitle } from '../../lib/sessions.ts';
import { CoopButton } from '../coop/coop-button.tsx';
import { useCoopView } from '../coop/coop.ts';
import type { SlashCommand } from './composer-menu.tsx';

/** A glide to the bottom keeps easing after new content for at least this long: the sent message, then the working line. */
const GLIDE_MS = 600;
/** However much keeps arriving, a glide is over by now, and new content is followed as usual. */
const GLIDE_MAX_MS = 1200;
/** The glide's pace: the time in which it covers about two thirds of what is left. */
const GLIDE_PACE_MS = 80;

/** How long the page keeps its height when a streaming reply draws shorter, before it closes the space. */
const HOLD_MS = 500;
/** After the reader clicks or presses a key in the conversation, what gets shorter is their doing (closed steps). */
const TOUCH_MS = 1000;

/** This near the bottom, a reader who is scrolling down (or just arrived) is taken to be at it, and followed again. */
const NEAR_BOTTOM_PX = 32;

interface Watched {
  el: HTMLDivElement;
  observer: ResizeObserver;
  /** The content's greatest height while the reply streams, kept through a moment of drawing shorter. */
  tallest: number;
  /** The width that height belongs to: narrower or wider (a pane opened or closed), the text wraps anew. */
  width: number;
  hold: ReturnType<typeof setTimeout> | null;
  /** The held space closing. */
  closing: Animation | null;
}

/** Lets go of a held height: the space under the reply closes with a short ease, or at once where that can't run. */
function letGo(state: Watched, following: boolean): void {
  if (state.hold) clearTimeout(state.hold);
  state.hold = null;
  const body = state.el.firstElementChild as HTMLElement | null;
  if (!body?.style.minHeight) return;
  const top = state.el.scrollTop;
  const held = body.getBoundingClientRect().height;
  body.style.minHeight = '';
  const own = body.getBoundingClientRect().height;
  state.tallest = own;
  if (held - own > 1 && typeof body.animate === 'function' && !prefersReducedMotion()) {
    const closing = body.animate([{ minHeight: `${held}px` }, { minHeight: `${own}px` }], { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    state.closing = closing;
    closing.onfinish = closing.oncancel = () => {
      if (state.closing === closing) state.closing = null;
    };
  }
  // Measuring its own height moved the scroll position up.
  state.el.scrollTop = following ? state.el.scrollHeight : top;
}

/**
 * Follows new content while the reader is at the bottom; stays put once they scroll up, by however little: a slow scroll
 * up while a reply streams used to stay inside the "near the bottom" margin, so every new line pulled the page down
 * again and the two fought, up and down. `followSmooth` (the arrow button) glides down to the end from anywhere;
 * `followSent` does so when a message is sent, unless the reader is more than a window's height away, reading something
 * further up: they stay there.
 */
export function useFollowScroll(content: unknown, streaming = false) {
  const ref = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const following = useRef(true);
  /** The glide under way: its end moves with the content, and its scroll events aren't the reader's. */
  const glide = useRef<{ frame: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** Where the scroll stood at the last scroll event, to tell which way this one went. */
  const lastTop = useRef(0);
  const live = useRef(streaming);
  /** The pointer is down in the conversation: text being selected must not move away under it. */
  const held = useRef(false);
  useLayoutEffect(() => {
    following.current = atBottom;
    live.current = streaming;
  }, [atBottom, streaming]);
  const stopGlide = () => {
    if (!glide.current) return;
    cancelAnimationFrame(glide.current.frame);
    clearTimeout(glide.current.timer);
    glide.current = null;
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !atBottom || glide.current || held.current) return;
    el.scrollTop = el.scrollHeight;
  }, [content, atBottom]);
  // Height that changes after React is done (Streamdown draws new blocks a moment later, code is highlighted, pictures
  // load) is followed too, before the frame is painted, so the page doesn't lag a step behind and catch up with a jump.
  // While a reply streams, a half-written table or list can draw shorter for a moment, which would pull the page down
  // and back up: the height it reached is held for that moment. It is let go soon after, so steps that close (by
  // themselves or by the reader) leave no empty space above the message box; a new width starts over at once.
  const watched = useRef<Watched | null>(null);
  const touched = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    if (watched.current?.el !== el) {
      if (watched.current?.hold) clearTimeout(watched.current.hold);
      watched.current?.observer.disconnect();
      const state: Watched = {
        el,
        tallest: 0,
        width: 0,
        hold: null,
        closing: null,
        observer: new ResizeObserver(() => {
          const body = el.firstElementChild as HTMLElement | null;
          if (body && el.clientWidth !== state.width) {
            state.width = el.clientWidth;
            state.closing?.cancel();
            state.closing = null;
            if (state.hold) clearTimeout(state.hold);
            state.hold = null;
            body.style.minHeight = '';
            state.tallest = 0;
          }
          if (body && !state.closing) {
            const height = body.getBoundingClientRect().height;
            const readers = Date.now() - touched.current < TOUCH_MS;
            if (live.current && following.current && !glide.current && !readers && height < state.tallest - 1) {
              body.style.minHeight = `${state.tallest}px`;
              state.hold ??= setTimeout(() => letGo(state, following.current && !glide.current), HOLD_MS);
            } else state.tallest = height;
          }
          if (following.current && !glide.current && !held.current) el.scrollTop = el.scrollHeight;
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
    // The reply ended: its own height again.
    if (!streaming && watched.current) letGo(watched.current, following.current && !glide.current);
  }, [streaming]);
  useEffect(
    () => () => {
      stopGlide();
      if (watched.current?.hold) clearTimeout(watched.current.hold);
      watched.current?.observer.disconnect();
    },
    [],
  );
  // The wheel (and a trackpad's two fingers) say which way the reader wants to go before the page has moved. Waiting for
  // the scroll event is too late while a reply streams: the next line may have pulled the page down in between, and the
  // reader's small step up is lost, again and again.
  const listening = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || listening.current === el) return;
    listening.current = el;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY >= 0 || e.ctrlKey || el.scrollHeight - el.clientHeight <= 1) return;
      stopGlide();
      setAtBottom(false);
    };
    const onTouch = () => {
      touched.current = Date.now();
      stopGlide();
      if (watched.current) letGo(watched.current, following.current && !glide.current);
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('pointerdown', onTouch, { passive: true });
    el.addEventListener('pointerdown', () => (held.current = true), { passive: true });
    el.addEventListener('keydown', onTouch);
  });
  useEffect(() => {
    const el = () => ref.current;
    const release = (e: Event) => {
      if (!held.current) return;
      held.current = false;
      // It was only a click: the page catches up with what came meanwhile. (A cancelled press is a finger scrolling.)
      if (e.type !== 'pointercancel' && el() && following.current && !glide.current) el()!.scrollTop = el()!.scrollHeight;
    };
    // Text selected in a reply being written: the page stays with it, and the arrow goes on to the end.
    const selected = () => {
      const selection = window.getSelection();
      if (!live.current || !following.current || !selection || selection.isCollapsed || !el()?.contains(selection.anchorNode)) return;
      stopGlide();
      following.current = false;
      setAtBottom(false);
    };
    const ends = ['pointerup', 'pointercancel', 'dragend', 'blur'] as const;
    for (const end of ends) window.addEventListener(end, release);
    document.addEventListener('selectionchange', selected);
    return () => {
      for (const end of ends) window.removeEventListener(end, release);
      document.removeEventListener('selectionchange', selected);
    };
  }, []);
  const followSmooth = () => {
    setAtBottom(true);
    following.current = true;
    const el = ref.current;
    if (!el) return;
    stopGlide();
    if (prefersReducedMotion()) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    const started = Date.now();
    // The browser rounds the scroll position; the glide keeps its own, or its last small steps would come to nothing.
    let at = el.scrollTop;
    let set = at;
    let before = performance.now();
    const finish = () => {
      stopGlide();
      if (following.current) el.scrollTop = el.scrollHeight;
    };
    const step = (now: number) => {
      if (!glide.current) return;
      // The browser moved the page along with something that grew above: go on from there, not back.
      if (Math.abs(el.scrollTop - set) > 1) at = el.scrollTop;
      const end = el.scrollHeight - el.clientHeight;
      at += (end - at) * (1 - Math.exp(-Math.max(0, now - before) / GLIDE_PACE_MS));
      before = now;
      if (Math.abs(end - at) < 0.5) at = end;
      el.scrollTop = at;
      set = el.scrollTop;
      if (at === end && Date.now() - started >= GLIDE_MS) return finish();
      glide.current.frame = requestAnimationFrame(step);
    };
    // The timer ends it in a window that draws no frames (hidden behind others).
    glide.current = { frame: requestAnimationFrame(step), timer: setTimeout(finish, GLIDE_MAX_MS) };
  };
  return {
    ref,
    atBottom,
    follow: () => setAtBottom(true),
    /** Puts `el` near the top of the window, `above` pixels under it, and stops following the end (unless it is there). */
    showAt: (el: HTMLElement, above: number) => {
      const box = ref.current;
      if (!box) return;
      stopGlide();
      following.current = false;
      box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - above;
      lastTop.current = box.scrollTop;
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM_PX;
      following.current = atEnd;
      setAtBottom(atEnd);
    },
    /** Puts the page at `top`, where the reader was, and stops following the end (unless it is there). */
    stayAt: (top: number) => {
      const box = ref.current;
      if (!box) return;
      stopGlide();
      box.scrollTop = lastTop.current = top;
      following.current = box.scrollHeight - top - box.clientHeight < NEAR_BOTTOM_PX;
      setAtBottom(following.current);
    },
    /** The page is moved by something else than the reader (Find): it stays where that puts it. */
    letGo: () => {
      stopGlide();
      following.current = false;
      setAtBottom(false);
    },
    followSmooth,
    followSent: () => {
      const el = ref.current;
      if (el && !following.current && el.scrollHeight - el.scrollTop - el.clientHeight > el.clientHeight) return;
      followSmooth();
    },
    onScroll: (e: UIEvent<HTMLElement>) => {
      const el = e.currentTarget;
      const up = el.scrollTop < lastTop.current - 0.5;
      lastTop.current = el.scrollTop;
      if (glide.current) return;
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
export function compactSession(sessionId: string, focus?: string): Promise<boolean> {
  // The conversation itself shows the command, the compacting line and the divider: only a failure needs a word here.
  return rpc()
    .call('chat.compact', { sessionId, ...(focus ? { focus } : {}) })
    .then(
      () => true,
      (e: unknown) => {
        toast.error(describeError(e).message);
        return false;
      },
    );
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
    run: (args) => runLoopCommand(sessionId, args, list),
  };
}

async function runLoopCommand(sessionId: string, args: string, list: () => void): Promise<boolean> {
  const command = parseLoopCommand(args);
  try {
    switch (command.action) {
      case 'error':
        toast.error(command.message);
        return false;
      case 'list':
        list();
        return true;
      case 'stop': {
        const { stopped } = await rpc().call('loops.stop', { sessionId, target: command.target });
        if (stopped) toast.success(stopped === 1 ? 'Stopped the loop.' : `Stopped ${stopped} loops.`);
        else
          toast.error(
            command.target
              ? `There is no loop “${command.target}” in this session.`
              : 'This session has no loops running.',
          );
        return true;
      }
      case 'start': {
        const { intervalMs } = await rpc().call('loops.start', {
          sessionId,
          prompt: command.prompt,
          intervalMs: command.intervalMs,
        });
        const rounded = intervalMs > command.intervalMs ? ' (the shortest interval)' : '';
        toast.success(`Loop started: every ${formatInterval(intervalMs)}${rounded}`, { description: command.prompt });
        return true;
      }
    }
  } catch (e) {
    toast.error(describeError(e).message);
    return false;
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
  const leave = useLeaveSession();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pickingTime, setPickingTime] = useState(false);
  // In a split view each cell has its own header, and the second one doesn't sit under the window's controls.
  const cell = useSplitCell();

  return (
    <header
      className={cn(
        'app-drag titlebar-aligned flex h-(--at-layout-header-height) shrink-0 items-center gap-2 pl-4',
        !cell || cell.last ? 'pr-[calc(var(--at-window-controls)+1rem)]' : 'pr-4',
        sidebarHidden && (!cell || cell.first) && (trafficLightInset ? 'pl-[112px]' : !quickWindow && 'pl-11'),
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
              onClick={() =>
                void rpc()
                  .call('sessions.update', { id: session.id, pinned: !session.pinnedAt })
                  .catch((error: unknown) => toast.error(describeError(error).message))
              }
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
            <RemindMenu session={session} onPickTime={() => setPickingTime(true)} />
            <MenuItem icon={Trash2} danger onClick={() => setDeleting(true)}>
              Delete
            </MenuItem>
          </MenuContent>
        </Menu>
      )}
      {children}
      {quickWindow && session && (
        <span className="app-no-drag ml-auto flex items-center gap-1">
          <IconButton icon={SquarePen} label="New question" size="sm" className="text-fg-secondary" onClick={() => void navigate({ to: '/quick', replace: true })} />
          <IconButton icon={Maximize2} label="Open in Atelier" size="sm" className="text-fg-secondary" onClick={() => desktop?.quick?.openInApp(session.id)} />
        </span>
      )}
      {session && coopButton && !quickWindow && <CoopButton session={session} className="ml-auto" />}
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
          <RemindDialog session={session} open={pickingTime} onOpenChange={setPickingTime} />
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={`Delete ${sessionNoun(session)}?`}
            description={`“${sessionTitle(session)}” and its artifacts will be deleted. This can’t be undone.`}
            onConfirm={async () => {
              await rpc().call('sessions.delete', { id: session.id });
              leave(session);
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
      return rpc()
        .call('chat.goal', { sessionId, goal: clear ? null : goal })
        .then(() => {
          if (clear) toast.success('Goal cleared.');
          else send(goal);
          return true;
        })
        .catch((e: unknown) => {
          toast.error(describeError(e).message);
          return false;
        });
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
