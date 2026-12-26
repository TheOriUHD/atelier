import { act, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useLiveSession } from '../../lib/live-session.ts';
import { emit, resetBackend } from '../settings/test-backend.ts';
import { useShownArtifacts } from './artifact-pane.tsx';

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const shown = () => screen.getByRole('status').textContent;

it('a session loaded again while it is open doesn’t open the Artifact pane, and one shown again still does', async () => {
  const page = { id: 'page', sessionId: 'again', identifier: 'page', type: 'html', title: 'Page', language: null, version: 1, versions: 1, updatedAt: 5 };
  let loads = 0;
  resetBackend({
    'artifacts.list': () => [{ ...page }],
    'sessions.subscribe': () => ({ session: { id: 'again', status: 'idle' }, messages: [], siblings: {}, streamingMessageId: null, pending: null, todos: [], tasks: [], toolOutput: {}, context: null, compacting: false, queued: null, phase: null, outbox: [], seq: ++loads * 10 }),
  });
  const onShow = vi.fn();
  function Page() {
    const live = useLiveSession('again');
    useShownArtifacts('again', live.artifacts, live.status === 'ready', onShow);
    return <output>{live.seq}</output>;
  }
  render(<Page />);
  await waitFor(() => expect(shown()).toBe('10'));
  // Compacted: the window takes the backend's view of the session again, as it does when the connection comes back.
  act(() => emit('session.event', { sessionId: 'again', seq: 11, event: { type: 'compacted', summaryMessageId: 'c1' } }));
  await waitFor(() => expect(shown()).toBe('20'));
  expect(onShow).not.toHaveBeenCalled();
  act(() => emit('session.event', { sessionId: 'again', seq: 21, event: { type: 'artifact', artifact: { ...page } } }));
  expect(onShow).toHaveBeenCalledTimes(1);
});
