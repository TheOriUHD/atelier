import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RpcMessage } from './jsonrpc.ts';
import { ANSWER_MS, BUSY_ANSWER_MS, Liveness, linkMessage, onWake, QUIET_MS, REACH_MS } from './liveness.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(watched = true) {
  const sent: RpcMessage[] = [];
  const said: string[] = [];
  let reached: () => void = () => {};
  let tries = 0;
  const live = new Liveness({
    send: (m) => void sent.push(m),
    reach: () => (tries++, new Promise<void>((resolve) => (reached = resolve))),
    dead: () => void said.push('dead'),
    silent: (on) => void said.push(on ? 'silent' : 'heard'),
    watched: () => watched,
  });
  live.start();
  const answer = () => live.heard({ jsonrpc: '2.0', id: (sent.at(-1) as { id: string }).id, result: {} });
  return { live, sent, said, answer, tries: () => tries, reached: async () => (reached(), await vi.advanceTimersByTimeAsync(0)) };
}

describe('a connection that says nothing', () => {
  it('is not given up while a large file is still going out over it', async () => {
    const said: string[] = [];
    let waiting = 20_000_000;
    const live = new Liveness({ send: () => {}, sending: () => waiting, reach: () => Promise.resolve(), dead: () => void said.push('dead'), silent: () => void said.push('silent') });
    live.start();
    live.sent({ jsonrpc: '2.0', id: 'upload', method: 'files.upload', params: {} });
    for (let minute = 0; minute < 5; minute++) {
      waiting -= 3_000_000;
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(said).toEqual([]);
    // Nothing moves any more: now it is.
    await vi.advanceTimersByTimeAsync(3 * BUSY_ANSWER_MS);
    expect(said).toContain('dead');
    live.stop();
  });

  it('is given up once a second one was answered first', async () => {
    const t = setup();
    t.live.ask(true);
    expect(t.sent).toMatchObject([{ method: 'app.info', id: 'alive:1' }]);
    await vi.advanceTimersByTimeAsync(ANSWER_MS);
    expect(t.tries()).toBe(1);
    expect(t.said).toEqual([]);
    await t.reached();
    expect(t.said).toEqual(['dead']);
  });

  it('is kept when it answers late, before the second one: slow is not dead', async () => {
    const t = setup();
    t.live.ask(true);
    await vi.advanceTimersByTimeAsync(ANSWER_MS + 500);
    expect(t.answer()).toBe(true);
    await t.reached();
    await vi.advanceTimersByTimeAsync(REACH_MS);
    expect(t.said).toEqual([]);
  });

  it('is told, and kept, while the second one isn’t answered either', async () => {
    const t = setup();
    t.live.ask(true);
    await vi.advanceTimersByTimeAsync(ANSWER_MS + REACH_MS);
    expect(t.said).toEqual(['silent']);
    t.answer();
    expect(t.said).toEqual(['silent', 'heard']);
  });

  it('gets a minute while an answer is awaited, unless the computer slept', async () => {
    const t = setup();
    t.live.sent({ jsonrpc: '2.0', id: 1, method: 'files.upload' });
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(t.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(BUSY_ANSWER_MS - 1000);
    expect(t.tries()).toBe(0);
    t.live.ask(true);
    await vi.advanceTimersByTimeAsync(ANSWER_MS);
    expect(t.tries()).toBe(1);
  });
});

describe('asking', () => {
  it('happens by itself while it is quiet and someone looks, and passes on every answer but its own', async () => {
    const t = setup();
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(t.sent).toHaveLength(1);
    expect(t.live.heard({ jsonrpc: '2.0', id: 1, result: {} })).toBe(false);
    expect(t.answer()).toBe(true);
    const hidden = setup(false);
    await vi.advanceTimersByTimeAsync(QUIET_MS * 3);
    expect(hidden.sent).toHaveLength(0);
  });

  it('isn’t needed right after something was heard, and ends with the connection', async () => {
    const t = setup();
    t.live.ask();
    expect(t.sent).toHaveLength(0);
    t.live.ask(true);
    t.live.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.said).toEqual([]);
    expect(t.tries()).toBe(0);
  });
});

it('tells a sleep from a background tab’s slow timers', () => {
  const woke = vi.fn();
  const off = onWake(woke);
  vi.advanceTimersByTime(5_000);
  vi.setSystemTime(Date.now() + 60_000);
  vi.advanceTimersByTime(5_000);
  expect(woke).not.toHaveBeenCalled();
  vi.setSystemTime(Date.now() + 600_000);
  vi.advanceTimersByTime(5_000);
  expect(woke).toHaveBeenCalledTimes(1);
  off();
});

it('knows a message about the link from a call', () => {
  expect(linkMessage({ link: 'up' })).toEqual({ link: 'up' });
  expect(linkMessage({ jsonrpc: '2.0', id: 1, result: { link: 'up' } })).toBeNull();
});
