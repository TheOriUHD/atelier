/** The quick question's bar (apps/desktop/src/quick-box.ts): one slim row floating on the screen, which becomes the chat. */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { ChevronDown } from 'lucide-react';
import { isCoopMirror, type SessionSummary } from '@atelier/protocol';
import { quickFlat } from '../../app/solo.ts';
import { BrandMark } from '../../components/brand-mark.tsx';
import { cn, Icon, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, toast } from '../../components/ui/index.ts';
import { desktop, isMac } from '../../lib/platform.ts';
import { useModels, useSessions } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { Composer, FileDropZone, type ComposerHandle } from './composer.tsx';
import { useDefaultModel } from './models.ts';
import { useStartSession } from './start-session.ts';
import { connectionLost, MAYBE_SENT, sendOnce } from '../../lib/send-once.ts';
import { useAttachments } from './use-attachments.ts';

/** Space for the lists that open over the bar ("/" and where it goes): the window can't show anything outside itself. */
const WITH_LIST_PX = 460;
/** The see-through room around the bar (quick-box.ts `QUICK_MARGIN`). */
const MARGINS_PX = quickFlat ? 0 : 48;
const RECENT = 6;
/** The pointer moved this far with the button down: a drag, not a click. */
const DRAG_PX = 4;

/** The bar is dragged by anything that isn't a button or text to select; an empty message has none. */
function moveBar(e: ReactPointerEvent<HTMLDivElement>) {
  const on = e.target as Element;
  const box = on.closest('textarea');
  // A list over the bar is no part of it, though React passes its events here.
  if (e.button !== 0 || !e.currentTarget.contains(on) || on.closest('button, a, input, .app-drag') || box?.value) return;
  const from = { x: e.screenX, y: e.screenY };
  let moving = false;
  const listening = new AbortController();
  const { signal } = listening;
  const { pointerId } = e;
  const move = (ev: PointerEvent) => {
    if (!moving && Math.hypot(ev.screenX - from.x, ev.screenY - from.y) < DRAG_PX) return;
    if (!moving) {
      moving = true;
      // A fast pointer leaves the window before it follows.
      document.documentElement.setPointerCapture(pointerId);
      desktop?.quick?.move?.(from);
    }
    desktop?.quick?.move?.({ x: ev.screenX, y: ev.screenY });
  };
  const end = () => {
    listening.abort();
    if (moving) desktop?.quick?.move?.(null);
  };
  window.addEventListener('pointermove', move, { signal });
  for (const name of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(name, end, { signal });
}

export function QuickPage() {
  const navigate = useNavigate();
  const attachments = useAttachments();
  const { start } = useStartSession(attachments);
  useModels();
  const model = useDefaultModel('chat');
  const { data: chats } = useSessions({ mode: 'chat' });
  const recent = [...(chats ?? [])].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT);
  const [into, setInto] = useState<SessionSummary | null>(null);
  const [noScreen, setNoScreen] = useState(false);
  const composer = useRef<ComposerHandle>(null);
  const page = useRef<HTMLDivElement>(null);

  // As tall as what is in it.
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    const fit = () => desktop?.quick?.resize(document.querySelector('[role="listbox"],[role="menu"]') ? WITH_LIST_PX : (el.firstElementChild as HTMLElement).offsetHeight + MARGINS_PX);
    const sizes = new ResizeObserver(fit);
    for (const child of el.children) sizes.observe(child);
    const lists = new MutationObserver(fit);
    lists.observe(document.body, { childList: true, subtree: true });
    fit();
    return () => {
      sizes.disconnect();
      lists.disconnect();
    };
  }, []);

  // A box dragged anywhere on the screen.
  const { add } = attachments;
  useEffect(
    () =>
      desktop?.quick?.onShot?.((shot) => {
        if ('png' in shot) {
          setNoScreen(false);
          void add([new File([shot.png], 'Screenshot.png', { type: 'image/png' })]);
          composer.current?.focus();
        } else if (shot.problem === 'permission') setNoScreen(true);
        else toast.error('The screenshot didn’t work. Try again.');
      }),
    [add],
  );

  const send = async (text: string) => {
    if (!into) return !!model && start({ mode: 'chat', model: model.ref }, text);
    const own = attachments.parts();
    attachments.clear();
    const parts = [...own, ...(text ? [{ type: 'text' as const, text }] : [])];
    try {
      await sendOnce((clientMutationId) => rpc().call('chat.queue', { sessionId: into.id, parts, clientMutationId }), !isCoopMirror(into.id));
      void navigate({ to: '/chat/$sessionId', params: { sessionId: into.id } });
      return true;
    } catch (error) {
      attachments.restore(own);
      toast.error(connectionLost(error) ? MAYBE_SENT : describeError(error).message);
      return false;
    }
  };

  return (
    <FileDropZone onFiles={(files) => void attachments.add(files)}>
      <div
        ref={page}
        className={cn('flex flex-1 flex-col justify-end', !quickFlat && 'p-6')}
        // Beside the bar is what is behind it: a click there puts it away.
        onPointerDown={(e) => e.target === e.currentTarget && desktop?.quick?.hide()}
      >
        <div className="flex flex-col gap-2" onPointerDown={moveBar}>
          {noScreen && (
            <div role="status" className="flex items-center gap-3 rounded-2xl bg-raised px-4 py-2.5 text-control text-fg-secondary shadow-popover">
              <span className="min-w-0 flex-1">{isMac ? 'To attach screenshots, allow Atelier to record the screen.' : 'The screen gave no picture. Paste a screenshot instead.'}</span>
              {isMac && (
                <button type="button" className="shrink-0 rounded-md px-2 py-1 font-medium text-fg outline-none hover:bg-fill-ghost-hover focus-ring" onClick={() => desktop?.quick?.allowScreen()}>
                  Open System Settings
                </button>
              )}
            </div>
          )}
          <Composer
            ref={composer}
            variant="reply"
            autoFocus
            attachments={attachments}
            model={model}
            streaming={false}
            placeholder="What can I help you with?"
            onSubmit={send}
            bar={{
              // Moved by the system here, which works where an app can't place its own window (Wayland).
              start: <span className="app-drag flex size-8 shrink-0 items-center justify-center"><BrandMark className="size-6" /></span>,
              end: (
                <Menu>
                  <MenuTrigger
                    render={
                      <button type="button" aria-label="Where it goes" className="flex h-8 max-w-44 shrink-0 items-center gap-1 rounded-lg px-2 text-control text-fg-secondary outline-none hover:bg-fill-ghost-hover focus-ring">
                        <span className="truncate">{into ? into.title || 'Untitled' : 'New chat'}</span>
                        <Icon icon={ChevronDown} size="sm" className="shrink-0" />
                      </button>
                    }
                  />
                  <MenuContent side="top" align="end" className="max-w-72">
                    <MenuItem onClick={() => setInto(null)}>New chat</MenuItem>
                    {recent.length > 0 && <MenuSeparator />}
                    {recent.map((chat) => (
                      <MenuItem key={chat.id} onClick={() => setInto(chat)}>
                        <span className="truncate">{chat.title || 'Untitled'}</span>
                      </MenuItem>
                    ))}
                  </MenuContent>
                </Menu>
              ),
            }}
          />
        </div>
      </div>
    </FileDropZone>
  );
}

/** In the shell of that window: its size, a fresh start, the focus, and Esc. */
export function QuickWindow() {
  const navigate = useNavigate();
  const chat = useRouterState({ select: (s) => s.location.pathname.startsWith('/chat/') });
  useEffect(() => desktop?.quick?.conversation(chat), [chat]);
  useEffect(() => desktop?.quick?.onFresh(() => void navigate({ to: '/quick', replace: true })), [navigate]);
  useEffect(() => desktop?.quick?.onShown(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus()), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Esc in the box of a working chat stops it, as ever; it closes open menus and Find first.
      if (e.target instanceof Element && e.target.closest('[role="menu"], [role="dialog"], [role="listbox"], [role="search"]')) return;
      desktop?.quick?.hide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}
