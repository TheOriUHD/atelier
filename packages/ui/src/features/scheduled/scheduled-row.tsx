/** One scheduled item, with what can be done to it: a row of the Scheduled page, and the card in the chat that made it. */
import { useEffect, useReducer, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Bell, CalendarClock, Eye, MessageCircle, MoreHorizontal, Pause, Pencil, Play, Trash2, Zap } from 'lucide-react';
import type { LiveValue, ScheduledItem, ToolCallPart, ToolResultPart } from '@atelier/protocol';
import { cn, Icon, IconButton, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, toast } from '../../components/ui/index.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { ScheduledDialog } from './scheduled-dialog.tsx';
import { stateLabel, useScheduled, whenLabel } from './scheduled.ts';

const ICONS = { reminder: Bell, task: CalendarClock, watch: Eye } as const;

const attempt = (run: Promise<unknown>) => void run.catch((e: unknown) => toast.error(describeError(e).message));

/** How a value that is a number went, oldest to newest; nothing for words, or before there are three. */
export function trend(history: readonly { value: string }[]): string | null {
  const numbers = history.map((h) => {
    const n = /^\D{0,3}(\d[\d.,\s]*)\D{0,6}$/.exec(h.value.trim())?.[1]?.replace(/\s/g, '');
    if (!n) return NaN;
    // "1.299,00" and "1,299.00": the last mark is the decimal one when one or two digits follow it.
    const cents = /[.,](\d{1,2})$/.exec(n)?.[1];
    return Number(n.slice(0, cents ? -cents.length - 1 : undefined).replace(/[.,]/g, '') + (cents ? `.${cents}` : ''));
  });
  if (numbers.length < 3 || numbers.some(Number.isNaN)) return null;
  const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
  return numbers.map((n, i) => `${((i / (numbers.length - 1)) * 60).toFixed(1)},${(high === low ? 10 : 18 - ((n - low) / (high - low)) * 16).toFixed(1)}`).join(' ');
}

/** What a watch last saw, large, with how it went. */
function Live({ live }: { live: LiveValue }) {
  const line = trend(live.history);
  return (
    <div className="flex shrink-0 items-center gap-3" aria-live="polite">
      {line && (
        <svg viewBox="-1 0 62 20" aria-hidden="true" className="h-5 w-16 text-fg-muted @max-sm/row:hidden">
          <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      <span className="max-w-40 truncate text-title font-medium text-fg tabular-nums" title={live.value}>
        {live.value}
      </span>
    </div>
  );
}

export function ScheduledRow({ item, card }: { item: ScheduledItem; card?: boolean }) {
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  // "in 5 min" moves on by itself.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, 30_000);
    return () => clearInterval(timer);
  }, []);
  const { sessionId } = item;
  const openable = !!sessionId && !(card && item.kind === 'reminder');
  const failed = item.lastResult === 'failed' && item.lastError;
  return (
    <div className={cn('@container/row flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5', card ? 'w-full max-w-120 bg-surface inset-ring inset-ring-line' : 'bg-fill-ghost-hover')}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-bg text-fg-secondary inset-ring inset-ring-line">
        <Icon icon={ICONS[item.kind]} />
      </span>
      <div className={cn('flex min-w-0 flex-1 flex-col', item.status !== 'active' && 'opacity-70')}>
        {openable ? (
          <button type="button" className="truncate rounded-sm text-left text-body-strong text-fg outline-none focus-ring hover:underline" onClick={() => void navigate({ to: '/chat/$sessionId', params: { sessionId } })}>
            {item.title}
          </button>
        ) : (
          <span className="truncate text-body-strong text-fg">{item.title}</span>
        )}
        {item.live?.note && <span className="truncate text-caption text-fg-secondary">{item.live.note}</span>}
        <span className="truncate text-caption text-fg-muted">{[whenLabel(item.when), stateLabel(item)].filter(Boolean).join(' · ')}</span>
        {failed && <span className="line-clamp-2 text-caption text-danger">{item.lastError}</span>}
      </div>
      {item.live && <Live live={item.live} />}
      <Menu>
        <MenuTrigger render={<IconButton icon={MoreHorizontal} label={`Options for ${item.title}`} />} />
        <MenuContent align="end" className="w-44">
          {openable && (
            <MenuItem icon={MessageCircle} onClick={() => void navigate({ to: '/chat/$sessionId', params: { sessionId } })}>
              Open chat
            </MenuItem>
          )}
          {item.kind !== 'reminder' && (
            <MenuItem icon={Zap} disabled={item.lastResult === 'running'} onClick={() => attempt(rpc().call('scheduled.run', { id: item.id }))}>
              Run now
            </MenuItem>
          )}
          <MenuItem icon={Pencil} onClick={() => setEditing(true)}>
            Edit
          </MenuItem>
          {item.status !== 'done' && (
            <MenuItem icon={item.status === 'paused' ? Play : Pause} onClick={() => attempt(rpc().call('scheduled.update', { id: item.id, patch: {}, paused: item.status !== 'paused' }))}>
              {item.status === 'paused' ? 'Resume' : 'Pause'}
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon={Trash2} danger onClick={() => attempt(rpc().call('scheduled.remove', { id: item.id }))}>
            Delete
          </MenuItem>
        </MenuContent>
      </Menu>
      <ScheduledDialog open={editing} onOpenChange={setEditing} item={item} />
    </div>
  );
}

/** What the assistant just scheduled, where it says so: live, and changeable there. */
export function ScheduledCard({ call, result, running }: { call: ToolCallPart; result: ToolResultPart | undefined; running: boolean }) {
  const items = useScheduled();
  if (!result) return running ? <div role="status" aria-label="Scheduling" className="h-13 w-full max-w-120 animate-pulse rounded-xl bg-skeleton/50 motion-reduce:animate-none" /> : null;
  const said = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('');
  const id = /^Scheduled: (\S+) ·/.exec(said)?.[1];
  const item = items?.find((i) => i.id === id);
  if (item) return <ScheduledRow item={item} card />;
  if (!items) return null;
  return <p className="text-caption text-fg-muted">“{String((call.input as { title?: unknown } | null)?.title ?? 'This')}” is no longer scheduled.</p>;
}
