import { create } from 'zustand';
import type { Part } from '@atelier/protocol';

/**
 * Messages on their way to the server: shown at once as "Sending…" under the conversation, so the box emptying never
 * looks like the message was lost while a slow server (a busy disk, a long first step) takes its time to answer.
 * Each goes once the server has it (it then shows as a message, or as waiting for the next step) or the send failed.
 */
export interface PendingSend {
  id: string;
  parts: Part[];
}

interface PendingSends {
  bySession: Record<string, PendingSend[]>;
  add(sessionId: string, send: PendingSend): void;
  remove(sessionId: string, id: string): void;
}

export const usePendingSends = create<PendingSends>((set) => ({
  bySession: {},
  add: (sessionId, send) => set((s) => ({ bySession: { ...s.bySession, [sessionId]: [...(s.bySession[sessionId] ?? []), send] } })),
  remove: (sessionId, id) =>
    set((s) => {
      const left = (s.bySession[sessionId] ?? []).filter((p) => p.id !== id);
      const bySession = { ...s.bySession };
      if (left.length) bySession[sessionId] = left;
      else delete bySession[sessionId];
      return { bySession };
    }),
}));

const NONE: PendingSend[] = [];
/** The session's messages still on their way. */
export function usePending(sessionId: string): PendingSend[] {
  return usePendingSends((s) => s.bySession[sessionId] ?? NONE);
}
