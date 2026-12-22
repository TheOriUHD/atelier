/** What needs the person, wherever they are in the app: the next chat to go to, and the number on the app's icon. */
import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { needingYou, nextSession, type SessionSummary } from '@atelier/protocol';
import { toast } from '../components/ui/index.ts';
import { desktop } from '../lib/platform.ts';
import { useSessions } from '../lib/queries.ts';
import { SESSION_ROUTE } from './navigation.ts';
import { useCodeSplit } from './split-nav.ts';

function useAllSessions(): SessionSummary[] {
  const { data: chats } = useSessions({ mode: 'chat' });
  const { data: tasks } = useSessions({ mode: 'work' });
  const { data: code } = useSessions({ mode: 'code' });
  return useMemo(() => [...(chats ?? []), ...(tasks ?? []), ...(code ?? [])], [chats, tasks, code]);
}

/** Opens the chat or session that has waited longest for the person (yellow), else for a look (blue). */
export function useNextSession(): () => void {
  const sessions = useAllSessions();
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const { cells } = useCodeSplit();
  return useCallback(() => {
    const next = nextSession(sessions, [...(params.sessionId ? [params.sessionId] : []), ...cells]);
    if (next) void navigate({ to: SESSION_ROUTE[next.mode], params: { sessionId: next.id } });
    else toast('Nothing needs you right now', { id: 'next-session' });
  }, [sessions, navigate, params.sessionId, cells]);
}

interface BadgeNavigator {
  setAppBadge?(count: number): Promise<void>;
  clearAppBadge?(): Promise<void>;
}

/** The number on the Dock or taskbar icon (also of Atelier installed from a browser): how many need the person. */
export function useAppBadge(enabled: boolean): void {
  const count = needingYou(useAllSessions());
  useEffect(() => {
    if (!enabled) return;
    if (desktop) return desktop.setBadge?.(count);
    const installed = navigator as BadgeNavigator;
    void (count ? installed.setAppBadge?.(count) : installed.clearAppBadge?.())?.catch(() => undefined);
  }, [enabled, count]);
}
