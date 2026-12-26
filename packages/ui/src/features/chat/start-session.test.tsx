import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appError, CONNECTION_LOST, defaultUserPrefs, UPDATING_ERROR_CODE, type UserPrefs, type WorkspaceSummary } from '@atelier/protocol';
import { toast } from '../../components/ui/index.ts';
import { keys, usePrefs, useSetPref } from '../../lib/queries.ts';
import { backend, callsTo, resetBackend } from '../settings/test-backend.ts';
import { TrustWorkspaceHost } from '../workspaces/trust.tsx';
import { useStartSession } from './start-session.ts';

const navigate = vi.fn();
vi.mock('../../components/ui/index.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../components/ui/index.ts')>();
  return { ...original, toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }) };
});
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

const attachments = { parts: () => [], clear: vi.fn(), restore: vi.fn() } as unknown as Parameters<typeof useStartSession>[0];

const folder = (id: string, extra: Partial<WorkspaceSummary> = {}): WorkspaceSummary => ({
  id,
  kind: 'codespace',
  name: 'site',
  root: '/workspaces/site',
  host: 'site-abc',
  deviceId: null,
  available: true,
  scratch: false,
  lastUsedAt: 1,
  ...extra,
});

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  navigate.mockReset();
  resetBackend({
    'sessions.create': () => ({ id: 's1' }),
    'chat.send': () => ({ ok: true }),
    'sessions.delete': () => ({ ok: true }),
    'workspaces.list': () => [folder('w1', { trusted: true })],
    'workspaces.trust': ({ id }: { id: string }) => folder(id, { trusted: true }),
  });
});

