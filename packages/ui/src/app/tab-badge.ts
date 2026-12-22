/**
 * What the Chat and Code tabs say about each other's lists: the most urgent dot a session there shows, on the tab the
 * person isn't in.
 */
import type { SessionSummary } from '@atelier/protocol';
import { glyphOf, type Glyph } from './session-rows.tsx';

/** A finished turn nobody opened stays marked in its list for good; on the tab it is news for a day. */
const NEWS_MS = 24 * 3_600_000;
const URGENCY: readonly Glyph[] = ['waiting', 'finished', 'running'];

export function tabBadge(sessions: readonly SessionSummary[], now = Date.now()): Glyph | null {
  const shown = new Set(sessions.map((s) => (s.status === 'idle' && s.finishedUnseen && now - s.updatedAt > NEWS_MS ? null : glyphOf(s))));
  return URGENCY.find((g) => shown.has(g)) ?? null;
}
