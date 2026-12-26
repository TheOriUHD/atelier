import { ReportHost } from '../features/reports/report-dialog.tsx';
import { openReporter } from '../features/reports/open-report.ts';
import { useEffect } from 'react';
import { Outlet, useRouterState } from '@tanstack/react-router';
import { useAppearance } from '../lib/appearance.ts';
import type { ShortcutId } from '@atelier/protocol';
import { desktop, type MenuCommand } from '../lib/platform.ts';
import { pressIs, useShortcutBindings } from '../lib/shortcuts.ts';
import { SidebarToggle, trafficLightInset, useSidebarHidden } from './chrome.tsx';
import { useNarrow } from '../lib/narrow.ts';
import { useLiveQueries, usePrefs } from '../lib/queries.ts';
import { useUi } from '../lib/ui-store.ts';
import { SettingsOverlay } from '../features/settings/settings-overlay.tsx';
import { useScheduledSync } from '../features/scheduled/scheduled.ts';
import { useNotices, useTaskNotifications } from '../features/work/notifications.ts';
import { KeepAwakeSync } from '../features/code/keep-awake.tsx';
import { SshPrompts } from '../features/ssh/ssh-prompts.tsx';
import { TrustWorkspaceHost } from '../features/workspaces/trust.tsx';
import { LendScratchHost } from '../features/workspaces/lend-scratch.tsx';
import { WhatsNewHost } from '../features/whats-new/whats-new.tsx';
import { CommandPalette } from './command-palette.tsx';
import { JoinLinkDialog } from '../features/coop/join-link-dialog.tsx';
import { useLockNow } from '../features/auth/screen-lock.ts';
import { useAppBadge, useNextSession } from './attention.ts';
import { useDraftSync } from '../lib/draft-sync.ts';
import { rememberTab, tabOf } from './last-tab.ts';
import { QuickWindow } from '../features/chat/quick-page.tsx';
import { liveWindow, quickFlat, quickWindow, solo } from './solo.ts';
import { cn } from '../components/ui/index.ts';
import { useMode, useNewChat, useNewTemporaryChat, useOpenSettings } from './navigation.ts';
import { Sidebar, SidebarDrawer } from './sidebar.tsx';

/** The quick question's chat: a card floating in its see-through window (quick-box.ts `QUICK_MARGIN`). */
const QUICK_CHAT = 'fixed inset-6 rounded-2xl bg-bg shadow-[0_0_0_1px_var(--at-color-border),0_4px_16px_rgba(0,0,0,0.24)]';

export function AppShell() {
  useLiveQueries();
  const { prefs } = usePrefs();
  useAppearance(prefs);
  useAppShortcuts();
  useTaskNotifications(!liveWindow && !quickWindow);
  useNotices(!liveWindow && !quickWindow);
  useScheduledSync();
  useAppBadge(!solo && !liveWindow);
  useDraftSync();
  const narrow = useNarrow();
  const sidebarHidden = useSidebarHidden();
  // The next start opens in the tab you are in now.
  const mode = useMode();
  useEffect(() => (solo ? undefined : rememberTab(tabOf(mode))), [mode]);
  const joinCoopOpen = useUi((s) => s.joinCoopOpen);
  const setJoinCoopOpen = useUi((s) => s.setJoinCoopOpen);

  const asking = useRouterState({ select: (s) => s.location.pathname === '/quick' });

  // Clip, not hidden: a hidden box can still be scrolled by script, and a page in a pane calling scrollIntoView scrolled
  // the whole app up inside its window.
  return (
    <div className={cn('flex overflow-clip text-fg', quickWindow && !quickFlat ? (asking ? 'h-full' : QUICK_CHAT) : 'h-full bg-bg')}>
      {!solo && (narrow ? <SidebarDrawer /> : !sidebarHidden && <Sidebar />)}
      <main className="relative flex min-w-0 flex-1 flex-col">
        <Outlet />
        {/* After the page: the window's drag area is built in document order, and a button that came before the page's
            title-bar strip was covered by it again (on Windows a hidden sidebar couldn't be brought back by mouse). */}
        {sidebarHidden && !solo && <SidebarToggle className={trafficLightInset ? 'absolute top-3 left-[78px] z-10' : 'absolute top-3 left-3 z-10'} />}
      </main>
      <CommandPalette />
      <JoinLinkDialog open={joinCoopOpen} onOpenChange={setJoinCoopOpen} />
      <SettingsOverlay />
      {desktop && <KeepAwakeSync />}
      {/* Also in the browser: a session there can use an SSH host reached from the person's desktop. */}
      <SshPrompts />
      {/* Also in the browser: a codespace is opened there, and its question must be asked there. */}
      <TrustWorkspaceHost />
      {desktop && <LendScratchHost />}
      {quickWindow ? <QuickWindow /> : <WhatsNewHost />}
      <ReportHost />
    </div>
  );
}

/** The app's shortcuts and the menu command each one sends. The screen lock is the desktop's ("Run on this computer"). */
const APP_SHORTCUTS: [ShortcutId, MenuCommand][] = [
  ['new-chat', 'new-chat'],
  ['new-temporary-chat', 'new-temporary-chat'],
  ['search', 'command-palette'],
  ['next-session', 'next-session'],
  ['find', 'find'],
  ['settings', 'settings'],
  ['toggle-sidebar', 'toggle-sidebar'],
  ['report-issue', 'report-issue'],
];

/**
 * App shortcuts, as the person set them (Settings › Shortcuts). On desktop the native menu owns the
 * accelerators and forwards them here; the page tells it the bindings.
 */
function useAppShortcuts(): void {
  const newChat = useNewChat();
  const newTemporaryChat = useNewTemporaryChat();
  const openSettings = useOpenSettings();
  const toggleSidebar = useUi((s) => s.toggleSidebar);
  const setPaletteOpen = useUi((s) => s.setPaletteOpen);
  const setJoinCoopOpen = useUi((s) => s.setJoinCoopOpen);
  const lockNow = useLockNow(openSettings);
  const nextSession = useNextSession();
  const bindings = useShortcutBindings();

  useEffect(() => desktop?.setShortcuts?.(bindings), [bindings]);

  useEffect(() => {
    const run = (command: MenuCommand) => {
      if (command === 'new-chat') newChat();
      else if (command === 'new-temporary-chat') newTemporaryChat();
      else if (command === 'settings') openSettings();
      else if (command === 'toggle-sidebar') toggleSidebar();
      else if (command === 'lock') lockNow();
      else if (command === 'next-session') nextSession();
      else if (command === 'find') useUi.getState().setFinding(true);
      else if (command === 'join-coop') setJoinCoopOpen(true);
      else if (command === 'report-issue') void openReporter('issue', { capture: true });
      else if (command === 'request-feature') void openReporter('feature');
      else setPaletteOpen(true);
    };
    if (desktop) return desktop.onMenu(run);
    const onKey = (e: KeyboardEvent) => {
      const command = APP_SHORTCUTS.find(([id]) => pressIs(bindings[id], e))?.[1];
      if (!command) return;
      // No conversation on the page: a browser's own search is the one that helps.
      if (command === 'find' && !document.querySelector('[data-transcript-turns]')) return;
      e.preventDefault();
      // Held a little long, the keys come again and again: once is what was meant.
      if (!e.repeat) run(command);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newChat, newTemporaryChat, openSettings, toggleSidebar, setPaletteOpen, setJoinCoopOpen, lockNow, nextSession, bindings]);
}
