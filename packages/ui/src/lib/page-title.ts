/** What the browser's tab (and its history), or the window on a computer, is called: the open chat or page, then Atelier. */
import { useEffect } from 'react';
import type { SessionSummary } from '@atelier/protocol';

const APP = 'Atelier';

/** `name` is null while it isn't known, or for a page that doesn't name the tab. */
export function usePageTitle(name: string | null | undefined): void {
  useEffect(() => {
    if (!name) return;
    document.title = `${name} — ${APP}`;
    return () => {
      document.title = APP;
    };
  }, [name]);
}

/** A temporary chat leaves no trace, so none of it in the browser's history either. */
export const sessionPageTitle = (session: Pick<SessionSummary, 'title' | 'temporary' | 'mode'> | null | undefined): string | null =>
  !session ? null : session.temporary ? 'Temporary chat' : session.title || (session.mode === 'code' ? 'New session' : 'New chat');
