import { createRef } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LiveSessionState } from '../../lib/live-session.ts';
import { resetBackend } from '../settings/test-backend.ts';
import { useReading } from './reading.ts';

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const follow = { ref: createRef<HTMLDivElement>(), atBottom: true, showAt: () => {} };
const live = (status: 'loading' | 'ready') => ({ status, messages: [], streamingMessageId: null }) as unknown as LiveSessionState;

describe('where a conversation opens', () => {
  it('a temporary chat, known to be one only once it is loaded, doesn’t wait for a place nobody keeps', async () => {
    resetBackend({ 'reading.get': () => new Promise(() => {}) });
    const { result, rerender } = renderHook(({ ready, temporary }) => useReading('s1', live(ready ? 'ready' : 'loading'), follow, !temporary), { initialProps: { ready: false, temporary: false } });
    expect(result.current.loading).toBe(true);
    await act(async () => rerender({ ready: true, temporary: true }));
    expect(result.current.loading).toBe(false);
  });
});
