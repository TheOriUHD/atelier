import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft } from '@atelier/protocol';

const handlers = new Map<string, (payload: never) => void>();
let there: Draft[] = [];
const saved: { key: string; text: string; origin: string }[] = [];
vi.mock('./rpc.ts', () => ({
  errorCode: () => undefined,
  describeError: (e: unknown) => ({ message: String(e) }),
  rpc: () => ({
    on: (event: string, h: (payload: never) => void) => (handlers.set(event, h), () => handlers.delete(event)),
    call: async (method: string, input: never) => {
      if (method === 'drafts.list') return there;
      saved.push(input);
      return { at: 1 };
    },
  }),
}));
const { startDraftSync } = await import('./draft-sync.ts');
const { draftText, saveDraft, draftsOf } = await import('./drafts.ts');

const from = (origin: string, key: string, text: string) => handlers.get('drafts.changed')!({ key, text, attachments: [], at: 1, origin } as never);
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  there = [];
  saved.length = 0;
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('drafts on several devices', () => {
  it('tells the backend after a pause in typing, and at once when the message was sent', async () => {
    stop = startDraftSync('me');
    saveDraft('me|new', 'he');
    saveDraft('me|new', 'hello');
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved).toMatchObject([{ key: 'new', text: 'hello' }]);
    saveDraft('me|new', '');
    await vi.advanceTimersByTimeAsync(0);
    expect(saved.at(-1)).toMatchObject({ key: 'new', text: '' });
  });

  it('shows what was typed elsewhere, but not over what is being typed here', async () => {
    stop = startDraftSync('me');
    from('phone', 'new', 'from the phone');
    expect(draftText('me|new')).toBe('from the phone');
    saveDraft('me|new', 'from here');
    from('phone', 'new', 'late');
    expect(draftText('me|new')).toBe('from here');
    await vi.advanceTimersByTimeAsync(1000);
    // What came from there isn't sent back.
    expect(saved.map((s) => s.text)).toEqual(['from here']);
  });

  it('on opening takes what changed meanwhile, sends what never reached the backend, and drops what was sent elsewhere', async () => {
    stop = startDraftSync('me');
    saveDraft('me|session:a', 'kept then sent elsewhere');
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    saveDraft('me|session:b', 'typed offline');
    there = [{ key: 'new', text: 'from the phone', attachments: [], at: 5 }];
    saved.length = 0;
    stop = startDraftSync('me');
    await vi.advanceTimersByTimeAsync(0);
    expect([...draftsOf('me')].map(([k, d]) => [k, d.text]).sort()).toEqual([['new', 'from the phone'], ['session:b', 'typed offline']]);
    expect(saved).toMatchObject([{ key: 'session:b' }]);
  });
});
