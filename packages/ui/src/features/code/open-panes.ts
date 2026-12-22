/**
 * What the assistant can see of a session's panes, and how a link in a reply reaches one ("[Dev server](#pane/terminal/k3f9)").
 * The Terminal and Browser panes say here which tabs they have and how to read them while they are drawn; the session's
 * page answers the backend's `panes.ask` from it (protocol/src/panes.ts).
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { OpenPane, PaneAnswer, PaneAsk } from '@atelier/protocol';
import { getTransport } from '../../lib/platform.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { PANE_TITLES } from './pane-buttons.tsx';
import { PANES, type PaneId } from './pane-layout.ts';

/** A pane with tabs, as it is right now. */
export interface PaneTabs {
  /** Its tabs; `key` is what names one (`terminal/<key>`). */
  tabs(): { key: string; title: string; url?: string; front: boolean }[];
  read(key: string, lines: number): Promise<string>;
  /** Brings a tab to the front of its pane. */
  show(key: string): void;
  /** A new tab (the Terminal pane); its key. */
  add?(title?: string): string;
  /** Gives a tab a name (a terminal the assistant opened the pane for). */
  rename?(key: string, title: string): void;
  screenshot?(key: string): Promise<{ dataBase64: string; width: number; height: number }>;
}

/** A tab's name for the assistant and links: random, so an old link never opens a tab that came later. */
export const tabKey = (): string => Math.random().toString(36).slice(2, 6).padEnd(4, '0');

/** One session's panes with tabs, while they are drawn. */
export class OpenPaneTabs {
  private readonly panes = new Map<PaneId, PaneTabs>();
  private listeners = new Set<() => void>();

  get(pane: PaneId): PaneTabs | undefined {
    return this.panes.get(pane);
  }

  set(pane: PaneId, tabs: PaneTabs): () => void {
    this.panes.set(pane, tabs);
    for (const listener of [...this.listeners]) listener();
    return () => {
      if (this.panes.get(pane) === tabs) this.panes.delete(pane);
    };
  }

  /** The pane's tabs once it is drawn (it was just opened), or undefined when that takes too long. */
  async drawn(pane: PaneId, ms = 3000): Promise<PaneTabs | undefined> {
    const now = this.panes.get(pane);
    if (now) return now;
    return new Promise((resolve) => {
      const done = () => {
        const tabs = this.panes.get(pane);
        if (!tabs && Date.now() < until) return;
        clearTimeout(timer);
        this.listeners.delete(done);
        resolve(tabs);
      };
      const until = Date.now() + ms;
      const timer = setTimeout(done, ms + 1);
      this.listeners.add(done);
    });
  }
}

/** Registers a pane's tabs while it is drawn; `tabs` is read when asked, so it may close over the latest state. */
export function usePaneTabs(open: OpenPaneTabs | undefined, pane: PaneId, tabs: PaneTabs): void {
  const latest = useRef(tabs);
  useLayoutEffect(() => {
    latest.current = tabs;
  });
  const [adds, shoots] = [!!tabs.add, !!tabs.screenshot];
  useEffect(
    () =>
      open?.set(pane, {
        tabs: () => latest.current.tabs(),
        read: (key, lines) => latest.current.read(key, lines),
        show: (key) => latest.current.show(key),
        ...(adds ? { add: (title?: string) => latest.current.add!(title), rename: (key: string, title: string) => latest.current.rename?.(key, title) } : {}),
        ...(shoots ? { screenshot: (key: string) => latest.current.screenshot!(key) } : {}),
      }),
    [open, pane, adds, shoots],
  );
}

/** `terminal/k3f9` in its two halves; null for something that names no pane. */
export function paneRef(name: string): { pane: PaneId; key: string | null } | null {
  const [pane, key, ...rest] = name.split('/');
  if (rest.length || !(PANES as readonly string[]).includes(pane ?? '')) return null;
  return { pane: pane as PaneId, key: key || null };
}

