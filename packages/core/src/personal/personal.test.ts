import { createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contract, createMemoryTransportPair, createRpcClient, type AppContract, type PhoneNotice, type RpcClient, type SessionSummary } from '@atelier/protocol';
import { createBackend } from '../backend/backend.ts';
import { Attention } from './attention.ts';
import { answerableAway, pendingLine } from './pending-line.ts';
import { LiveProgress } from './live-progress.ts';
import { cut, seal } from './phone-push.ts';

const key = randomBytes(32).toString('base64');
const open = (sealed: string): PhoneNotice => {
  const raw = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString()) as PhoneNotice;
};

describe('what follows a person between devices', () => {
  let dir: string;
  let backend: Awaited<ReturnType<typeof createBackend>>;
  let mac: RpcClient<AppContract>;
  let phone: RpcClient<AppContract>;
  let pushed: { url: string; body: Record<string, unknown> }[];
  let relayStatus = 200;

  const connect = () => {
    const [clientSide, serverSide] = createMemoryTransportPair();
    backend.connect(serverSide, { client: { clientKind: 'web', ip: '127.0.0.1', userAgent: 'test' } });
    return createRpcClient(contract, clientSide);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'atelier-personal-'));
    pushed = [];
    relayStatus = 200;
    backend = await createBackend({
      surface: 'web',
      configDir: dir,
      dataDir: dir,
      cipher: { encrypt: async (s) => s, decrypt: async (s) => s },
      env: { ATELIER_PUSH_RELAY: 'https://push.test' },
      logger: { info: () => {}, error: () => {} },
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        if (!String(url).startsWith('https://push.test')) throw new Error('offline');
        pushed.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(null, { status: relayStatus });
      },
    });
    mac = connect();
    await mac.call('auth.setup', { username: 'ada', name: 'Ada', password: 'correct horse', clientKind: 'web' });
    phone = connect();
    await phone.call('auth.login', { username: 'ada', password: 'correct horse', clientKind: 'web' });
  });
  afterEach(async () => {
    await backend.dispose();
    await rm(dir, { recursive: true, force: true });
  });

  it('a draft typed on one shows on the other, and goes when it is sent', async () => {
    const heard: unknown[] = [];
    phone.on('drafts.changed', (d) => heard.push(d));
    await mac.call('drafts.save', { key: 'new', text: 'Plan the trip', attachments: [], origin: 'mac' });
    await vi.waitFor(() => expect(heard).toMatchObject([{ key: 'new', text: 'Plan the trip', origin: 'mac' }]));
    expect(await phone.call('drafts.list', {})).toMatchObject([{ key: 'new', text: 'Plan the trip' }]);
    await phone.call('drafts.save', { key: 'new', text: '', attachments: [], origin: 'phone' });
    expect(await mac.call('drafts.list', {})).toEqual([]);
  });

  it('remembers how far a conversation was read', async () => {
    expect(await mac.call('reading.get', { conversation: 's' })).toEqual({ messageId: null });
    await mac.call('reading.set', { conversation: 's', messageId: 'm1' });
    await phone.call('reading.set', { conversation: 's', messageId: 'm2' });
    expect(await mac.call('reading.get', { conversation: 's' })).toEqual({ messageId: 'm2' });
  });

  it('keeps, changes and removes saved prompts', async () => {
    const saved = await mac.call('savedPrompts.save', { name: 'Review', text: 'Review this' });
    await phone.call('savedPrompts.save', { id: saved.id, name: 'Review', text: 'Review this closely' });
    expect(await mac.call('savedPrompts.list', {})).toMatchObject([{ id: saved.id, text: 'Review this closely' }]);
    await expect(mac.call('savedPrompts.save', { id: 'gone', name: 'x', text: 'y' })).rejects.toThrow();
    await mac.call('savedPrompts.remove', { id: saved.id });
    expect(await phone.call('savedPrompts.list', {})).toEqual([]);
  });

  it('puts a chat away and brings it back needing the person, with a sealed notification', async () => {
    await phone.call('phones.register', { token: 'ab'.repeat(32), key, sandbox: true });
    const chat = await mac.call('sessions.create', { mode: 'chat' });
    await mac.call('sessions.update', { id: chat.id, title: 'Tax return' });
    await expect(mac.call('sessions.remind', { id: chat.id, at: Date.now() - 1 })).rejects.toThrow();
    const at = Date.now() + 400;
    expect(await mac.call('sessions.remind', { id: chat.id, at })).toMatchObject({ remindAt: at });
    expect(await mac.call('sessions.list', { limit: 10 })).toEqual([]);
    await vi.waitFor(async () => expect(await phone.call('sessions.list', { limit: 10 })).toMatchObject([{ id: chat.id, remindAt: null, archivedAt: null, finishedUnseen: true, finishedAsking: true }]), 4000);
    await vi.waitFor(() => expect(pushed).toHaveLength(1));
    expect(pushed[0]).toMatchObject({ url: 'https://push.test/v1/push', body: { token: 'ab'.repeat(32), sandbox: true, badge: 1, kind: 'alert', thread: chat.id, about: 'reminder' } });
    expect(JSON.stringify(pushed[0]!.body)).not.toContain('Tax return');
    expect(open(pushed[0]!.body.sealed as string)).toMatchObject({ title: 'Tax return', sessionId: chat.id });
  });

  it('bringing it back early, or unarchiving it, calls the reminder off', async () => {
    const chat = await mac.call('sessions.create', { mode: 'chat' });
    await mac.call('sessions.remind', { id: chat.id, at: Date.now() + 60_000 });
    expect(await mac.call('sessions.remind', { id: chat.id, at: null })).toMatchObject({ remindAt: null, archivedAt: null, finishedUnseen: false });
    await mac.call('sessions.remind', { id: chat.id, at: Date.now() + 60_000 });
    expect(await mac.call('sessions.update', { id: chat.id, archived: false })).toMatchObject({ remindAt: null, archivedAt: null });
  });

  it('forgets a phone whose app is gone', async () => {
    await phone.call('phones.register', { token: 'cd'.repeat(32), key, sandbox: false });
    expect(await phone.call('phones.test', {})).toEqual({ sent: 1 });
    relayStatus = 410;
    expect(await phone.call('phones.test', {})).toEqual({ sent: 0 });
    pushed = [];
    await phone.call('phones.test', {});
    expect(pushed).toEqual([]);
  });
});

