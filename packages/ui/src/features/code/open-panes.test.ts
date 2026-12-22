import { describe, expect, it, vi } from 'vitest';
import { answerPanes, OpenPaneTabs, paneRef, type PaneDesk, type PaneTabs } from './open-panes.ts';

function desk(over: Partial<PaneDesk> = {}) {
  const tabs = new OpenPaneTabs();
  const open = new Set<string>();
  const list = [{ key: 'aaaa', title: 'Terminal 1', front: false }, { key: 'bbbb', title: 'Terminal 2', front: true }];
  const terminal: PaneTabs = { tabs: () => list, read: async (key, lines) => `${key} last ${lines}`, show: vi.fn(), add: () => 'cccc', rename: vi.fn() };
  const d: PaneDesk = { open: () => [...open] as never, available: ['terminal', 'diff', 'browser'], openPane: (p) => void open.add(p), tabs, ...over };
  return { d, open, tabs, terminal };
}

describe('answering what the panes show', () => {
  it('names only panes there are', () => {
    expect(paneRef('terminal/k3f9')).toEqual({ pane: 'terminal', key: 'k3f9' });
    expect(paneRef('diff')).toEqual({ pane: 'diff', key: null });
    expect(paneRef('settings')).toBeNull();
    expect(paneRef('terminal/a/b')).toBeNull();
  });

  it('lists tabs of the panes that have them, and the others by name', async () => {
    const { d, open, tabs, terminal } = desk();
    open.add('terminal').add('diff');
    tabs.set('terminal', terminal);
    const answer = await answerPanes(d, { op: 'list' });
    expect(answer).toMatchObject({ ok: true, panes: [{ pane: 'terminal/aaaa', front: false }, { pane: 'terminal/bbbb', front: true }, { pane: 'diff', title: 'Diff' }] });
  });

  it('reads the one in front, or the one named, and says when it is closed', async () => {
    const { d, open, tabs, terminal } = desk();
    open.add('terminal');
    tabs.set('terminal', terminal);
    expect(await answerPanes(d, { op: 'read', pane: 'terminal', lines: 50 })).toMatchObject({ ok: true, text: 'bbbb last 50' });
    expect(await answerPanes(d, { op: 'read', pane: 'terminal/aaaa' })).toMatchObject({ ok: true, text: 'aaaa last 200' });
    expect(await answerPanes(d, { op: 'read', pane: 'terminal/zzzz' })).toMatchObject({ ok: false });
    expect(await answerPanes(d, { op: 'read', pane: 'browser' })).toMatchObject({ ok: false, error: expect.stringContaining('isn’t open') });
  });

  it('opens a terminal beside the others, or takes the first of a pane it opens', async () => {
    const one = desk();
    one.tabs.set('terminal', one.terminal);
    expect(await answerPanes(one.d, { op: 'terminal', title: 'Deck' })).toMatchObject({ ok: true, panes: [{ pane: 'terminal/cccc', title: 'Deck' }] });
    const two = desk();
    const opening = answerPanes(two.d, { op: 'terminal', title: 'Deck' });
    two.tabs.set('terminal', two.terminal);
    expect(await opening).toMatchObject({ ok: true, panes: [{ pane: 'terminal/aaaa', title: 'Deck' }] });
    expect(two.terminal.rename).toHaveBeenCalledWith('aaaa', 'Deck');
  });
});