describe('useStartSession', () => {
  it('creates the session, sends the message and opens it in its mode', async () => {
    const { result } = renderHook(() => useStartSession(attachments), { wrapper });
    await act(() => result.current.start({ mode: 'work', workspaceId: 'w1' }, 'Write the report'));
    expect(callsTo('chat.send')).toEqual([{ sessionId: 's1', parts: [{ type: 'text', text: 'Write the report' }], clientMutationId: expect.any(String) }]);
    expect(navigate).toHaveBeenCalledWith({ to: '/work/$sessionId', params: { sessionId: 's1' } });
    expect(callsTo('sessions.delete')).toEqual([]);
  });

  it('asks Trust this workspace? before a session starts in a folder the backend does not trust, and starts none without a yes', async () => {
    backend.handlers['workspaces.list'] = () => [folder('w1', { trusted: false })];
    render(<TrustWorkspaceHost />);
    const { result } = renderHook(() => useStartSession(attachments), { wrapper });
    let started!: Promise<unknown>;
    act(() => {
      started = result.current.start({ mode: 'code', workspaceId: 'w1' }, 'Run the tests');
    });
    const dialog = await screen.findByRole('dialog', { name: 'Trust this workspace?' });
    expect(dialog.textContent).toContain('/workspaces/site');
    expect(dialog.textContent).toContain('on GitHub codespace site-abc');
    expect(callsTo('sessions.create')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(() => started);
    expect(callsTo('workspaces.trust')).toEqual([]);
    expect(callsTo('sessions.create')).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
    expect(result.current.sending).toBe(false);

    // Agreeing tells the backend first, then the session starts.
    act(() => {
      started = result.current.start({ mode: 'code', workspaceId: 'w1' }, 'Run the tests');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Trust workspace' }));
    await act(() => started);
    expect(callsTo('workspaces.trust')).toEqual([{ id: 'w1' }]);
    expect(backend.calls.findIndex((c) => c.method === 'workspaces.trust')).toBeLessThan(backend.calls.findIndex((c) => c.method === 'sessions.create'));
    expect(callsTo('chat.send')).toHaveLength(1);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/code/$sessionId', params: { sessionId: 's1' } }));
  });

  it('does not ask about a folder that is trusted', async () => {
    render(<TrustWorkspaceHost />);
    const { result } = renderHook(() => useStartSession(attachments), { wrapper });
    await act(() => result.current.start({ mode: 'code', workspaceId: 'w1' }, 'Run the tests'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(callsTo('workspaces.trust')).toEqual([]);
    expect(callsTo('sessions.create')).toHaveLength(1);
  });

  it('deletes the new session again when the message can’t be sent', async () => {
    backend.handlers['chat.send'] = () => {
      throw appError('no_model', 'Add a model provider to start chatting.');
    };
    const { result } = renderHook(() => useStartSession(attachments), { wrapper });
    await act(() => result.current.start({ mode: 'chat' }, 'hello'));
    expect(callsTo('sessions.delete')).toEqual([{ id: 's1' }]);
    expect(navigate).not.toHaveBeenCalled();
    expect(result.current.sending).toBe(false);
  });

  it('says an update calmly, deletes the empty session and tells the box to keep the text', async () => {
    backend.handlers['chat.send'] = () => {
      throw appError(UPDATING_ERROR_CODE, 'Atelier is installing an update right now. Try again in a few seconds.');
    };
    vi.mocked(toast.info).mockClear();
    vi.mocked(toast.error).mockClear();
    const { result } = renderHook(() => useStartSession(attachments), { wrapper });
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.start({ mode: 'chat' }, 'hello');
    });
    expect(outcome).toBe(false);
    expect(toast.info).toHaveBeenCalledWith('Atelier is installing an update right now. Try again in a few seconds.');
    expect(toast.error).not.toHaveBeenCalled();
    expect(callsTo('sessions.delete')).toEqual([{ id: 's1' }]);
    expect(navigate).not.toHaveBeenCalled();
    expect(result.current.sending).toBe(false);
  });

  it('leaves someone who went to another page there, and ends a temporary chat they left', async () => {
    for (const temporary of [false, true]) {
      let answer!: () => void;
      backend.handlers['chat.send'] = () => new Promise((resolve) => (answer = () => resolve({ userMessageId: 'm' })));
      backend.handlers['sessions.leave'] = () => ({ deleted: true });
      const { result, unmount } = renderHook(() => useStartSession(attachments), { wrapper });
      let started!: Promise<boolean>;
      act(() => void (started = result.current.start({ mode: 'chat', ...(temporary ? { temporary } : {}) }, 'hello')));
      await waitFor(() => expect(answer).toBeTypeOf('function'));
      unmount();
      answer();
      expect(await started).toBe(true);
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(callsTo('sessions.leave')).toEqual([{ id: 's1' }]);
  });

  it('keeps the new session when the connection went under the send: it may be answering already', async () => {
    backend.handlers['chat.send'] = () => {
      throw appError(CONNECTION_LOST, 'The connection was lost');
    };
    backend.handlers['app.info'] = () => ({});
    const { result } = renderHook(() => useStartSession(attachments), { wrapper });
    let sent: unknown;
    await act(async () => void (sent = await result.current.start({ mode: 'chat' }, 'hello')));
    expect(sent).toBe(false);
    expect(callsTo('chat.send')).toHaveLength(1);
    expect(callsTo('sessions.delete')).toEqual([]);
  });

  it("starts with thinking as the screen first had it: another device's change doesn't apply, one made here does", async () => {
    const prefs = (thinking: boolean): UserPrefs => ({ ...defaultUserPrefs(), thinking });
    let stored = prefs(true);
    backend.handlers['prefs.get'] = () => stored;
    const { result } = renderHook(() => ({ start: useStartSession(attachments), setPref: useSetPref(), live: usePrefs().prefs }), { wrapper });
    await waitFor(() => expect(result.current.live?.thinking).toBe(true));
    // Another of the person's devices switched thinking off: the account's preferences change, this screen doesn't.
    stored = prefs(false);
    await act(() => client.invalidateQueries({ queryKey: keys.prefs }));
    await waitFor(() => expect(result.current.live?.thinking).toBe(false));
    await act(() => result.current.start.start({ mode: 'chat' }, 'hello'));
    expect(callsTo('sessions.create')).toEqual([expect.objectContaining({ thinking: true })]);
    // Switched off here, it applies at once.
    backend.handlers['prefs.set'] = () => prefs(false);
    await act(() => result.current.setPref.mutateAsync({ path: ['thinking'], value: false }));
    await act(() => result.current.start.start({ mode: 'chat' }, 'again'));
    expect(callsTo('sessions.create')[1]).toMatchObject({ thinking: false });
  });
});
