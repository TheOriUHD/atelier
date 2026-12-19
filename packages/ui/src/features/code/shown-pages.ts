/**
 * Pages the assistant opened with Preview (packages/core/src/tools/preview.ts): each successful call opens its page in
 * the Browser pane, or reloads it where a tab already has it. A call made while another session was in front opens its
 * page when this session is next shown. Calls already in the conversation the first time it is shown in this window
 * don't open anything again.
 */
import { useEffect, useRef } from 'react';
import { previewTarget, type Message, type PreviewTarget } from '@atelier/protocol';

/** Every successful Preview in `messages`, by its call id, oldest first. */
export function previewsIn(messages: readonly Message[]): { id: string; target: PreviewTarget }[] {
  const inputs = new Map<string, unknown>();
  const out: { id: string; target: PreviewTarget }[] = [];
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'tool_call' && p.name === 'Preview') inputs.set(p.id, p.input);
      else if (p.type === 'tool_result' && !p.isError && inputs.has(p.callId)) {
        const text = p.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
        const target = previewTarget(inputs.get(p.callId), text);
        if (target) out.push({ id: p.callId, target });
      }
    }
  }
  return out;
}

/** The Preview calls each session's page has taken in, kept while the window lives so a session shown again catches up. */
const seenPages = new Map<string, Set<string>>();

export function useShownPages(
  sessionId: string,
  messages: readonly Message[],
  loaded: boolean,
  onOpen: (target: PreviewTarget) => void,
): void {
  const callback = useRef(onOpen);
  useEffect(() => {
    callback.current = onOpen;
  });
  useEffect(() => {
    if (!loaded) return;
    const all = previewsIn(messages);
    const before = seenPages.get(sessionId);
    seenPages.set(sessionId, new Set(all.map((p) => p.id)));
    if (!before) return;
    for (const p of all) if (!before.has(p.id)) callback.current(p.target);
  }, [sessionId, messages, loaded]);
}

/** For tests: forget what every session's page has seen. */
export function forgetShownPages(): void {
  seenPages.clear();
}
