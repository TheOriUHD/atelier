import { createRef } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Message } from '@atelier/protocol';
import type { LiveSessionState } from '../../lib/live-session.ts';
import { resetBackend } from '../settings/test-backend.ts';
import { firstUnread, useReading } from './reading.ts';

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

  it('the New line stays when Atelier reminds the model of something at work, and goes when the person answers', async () => {
    const say = (id: string, role: Message['role'], parts: unknown[] = [{ type: 'text', text: id }]) => ({ id, role, kind: 'normal', parts }) as unknown as Message;
    const reminder = (id: string) => say(id, 'user', [{ type: 'context', text: 'Before you answer: …', notice: { kind: 'nudge' } }]);
    const at = (messages: Message[]) => ({ status: 'ready', messages, streamingMessageId: null }) as unknown as LiveSessionState;
    const seen = [say('q', 'user'), say('a1', 'assistant')];
    const missed = [...seen, reminder('n1'), say('a2', 'assistant')];
    // Never at the reminder, which nobody sees.
    expect(firstUnread(missed, 'a1')).toBe('a2');

    resetBackend({ 'reading.get': () => Promise.resolve({ messageId: 'a1' }), 'reading.set': () => Promise.resolve({ ok: true }) });
    const { result, rerender } = renderHook(({ messages }) => useReading('s1', at(messages), follow), { initialProps: { messages: missed } });
    await act(async () => {});
    expect(result.current.newFrom).toBe('a2');
    await act(async () => rerender({ messages: [...missed, reminder('n2')] }));
    expect(result.current.newFrom).toBe('a2');
    await act(async () => rerender({ messages: [...missed, reminder('n2'), say('q2', 'user')] }));
    expect(result.current.newFrom).toBeNull();
  });
});
