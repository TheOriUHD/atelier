import { create } from 'zustand';
import { isNarrow } from './narrow.ts';

const SIDEBAR_KEY = 'atelier.sidebarCollapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === '1';
  } catch {
    return false;
  }
}

export interface ArtifactPanelState {
  sessionId: string;
  artifactId: string;
  /** null = follow the latest version. */
  version: number | null;
  view: 'preview' | 'code';
  expanded: boolean;
}

interface UiState {
  sidebarCollapsed: boolean;
  /** Narrow screens: the sidebar shows as a drawer over the page. */
  drawerOpen: boolean;
  paletteOpen: boolean;
  /** "Join a co-op session…" from the desktop app's File menu: the paste-a-link dialog. */
  joinCoopOpen: boolean;
  artifact: ArtifactPanelState | null;
  /** An artifact still being written, shown in the panel as it arrives: its call's key in the live transcript. */
  liveArtifact: { sessionId: string; key: string; title: string; type: string | undefined } | null;
  /** The call whose live panel the person closed: it doesn't open again for that call. */
  dismissedLive: string | null;
  showLiveArtifact(live: { sessionId: string; key: string; title: string; type: string | undefined }): void;
  /** The split view cell the person works in (a session id, or the new session's place); the first when not shown. */
  activeCell: string | null;
  /** Collapses or expands the sidebar; on narrow screens, opens or closes the drawer instead. */
  toggleSidebar(): void;
  setDrawerOpen(open: boolean): void;
  setPaletteOpen(open: boolean): void;
  setJoinCoopOpen(open: boolean): void;
  setActiveCell(id: string | null): void;
  openArtifact(sessionId: string, artifactId: string): void;
  updateArtifact(patch: Partial<ArtifactPanelState>): void;
  closeArtifact(): void;
}

export const useUi = create<UiState>((set) => ({
  sidebarCollapsed: readCollapsed(),
  drawerOpen: false,
  paletteOpen: false,
  joinCoopOpen: false,
  artifact: null,
  liveArtifact: null,
  dismissedLive: null,
  activeCell: null,
  setActiveCell: (activeCell) => set({ activeCell }),
  toggleSidebar: () =>
    set((s) => {
      if (isNarrow()) return { drawerOpen: !s.drawerOpen };
      try {
        localStorage.setItem(SIDEBAR_KEY, s.sidebarCollapsed ? '0' : '1');
      } catch {
        // Storage unavailable; the toggle still works for this session.
      }
      return { sidebarCollapsed: !s.sidebarCollapsed };
    }),
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
  // The palette replaces the drawer it may have been opened from.
  setPaletteOpen: (paletteOpen) => set(paletteOpen ? { paletteOpen, drawerOpen: false } : { paletteOpen }),
  setJoinCoopOpen: (joinCoopOpen) => set(joinCoopOpen ? { joinCoopOpen, drawerOpen: false, paletteOpen: false } : { joinCoopOpen }),
  openArtifact: (sessionId, artifactId) => set({ artifact: { sessionId, artifactId, version: null, view: 'preview', expanded: false }, liveArtifact: null }),
  showLiveArtifact: (liveArtifact) => set({ liveArtifact, artifact: null }),
  updateArtifact: (patch) => set((s) => (s.artifact ? { artifact: { ...s.artifact, ...patch } } : {})),
  closeArtifact: () => set((s) => ({ artifact: null, liveArtifact: null, dismissedLive: s.liveArtifact?.key ?? s.dismissedLive })),
}));
