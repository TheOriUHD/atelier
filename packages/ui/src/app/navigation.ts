import { useCallback } from 'react';
import { useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import type { Mode } from '@atelier/protocol';
import { useNarrow } from '../lib/narrow.ts';

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** How many steps back Settings was opened, so closing it can leave all of them; unset when it came with the address. */
    settingsDepth?: number;
  }
}

/**
 * Goes to a place in Settings. Opening it, and going deeper on a narrow screen (list, page, a memory), is a step the
 * browser's or phone's Back undoes; choosing another page beside the list is not.
 */
function useSettingsStep(): (search: { settings: string; row?: string | undefined; memory?: string | undefined }, deeper: boolean) => void {
  const navigate = useNavigate();
  const router = useRouter();
  return useCallback(
    (search, deeper) => {
      const { search: now, state } = router.latestLocation;
      const inside = (now as { settings?: string }).settings !== undefined;
      const depth = inside ? state.settingsDepth : 0;
      const replace = inside && !deeper;
      const next = depth === undefined ? undefined : replace ? depth : depth + 1;
      void navigate({ to: '.', search: (prev) => ({ ...prev, row: undefined, memory: undefined, ...search }), state: next === undefined ? {} : { settingsDepth: next }, replace });
    },
    [navigate, router],
  );
}

/** Opens Settings on top of the current page, optionally scrolled to and highlighting one row. Narrow screens start at the list of pages. */
export function useOpenSettings(): (page?: string, row?: string) => void {
  const step = useSettingsStep();
  const narrow = useNarrow();
  return useCallback((page = narrow ? '' : 'general', row) => step({ settings: page, row }, narrow), [step, narrow]);
}

/** Closes Settings and takes its steps with it, so Back afterwards doesn't open it again. */
export function useCloseSettings(): () => void {
  const navigate = useNavigate();
  const router = useRouter();
  return useCallback(() => {
    const depth = router.latestLocation.state.settingsDepth;
    if (depth) return router.history.go(-depth);
    void navigate({ to: '.', search: (prev) => ({ ...prev, settings: undefined, row: undefined, memory: undefined }), replace: true });
  }, [navigate, router]);
}

/** Opens one memory entry's page in Settings › Memory, or the list without `id`. */
export function useOpenMemory(): (id?: string) => void {
  const step = useSettingsStep();
  return useCallback((id) => step({ settings: 'memory', memory: id }, true), [step]);
}

/** Where each mode starts: its home page, where a new session is set up before the first message. */
export const MODE_HOME = { chat: '/', work: '/work', code: '/code' } as const satisfies Record<Mode, string>;

/** A session's own page, by its mode. */
export const SESSION_ROUTE = { chat: '/chat/$sessionId', work: '/work/$sessionId', code: '/code/$sessionId' } as const satisfies Record<Mode, string>;

/**
 * Chat, Cowork (`work`) or Code, from the route. The sidebar shows Code's tab in Code and Chat's everywhere else;
 * Customize, which both tabs offer, stays in Code when opened from there (`?mode=code`).
 */
export function useMode(): Mode {
  return useRouterState({ select: (s) => modeOf(s.location.pathname, s.location.search) });
}

export function modeOf(pathname: string, search: { mode?: unknown } = {}): Mode {
  if (pathname === '/customize' && search.mode === 'code') return 'code';
  return (['work', 'code'] as const).find((m) => pathname === `/${m}` || pathname.startsWith(`/${m}/`)) ?? 'chat';
}

/** A new temporary chat: the new-chat page in its temporary state (Chat only). */
export function useNewTemporaryChat(): () => void {
  const navigate = useNavigate();
  return useCallback(() => void navigate({ to: '/', search: { temporary: true } }), [navigate]);
}

/** A new chat (or Cowork task or Code session) starts on its mode's home page; the session is created when the first message is sent. */
export function useNewChat(): () => void {
  const navigate = useNavigate();
  const mode = useMode();
  return useCallback(() => void navigate({ to: MODE_HOME[mode] }), [navigate, mode]);
}

/** After a session was deleted or left: its mode's home, unless the person has gone on to something else meanwhile. */
export function useLeaveSession(): (session: { id: string; mode: Mode }) => void {
  const navigate = useNavigate();
  const router = useRouter();
  return useCallback(
    ({ id, mode }) => {
      if (router.latestLocation.pathname.endsWith(`/${id}`)) void navigate({ to: MODE_HOME[mode] });
    },
    [navigate, router],
  );
}
