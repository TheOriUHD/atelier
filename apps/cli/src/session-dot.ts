import { SESSION_DOT_LABELS, sessionDot, type SessionDot, type SessionSummary } from '@atelier/protocol';
import type { Paint } from './style.ts';

const COLORS: Record<SessionDot, 'warn' | 'bad' | 'muted' | 'info'> = { waiting: 'warn', failed: 'bad', running: 'muted', finished: 'info' };

/** A session's dot and its words, in the colours the other apps use; empty for one with nothing to say. */
export function dotWords(session: Parameters<typeof sessionDot>[0] & Pick<SessionSummary, 'id'>, paint: Paint, before = '', seen = false): string {
  const dot = sessionDot(session, seen);
  return dot ? `${before}${paint.fg(COLORS[dot], `● ${SESSION_DOT_LABELS[dot].toLowerCase()}`)}` : '';
}
