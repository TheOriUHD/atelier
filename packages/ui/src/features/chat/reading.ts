/**
 * Where the person stopped reading, on any of their devices: a conversation with something new opens there, under a "New"
 * line, instead of at its end; a reply still at work, too, between the steps already seen and the ones since. The same for
 * one that stayed open while its window was out of sight. Read means: the end of it was on screen, or it was left again
 * after being looked at for a moment, for what was seen once isn't new the next time.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { nudgeNote } from '@atelier/client/turns.ts';
import type { Message } from '@atelier/protocol';
import type { LiveSessionState } from '../../lib/live-session.ts';
import { rpc } from '../../lib/rpc.ts';

const MARK_MS = 600;
/** In front of the person for this long: looked at. */
const LOOKED_MS = 1_500;
/** Room above the line, so the end of what was read shows. */
const ABOVE_PX = 72;

/** The first message after the last one read, when there is a reply among those that follow; null when all was read. */
export function firstUnread(messages: readonly Pick<Message, 'id' | 'role' | 'parts'>[], readTo: string | null): string | null {
  const at = readTo ? messages.findIndex((m) => m.id === readTo) : -1;
  if (at < 0) return null;
  // Atelier's own reminders to the model aren't shown: the line stands at something that is.
  const rest = messages.slice(at + 1).filter((m) => !nudgeNote(m));
  return rest.some((m) => m.role === 'assistant') ? rest[0]!.id : null;
}

interface Follow {
  ref: RefObject<HTMLDivElement | null>;
  atBottom: boolean;
  /** Puts `el` near the top of the window and stops following the end. */
  showAt(el: HTMLElement, above: number): void;
  /** Puts the page at `top` and stops following the end, unless that is the end. */
  stayAt(top: number): void;
}

/** `loading` until it is known where to open; `newFrom` is the message the "New" line stands above. */
export function useReading(sessionId: string, live: LiveSessionState, follow: Follow, enabled = true): { loading: boolean; newFrom: string | null } {
  // `enabled` can turn off once the conversation is loaded (a temporary chat): then there is nothing to wait for.
  const [readTo, setReadTo] = useState<string | null | undefined>(undefined);
  const [newFrom, setNewFrom] = useState<string | null>(null);
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let here = true;
    // A server from before this knows nothing: the end, as ever.
    rpc().call('reading.get', { conversation: sessionId }).then((r) => here && setReadTo(r.messageId), () => here && setReadTo(null));
    return () => {
      here = false;
    };
  }, [sessionId, enabled]);

  const ready = live.status === 'ready' && (!enabled || readTo !== undefined);
  const { messages } = live;
  if (ready && !placed) {
    setPlaced(true);
    const from = enabled ? firstUnread(messages, readTo ?? null) : null;
    if (from) setNewFrom(from);
  }
  const { showAt, ref } = follow;
  const shown = useRef(false);
  useLayoutEffect(() => {
    if (!newFrom || shown.current) return;
    const line = ref.current?.querySelector<HTMLElement>('[data-new-line]');
    if (!line) return;
    shown.current = true;
    // Where all of it fits, this is the end, and it goes on being followed.
    showAt(line, ABOVE_PX);
  });

  // The person answered: what came before is no longer new. A note Atelier adds for the model while it works isn't an answer.
  const lastOwn = messages.findLast((m) => m.role === 'user' && !m.parts.every((p) => p.type === 'context'))?.id;
  const ownThen = useRef(lastOwn);
  useEffect(() => {
    if (!ready) return;
    if (ownThen.current && lastOwn !== ownThen.current) setNewFrom(null);
    ownThen.current = lastOwn;
  }, [ready, lastOwn]);

  // Still being written, the last message isn't read yet.
  const end = messages.findLast((m) => m.id !== live.streamingMessageId)?.id;
  // Coming back to a window that was hidden or covered: what came meanwhile is new, if the end was on screen before.
  const { stayAt } = follow;
  const current = { messages, end, writing: live.streamingMessageId, atBottom: follow.atBottom, stayAt };
  const now = useRef(current);
  useLayoutEffect(() => {
    now.current = current;
  });
  useEffect(() => {
    if (!enabled || !ready) return;
    let left: { to: string | null; writing: string | null; top: number } | null = null;
    const changed = () => {
      if (document.visibilityState !== 'visible') {
        const { atBottom, end, writing } = now.current;
        left = atBottom ? { to: end ?? null, writing, top: ref.current?.scrollTop ?? 0 } : null;
        return;
      }
      if (!left) return;
      const { to, writing, top } = left;
      left = null;
      // The message being written was on screen as far as it went: what is new begins after it.
      const from = firstUnread(now.current.messages, writing ?? to);
      const el = ref.current;
      if (!from) {
        // Only that message went on. By more than a window: it opens where the reading stopped, not at its end.
        if (writing && el && el.scrollHeight - el.clientHeight - top > el.clientHeight) now.current.stayAt(top);
        return;
      }
      shown.current = false;
      setNewFrom(from);
    };
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, [enabled, ready, sessionId, ref]);

  const saved = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || !ready || !follow.atBottom || !end) return;
    let timer: ReturnType<typeof setTimeout>;
    const mark = () => {
      clearTimeout(timer);
      if (document.visibilityState !== 'visible' || saved.current === end) return;
      timer = setTimeout(() => {
        saved.current = end;
        void rpc().call('reading.set', { conversation: sessionId, messageId: end }).catch(() => undefined);
      }, MARK_MS);
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', mark);
    };
  }, [enabled, ready, follow.atBottom, end, sessionId]);

  // Left again without going to its end.
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || !ready) return;
    const since = Date.now();
    const leave = () => {
      const last = seen.current;
      if (!last || saved.current === last || Date.now() - since < LOOKED_MS || document.visibilityState !== 'visible') return;
      saved.current = last;
      void rpc().call('reading.set', { conversation: sessionId, messageId: last }).catch(() => undefined);
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [enabled, ready, sessionId]);
  // After the one above: while a conversation is left, this is still its own last message.
  useEffect(() => {
    seen.current = end ?? null;
  }, [end]);

  return { loading: live.status === 'loading' || (live.status === 'ready' && !ready), newFrom };
}