export interface PaneDesk {
  /** The panes open now. */
  open(): readonly PaneId[];
  available: readonly PaneId[];
  openPane(pane: PaneId): void;
  tabs: OpenPaneTabs;
}

const named = (pane: PaneId, tab: { key: string; title: string; url?: string; front: boolean }): OpenPane => ({
  pane: `${pane}/${tab.key}`,
  title: tab.title.slice(0, 300),
  ...(tab.url ? { url: tab.url.slice(0, 4096) } : {}),
  front: tab.front,
});

/** Answers one ask from the panes as they are. */
export async function answerPanes(desk: PaneDesk, ask: PaneAsk): Promise<PaneAnswer> {
  const no = (error: string): PaneAnswer => ({ ok: false, error });
  if (ask.op === 'list')
    return {
      ok: true,
      panes: desk.open().flatMap((pane): OpenPane[] => {
        const tabs = desk.tabs.get(pane)?.tabs();
        return tabs?.length ? tabs.map((t) => named(pane, t)) : [{ pane, title: PANE_TITLES[pane], front: true }];
      }),
    };
  if (ask.op === 'terminal') {
    if (!desk.available.includes('terminal')) return no('This window has no Terminal pane.');
    const before = desk.tabs.get('terminal');
    desk.openPane('terminal');
    const pane = before ?? (await desk.tabs.drawn('terminal'));
    if (!pane) return no('The Terminal pane didn’t open.');
    // A pane that just opened starts with a terminal of its own, which is the new one.
    const key = before ? pane.add?.(ask.title) : pane.tabs()[0]?.key;
    if (!before && key && ask.title) pane.rename?.(key, ask.title);
    const tab = { key: key ?? '', title: ask.title || 'Terminal', front: true };
    return key ? { ok: true, panes: [named('terminal', tab)] } : no('This folder’s computer is offline, so no terminal opened.');
  }
  const ref = paneRef(ask.pane);
  if (!ref) return no(`There is no pane called "${ask.pane}". Call list for the names.`);
  const pane = desk.tabs.get(ref.pane);
  if (!pane) {
    if (!desk.open().includes(ref.pane)) return no(`The ${PANE_TITLES[ref.pane]} pane isn’t open. Call list for what is.`);
    return no(`The ${PANE_TITLES[ref.pane]} pane has nothing to read this way: use your own tools for what it shows (git for changes, Read for files).`);
  }
  const tabs = pane.tabs();
  const tab = ref.key ? tabs.find((t) => t.key === ref.key) : (tabs.find((t) => t.front) ?? tabs[0]);
  if (!tab) return no(`${ask.pane} is closed. Call list for what is open.`);
  try {
    if (ask.op === 'read') return { ok: true, panes: [named(ref.pane, tab)], text: (await pane.read(tab.key, ask.lines ?? 200)).slice(-60_000) };
    if (!pane.screenshot) return no('Only a page in the Browser pane can be pictured, in an up-to-date desktop app. Read this one instead.');
    return { ok: true, panes: [named(ref.pane, tab)], image: await pane.screenshot(tab.key) };
  } catch (e) {
    return no(describeError(e).message.slice(0, 500));
  }
}

/** Tells the backend this window shows the session's panes and answers what it asks about them. */
export function usePaneAnswers(sessionId: string, on: boolean, desk: PaneDesk): void {
  const latest = useRef(desk);
  useLayoutEffect(() => {
    latest.current = desk;
  });
  useEffect(() => {
    if (!on) return;
    // A server older than this window doesn't know the call: its agent has no Panes tool either.
    const tell = (ready: boolean) => void rpc().call('panes.ready', { sessionId, ready }).catch(() => {});
    const off = rpc().on('panes.ask', (e) => {
      if (e.sessionId !== sessionId) return;
      void answerPanes(latest.current, e.ask)
        .then((answer) => rpc().call('panes.answer', { askId: e.askId, answer }))
        .catch(() => {});
    });
    tell(true);
    const offReconnect = getTransport().onReconnect(() => tell(true));
    return () => {
      off();
      offReconnect();
      tell(false);
    };
  }, [sessionId, on]);
}