it('seals what the phone alone can open, differently each time', () => {
  const notice = { title: 'T', body: 'B', sessionId: null, mode: null };
  expect(open(seal(key, notice))).toEqual(notice);
  expect(seal(key, notice)).not.toBe(seal(key, notice));
});

describe('telling closed devices', () => {
  const s = (raw: object) => ({ id: 's', status: 'idle', ...raw }) as SessionSummary;
  const make = (now: () => SessionSummary) => {
    const log: string[] = [];
    const attention = new Attention({ graceMs: 20, now: async () => now(), tell: async (_u, _s, dot) => void log.push(dot), takeBack: async () => void log.push('back'), quiet: (id) => id === 'scheduled', warn: () => {} });
    return { attention, log };
  };
  const wait = () => new Promise((r) => setTimeout(r, 60));

  it('says it once nobody looked, and takes it back when someone does', async () => {
    let now = s({ finishedUnseen: true });
    const { attention, log } = make(() => now);
    attention.changed('u', s({ status: 'running' }));
    attention.changed('u', now);
    await wait();
    expect(log).toEqual(['finished']);
    now = s({});
    attention.changed('u', now);
    expect(log).toEqual(['finished', 'back']);
  });

  it('says nothing when it was seen at once, marked unread by hand, or is scheduled work', async () => {
    const { attention, log } = make(() => s({ finishedUnseen: true }));
    attention.changed('u', s({ status: 'running' }));
    attention.changed('u', s({ finishedUnseen: true }));
    attention.changed('u', s({}));
    attention.changed('u', s({ finishedUnseen: true }));
    attention.changed('u', s({ id: 'scheduled', status: 'running' }));
    attention.changed('u', s({ id: 'scheduled', finishedUnseen: true }));
    await wait();
    expect(log).toEqual([]);
  });
});

