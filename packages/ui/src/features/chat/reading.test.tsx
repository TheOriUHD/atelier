import { createRef } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '@atelier/protocol';
import type { LiveSessionState } from '../../lib/live-session.ts';
import { callsTo, resetBackend } from '../settings/test-backend.ts';
import { firstUnread, useReading } from './reading.ts';

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const follow = { ref: createRef<HTMLDivElement>(), atBottom: true, showAt: () => {}, stayAt: () => {} };
const live = (status: 'loading' | 'ready') => ({ status, messages: [], streamingMessageId: null }) as unknown as LiveSessionState;

describe('where a conversation opens', () => {
  it('a temporary chat, known to be one only once it is loaded, doesn’t wait for a place nobody keeps', async () => {
    resetBackend({ 'reading.get': () => new Promise(() => {}) });
    const { result, rerender } = renderHook(({ ready, temporary }) => useReading('s1', live(ready ? 'ready' : 'loading'), follow, !temporary), { initialProps: { ready: false, temporary: false } });
    expect(result.current.loading).toBe(true);
    await act(async () => rerender({ ready: true, temporary: true }));
    expect(result.current.loading).toBe(false);
  });

  it('counts as read once it was looked at for a moment, also without going to its end', async () => {
    vi.useFakeTimers();
    try {
      const long = { status: 'ready', messages: [{ id: 'q', role: 'user', parts: [] }, { id: 'a', role: 'assistant', parts: [] }], streamingMessageId: null } as unknown as LiveSessionState;
      for (const [ms, told] of [[300, 0], [2000, 1]] as const) {
        resetBackend({ 'reading.get': () => Promise.resolve({ messageId: 'q' }), 'reading.set': () => Promise.resolve({ ok: true }) });
        const view = renderHook(() => useReading('s1', long, { ...follow, atBottom: false }));
        await act(async () => {});
        await act(() => vi.advanceTimersByTimeAsync(ms));
        expect(view.result.current.newFrom).toBe('a');
        expect(callsTo('reading.set')).toHaveLength(0);
        view.unmount();
        expect(callsTo('reading.set')).toHaveLength(told);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  describe('coming back to a window that was covered while a reply was written', () => {
    const say = (id: string, role: Message['role'], text = id) => ({ id, role, kind: 'normal', parts: [{ type: 'text', text }] }) as unknown as Message;
    const writing = (messages: Message[], id: string | null) => ({ status: 'ready', messages, streamingMessageId: id }) as unknown as LiveSessionState;
    const look = (state: 'hidden' | 'visible') =>
      act(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    afterEach(() => void Reflect.deleteProperty(document, 'visibilityState'));
    const open = async (scrollHeight: { now: number }) => {
      resetBackend({ 'reading.get': () => Promise.resolve({ messageId: null }), 'reading.set': () => Promise.resolve({ ok: true }) });
      const el = Object.defineProperties(document.createElement('div'), { clientHeight: { value: 400 }, scrollHeight: { get: () => scrollHeight.now } }) as HTMLDivElement;
      el.scrollTop = scrollHeight.now - 400;
      const followed = { ref: { current: el }, atBottom: true, showAt: vi.fn(), stayAt: vi.fn() };
      const view = renderHook(({ live }) => useReading('s1', live, followed), { initialProps: { live: writing([say('q', 'user'), say('a1', 'assistant', 'The first')], 'a1') } });
      await act(async () => {});
      return { ...view, followed };
    };

    it('goes on following when the reply it was reading only went on a little', async () => {
      const height = { now: 1000 };
      const { result, rerender, followed } = await open(height);
      look('hidden');
      height.now = 1100;
      rerender({ live: writing([say('q', 'user'), say('a1', 'assistant', 'The first words')], 'a1') });
      look('visible');
      expect(result.current.newFrom).toBeNull();
      expect(followed.stayAt).not.toHaveBeenCalled();
    });

    it('stays where the reading stopped when more than a window of it came', async () => {
      const height = { now: 1000 };
      const { result, rerender, followed } = await open(height);
      look('hidden');
      height.now = 2400;
      rerender({ live: writing([say('q', 'user'), say('a1', 'assistant', 'The first words, and many more')], null) });
      look('visible');
      expect(result.current.newFrom).toBeNull();
      expect(followed.stayAt).toHaveBeenCalledWith(600);
    });

    it('puts the New line above the steps that came since, not above the one it was reading', async () => {
      const { result, rerender } = await open({ now: 1000 });
      look('hidden');
      rerender({ live: writing([say('q', 'user'), say('a1', 'assistant'), say('t1', 'tool'), say('a2', 'assistant')], 'a2') });
      look('visible');
      expect(result.current.newFrom).toBe('t1');
    });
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
