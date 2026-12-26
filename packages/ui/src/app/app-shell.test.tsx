import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isMac } from '../lib/platform.ts';
import { requestTrust } from '../features/workspaces/trust.tsx';
import { AppShell } from './app-shell.tsx';

// The shell's own pieces are not under test here, only what it mounts for every window.
vi.mock('@tanstack/react-router', () => ({ Outlet: () => null, useRouterState: () => false }));
vi.mock('../lib/appearance.ts', () => ({ useAppearance: () => {} }));
vi.mock('../lib/narrow.ts', () => ({ useNarrow: () => false }));
const state = vi.hoisted(() => ({
  prefs: undefined as unknown,
  ui: { toggleSidebar: () => {}, setPaletteOpen: (_open: boolean) => {}, joinCoopOpen: false, setJoinCoopOpen: (_open: boolean) => {} },
  desktop: null as null | { onMenu(handler: (command: string) => void): () => void; setShortcuts(): void },
}));
vi.mock('../lib/platform.ts', async (importOriginal) => {
  const actual = await importOriginal<object>();
  return Object.defineProperty({ ...actual }, 'desktop', { get: () => state.desktop, enumerable: true });
});
vi.mock('../features/workspaces/lend-scratch.tsx', () => ({ LendScratchHost: () => null }));
vi.mock('../features/coop/join-link-dialog.tsx', () => ({ JoinLinkDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="Join a co-op session" /> : null) }));
vi.mock('../lib/queries.ts', () => ({ useLiveQueries: () => {}, usePrefs: () => ({ prefs: state.prefs }) }));
vi.mock('../lib/ui-store.ts', () => ({ useUi: (select: (s: typeof state.ui) => unknown) => select(state.ui) }));
vi.mock('../features/settings/settings-overlay.tsx', () => ({ SettingsOverlay: () => null }));
vi.mock('../features/work/notifications.ts', () => ({ useNotices: () => {}, useTaskNotifications: () => {} }));
vi.mock('../features/scheduled/scheduled.ts', () => ({ useScheduledSync: () => {} }));
vi.mock('../features/code/keep-awake.tsx', () => ({ KeepAwakeSync: () => null }));
vi.mock('../features/ssh/ssh-prompts.tsx', () => ({ SshPrompts: () => null }));
vi.mock('../features/auth/screen-lock.ts', () => ({ useLockNow: () => () => {}, isLocal: () => false }));
vi.mock('./chrome.tsx', () => ({ SidebarToggle: () => null, trafficLightInset: false, useSidebarHidden: () => true }));
vi.mock('./attention.ts', () => ({ useAppBadge: () => {}, useNextSession: () => () => {} }));
vi.mock('../lib/draft-sync.ts', () => ({ useDraftSync: () => {} }));
vi.mock('./command-palette.tsx', () => ({ CommandPalette: () => null }));
vi.mock('../features/whats-new/whats-new.tsx', () => ({ WhatsNewHost: () => null, WhatsNewDialog: () => null, useWhatsNewNotes: () => [] }));
vi.mock('./sidebar.tsx', () => ({ Sidebar: () => null, SidebarDrawer: () => null }));
vi.mock('./navigation.ts', () => ({ useMode: () => 'chat', useNewChat: () => () => {}, useNewTemporaryChat: () => () => {}, useOpenSettings: () => () => {} }));

beforeEach(() => {
  state.prefs = undefined;
  state.desktop = null;
  state.ui.joinCoopOpen = false;
  vi.restoreAllMocks();
});

describe('the app shell', () => {
  it('asks "Trust this workspace?" in the browser too, where a codespace is opened', async () => {
    // No desktop bridge: this is a page in a browser.
    render(<AppShell />);
    let answer!: Promise<boolean>;
    act(() => {
      answer = requestTrust('acme/api', 'a GitHub codespace');
    });
    const dialog = await screen.findByRole('dialog', { name: 'Trust this workspace?' });
    expect(dialog.textContent).toContain('acme/api');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // Without a window to ask in, the question would have been answered yes by itself.
    expect(await answer).toBe(false);
  });

  it('runs the app shortcuts as the person set them', () => {
    const palette = vi.spyOn(state.ui, 'setPaletteOpen');
    const sidebar = vi.spyOn(state.ui, 'toggleSidebar');
    state.prefs = { shortcuts: { search: 'Mod+J', 'toggle-sidebar': null } };
    render(<AppShell />);
    const press = (key: string) => fireEvent.keyDown(window, { key, code: `Key${key.toUpperCase()}`, ...(isMac ? { metaKey: true } : { ctrlKey: true }) });

    press('k');
    press('b');
    expect(palette).not.toHaveBeenCalled();
    expect(sidebar).not.toHaveBeenCalled();
    press('j');
    expect(palette).toHaveBeenCalledWith(true);
  });

  it('runs a shortcut once however long its keys are held', () => {
    const sidebar = vi.spyOn(state.ui, 'toggleSidebar');
    render(<AppShell />);
    const down = (repeat: boolean) => fireEvent.keyDown(window, { key: 'b', code: 'KeyB', repeat, ...(isMac ? { metaKey: true } : { ctrlKey: true }) });
    down(false);
    // Repeats are still taken from the browser, which has its own idea of these keys.
    expect(down(true)).toBe(false);
    down(true);
    expect(sidebar).toHaveBeenCalledTimes(1);
  });

  it('opens “Join a co-op session” from the desktop app’s File menu', () => {
    let menu: (command: string) => void = () => {};
    state.desktop = { onMenu: (handler) => ((menu = handler), () => {}), setShortcuts: () => {} };
    const open = vi.spyOn(state.ui, 'setJoinCoopOpen');
    const { rerender } = render(<AppShell />);
    act(() => menu('join-coop'));
    expect(open).toHaveBeenCalledWith(true);
    state.ui.joinCoopOpen = true;
    rerender(<AppShell />);
    expect(screen.getByRole('dialog', { name: 'Join a co-op session' })).toBeTruthy();
  });
});
