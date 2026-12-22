/**
 * What the Chat and Code tabs say about each other's lists: the most urgent dot a session there shows, on the tab the
 * person isn't in.
 */
import type { SessionSummary } from '@atelier/protocol';
import { glyphOf, type Glyph } from './session-rows.tsx';

const URGENCY: readonly Glyph[] = ['waiting', 'finished', 'running'];

export function tabBadge(sessions: readonly SessionSummary[]): Glyph | null {
  const shown = new Set(sessions.map((s) => glyphOf(s)));
  return URGENCY.find((g) => shown.has(g)) ?? null;
}
