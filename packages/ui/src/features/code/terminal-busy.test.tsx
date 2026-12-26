import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSummary } from '@atelier/protocol';
import { TooltipProvider } from '../../components/ui/index.ts';
import { callsTo, resetBackend } from '../settings/test-backend.ts';
import type { PaneFrameState } from './pane-dock.tsx';
import { TerminalCommands, TerminalPane } from './terminal-pane.tsx';

vi.mock('../../lib/platform.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), getTransport: () => ({ onReconnect: () => () => {} }) }));
vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});
// A shell without a screen: jsdom can't lay out xterm.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options = {};
    loadAddon() {}
    open() {}
    write() {}
    focus() {}
    clear() {}
    dispose() {}
    onData = () => ({ dispose() {} });
    onResize = () => ({ dispose() {} });
  },
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as unknown as typeof ResizeObserver;

const frame: PaneFrameState = { pane: 'terminal', style: {}, hidden: false, maximized: false, canMaximize: true, others: 1, sheet: false, dispatch: () => {}, close: () => {} };
const workspace: WorkspaceSummary = { id: 'w1', kind: 'local', name: 'repo', root: '/repo', host: null, deviceId: null, available: true, scratch: false, lastUsedAt: 0 };

type Status = { busy: boolean; secret: boolean } | null;
let status: () => Status | Promise<Status>;

beforeEach(() => {
  let opened = 0;
  status = () => ({ busy: false, secret: false });
  resetBackend({
    'terminals.open': () => ({ terminalId: `t${++opened}` }),
    'terminals.close': () => ({ ok: true }),
    'terminals.write': () => ({ ok: true }),
    'terminals.status': () => status(),
  });
});
afterEach(() => vi.useRealTimers());

const pane = (commands: TerminalCommands) => (
  <QueryClientProvider client={new QueryClient()}>
    <TooltipProvider>
      <TerminalPane frame={frame} workspace={workspace} commands={commands} />
    </TooltipProvider>
  </QueryClientProvider>
);

/** The pane with its first shell open. */
async function setup() {
  const commands = new TerminalCommands();
  const view = render(pane(commands));
  await waitFor(() => expect(callsTo('terminals.open')).toHaveLength(1));
  await act(async () => {});
  return { commands, ...view };
}
const push = (commands: TerminalCommands, command: string) => act(async () => commands.push(command));
/** An answer the test gives when it wants to. */
function later() {
  let answer!: (s: Status) => void;
  const promise = new Promise<Status>((resolve) => (answer = resolve));
  status = () => promise;
  return (s: Status) => act(async () => answer(s));
}

describe('a command for the terminal', () => {
  it('is typed into the shown shell when that is free', async () => {
    const { commands } = await setup();
    await push(commands, 'ls');
    await waitFor(() => expect(callsTo('terminals.write')).toEqual([{ terminalId: 't1', data: 'ls\r' }]));
    expect(callsTo('terminals.open')).toHaveLength(1);
  });

  it.each([
    ['a program runs there', { busy: true, secret: false }],
    ['it asks for a password', { busy: false, secret: true }],
  ])('gets one new terminal when %s', async (_name, answer) => {
    const { commands } = await setup();
    status = () => answer;
    await push(commands, 'npm test');
    await waitFor(() => expect(callsTo('terminals.write')).toEqual([{ terminalId: 't2', data: 'npm test\r' }]));
    expect(callsTo('terminals.open')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Terminal 2' }).getAttribute('aria-current')).toBe('true');
  });

  it.each([
    ['a server that doesn’t know the call', () => Promise.reject(new Error('Unknown method terminals.status'))],
    ['a machine that can’t tell', () => null],
  ])('is typed as before with %s', async (_name, answer) => {
    const { commands } = await setup();
    status = answer;
    await push(commands, 'ls');
    await waitFor(() => expect(callsTo('terminals.write')).toEqual([{ terminalId: 't1', data: 'ls\r' }]));
    expect(callsTo('terminals.open')).toHaveLength(1);
  });

  it('is typed as before when the answer takes over a second', async () => {
    const { commands } = await setup();
    const answer = later();
    vi.useFakeTimers();
    await push(commands, 'ls');
    await act(() => vi.advanceTimersByTimeAsync(900));
    expect(callsTo('terminals.write')).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(callsTo('terminals.write')).toEqual([{ terminalId: 't1', data: 'ls\r' }]);
    await answer({ busy: true, secret: false });
    expect(callsTo('terminals.open')).toHaveLength(1);
  });

  it.each([
    ['free', { busy: false, secret: false }, 't1'],
    ['busy', { busy: true, secret: false }, 't2'],
  ])('pressed again while it asks runs once (%s)', async (_name, state, terminalId) => {
    const { commands } = await setup();
    const answer = later();
    await push(commands, 'git push');
    await push(commands, 'git push');
    expect(callsTo('terminals.status')).toHaveLength(1);
    await answer(state);
    await waitFor(() => expect(callsTo('terminals.write')).toEqual([{ terminalId, data: 'git push\r' }]));
    await act(async () => {});
    expect(callsTo('terminals.write')).toHaveLength(1);
  });

  it('goes to a new terminal when the asked one is closed meanwhile', async () => {
    const { commands } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }));
    await waitFor(() => expect(callsTo('terminals.open')).toHaveLength(2));
    await act(async () => {});
    const answer = later();
    await push(commands, 'ls');
    fireEvent.click(screen.getByRole('button', { name: 'Close Terminal 2' }));
    await answer({ busy: false, secret: false });
    await waitFor(() => expect(callsTo('terminals.write')).toEqual([{ terminalId: 't3', data: 'ls\r' }]));
  });

  it('is dropped when the pane closes while it asks', async () => {
    const { commands, unmount } = await setup();
    const answer = later();
    await push(commands, 'rm -r build');
    unmount();
    await answer({ busy: false, secret: false });
    expect(callsTo('terminals.write')).toEqual([]);
    expect(commands.size).toBe(0);
  });
});