describe('answering from a notification', () => {
  const ask = (toolName: string, input: object, extra: object = {}) => ({ kind: 'permission', payload: { callId: 'c', toolName, input, reason: 'r', suggestedRule: '', ...extra } });
  it('offers it only for what the notification shows in full', () => {
    expect(pendingLine(ask('Bash', { command: 'npm test' }))).toBe('Run: npm test');
    expect(answerableAway(ask('Bash', { command: 'npm test' }))).toBe(true);
    expect(answerableAway(ask('Bash', { command: `echo ${'x'.repeat(400)}` }))).toBe(false);
    expect(answerableAway(ask('Bash', { command: 'ls\nrm -rf /' }))).toBe(false);
    expect(answerableAway(ask('Bash', { command: 'rm -rf build' }, { warning: 'Deletes files' }))).toBe(false);
    expect(answerableAway(ask('Edit', { file_path: '/a' }))).toBe(false);
    expect(answerableAway(ask('ExitPlanMode', { plan: 'x' }))).toBe(false);
    expect(pendingLine(ask('WebFetch', { url: 'https://example.com/', prompt: 'x' }))).toBe('Open https://example.com/');
    // An address or a command isn't all of what these do.
    for (const other of [ask('AddConnector', { name: 'x', url: 'https://example.com/mcp' }), ask('mcp__shop__order', { url: 'https://example.com/', command: 'buy' })]) {
      expect(answerableAway(other)).toBe(false);
      expect(pendingLine(other)).toMatch(/^It wants to use /);
    }
  });
});

it('cuts what a phone is told by its size, not through a letter', () => {
  expect(cut('kurz', 10)).toBe('kurz');
  const long = cut('🎉'.repeat(400), 1000);
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(1000);
  expect(long.endsWith('🎉…')).toBe(true);
  // What Apple takes, whatever it is made of.
  expect(seal(key, { title: cut('ü'.repeat(500), 200), body: cut('🎉'.repeat(900), 1000), sessionId: 'x'.repeat(40), mode: 'chat', permission: 'y'.repeat(40) }).length).toBeLessThan(3400);
});

describe('progress on the lock screen', () => {
  const phone = { token: 'ab'.repeat(32), sandbox: false };
  const start = { phase: 'working', done: 0, total: 0, doing: null } as const;
  const make = (result: 'sent' | 'gone' | 'failed' = 'sent') => {
    const sent: string[] = [];
    const live = new LiveProgress({ everyMs: 1000, send: async (_phone, state, end) => (sent.push(`${state.phase} ${state.done}/${state.total} ${state.doing}${end ? ' end' : ''}`), result) });
    return { live, sent };
  };
  const tool = (name: string) => ({ type: 'part', messageId: 'm', index: 0, part: { type: 'tool_call', id: 'c', name, input: { command: 'cat diary.txt' } } }) as const;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('tells small steps now and then, and at once when it waits or is done', () => {
    const { live, sent } = make();
    live.event('s', { type: 'status', status: 'waiting' });
    void live.follow('s', phone, start);
    expect(sent.splice(0)).toEqual(['working 0/0 null']);
    live.event('s', tool('Read'));
    live.event('s', { type: 'todos', todos: [{ content: 'My secret', status: 'completed' }, { content: 'b', status: 'pending' }] });
    live.event('s', tool('Bash'));
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual(['working 1/2 run']);
    live.event('s', { type: 'status', status: 'waiting' });
    live.event('s', { type: 'status', status: 'running' });
    live.event('s', { type: 'status', status: 'idle' });
    expect(sent.slice(1)).toEqual(['waiting 1/2 run', 'working 1/2 run', 'done 1/2 null end']);
    live.event('s', { type: 'status', status: 'running' });
    expect(sent).toHaveLength(4);
  });

  it('stops for a phone that shows it no more', async () => {
    for (const result of ['gone', 'failed'] as const) {
      const { live, sent } = make(result);
      expect(await live.follow('s', phone, start)).toBe(false);
      live.event('s', { type: 'status', status: 'waiting' });
      expect(sent).toHaveLength(1);
    }
  });

  it('ends at once what was over before the phone had asked', async () => {
    const { live, sent } = make();
    expect(await live.follow('s', phone, { ...start, phase: 'done' })).toBe(true);
    live.event('s', { type: 'status', status: 'running' });
    expect(sent).toEqual(['done 0/0 null end']);
  });
});
