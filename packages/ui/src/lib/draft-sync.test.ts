import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECTION_LOST, type Draft } from '@atelier/protocol';

const handlers = new Map<string, (payload: never) => void>();
let there: Draft[] = [];
const saved: { key: string; text: string; origin: string }[] = [];
let cut = false;
vi.mock('./rpc.ts', () => ({
  errorCode: (e: { code?: unknown } | undefined) => e?.code,
  describeError: (e: unknown) => ({ message: String(e) }),
  rpc: () => ({
    on: (event: string, h: (payload: never) => void) => (handlers.set(event, h), () => handlers.delete(event)),
    call: async (method: string, input: never) => {
      if (method === 'drafts.list') return there;
      if (cut) throw Object.assign(new Error('lost'), { code: CONNECTION_LOST });
      saved.push(input);
      return { at: 1 };
    },
  }),
}));
const { startDraftSync } = await import('./draft-sync.ts');
const deviceAtLoad = localStorage.getItem('atelier.draftDevice');
const { draftText, saveDraft, draftsOf, onDraftApplied } = await import('./drafts.ts');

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

  it('empties a sent message’s draft there, also when the connection broke just then', async () => {
    stop = startDraftSync('me');
    saveDraft('me|new', 'delete the old backups');
    await vi.advanceTimersByTimeAsync(1000);
    cut = true;
    saveDraft('me|new', '');
    await vi.advanceTimersByTimeAsync(2000);
    expect(saved.at(-1)?.text).toBe('delete the old backups');
    cut = false;
    await vi.advanceTimersByTimeAsync(1000);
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

  it('leaves the storage to the window beside this one, which may have newer text in it', () => {
    stop = startDraftSync('me');
    const device = localStorage.getItem('atelier.draftDevice') ?? deviceAtLoad;
    // Typed in the other window after what it told the backend.
    localStorage.setItem('atelier.drafts', JSON.stringify({ 'me|new': { text: 'hello wor', at: Date.now(), kept: false } }));
    from(`${device}:another-window`, 'new', 'hello');
    expect(draftText('me|new')).toBe('hello wor');
    // Another device's doesn't take the place of what is being typed beside this window either.
    from('phone', 'new', 'from the phone');
    expect(draftText('me|new')).toBe('hello wor');
    vi.setSystemTime(Date.now() + 10_000);
    from('phone', 'new', 'from the phone');
    expect(draftText('me|new')).toBe('from the phone');
  });

  it('in the quick question’s window only sends what is typed there', async () => {
    there = [{ key: 'new', text: 'from the phone', attachments: [], at: 5 }];
    stop = startDraftSync('me', { sendOnly: true });
    from('phone', 'new', 'from the phone');
    await vi.advanceTimersByTimeAsync(0);
    expect(draftText('me|new')).toBe('');
    saveDraft('me|session:a', 'typed in the quick window');
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved).toMatchObject([{ key: 'session:a', text: 'typed in the quick window' }]);
  });

  it('follows what a window beside this one writes: its files too, when they changed', () => {
    const files = vi.fn();
    const off = onDraftApplied(files);
    stop = startDraftSync('me');
    const draft = (text: string, attachments: unknown[]) => JSON.stringify({ 'me|new': { text, attachments, at: Date.now(), kept: false } });
    const write = (oldValue: string, newValue: string) => {
      localStorage.setItem('atelier.drafts', newValue);
      window.dispatchEvent(new StorageEvent('storage', { key: 'atelier.drafts', oldValue, newValue }));
    };
    write(draft('a', []), draft('ab', []));
    expect(files).not.toHaveBeenCalled();
    write(draft('ab', []), draft('ab', [{ key: 'k' }]));
    expect(files).toHaveBeenCalledExactlyOnceWith('me|new');
    off();
  });
});
