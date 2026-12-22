import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createMemoryTransportPair, createRpcClient, contract, type DeviceNotice } from '@atelier/protocol';
import { createBackend, type Backend } from '../backend/backend.ts';

/** The whole way, with a real model protocol answered by a fake server: asked for in a chat, run in its own, told to the person. */
let dir: string;
let backend: Backend;
let reply: string;
let bodies: { messages: { role: string; content: unknown }[] }[];

const connect = () => {
  const [clientSide, serverSide] = createMemoryTransportPair();
  backend.connect(serverSide, { client: { clientKind: 'web', ip: '127.0.0.1', userAgent: 'test' } });
  return createRpcClient(contract, clientSide);
};
const sse = (text: string) =>
  new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'atelier-scheduled-'));
  reply = 'Two things happened.';
  bodies = [];
  backend = await createBackend({
    surface: 'web', configDir: dir, dataDir: dir, env: {},
    cipher: { encrypt: async (s) => s, decrypt: async (s) => s },
    logger: { info: () => {}, error: () => {} },
    fetch: async (url, init) => {
      if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'm' }] }), { headers: { 'content-type': 'application/json' } });
      if (!String(url).includes('/chat/completions')) throw new Error('offline');
      bodies.push(JSON.parse(String(init?.body)));
      return sse(reply);
    },
  });
});
afterEach(async () => {
  await backend.dispose();
  await rm(dir, { recursive: true, force: true });
});

it('runs a task in a chat of its own, and leaves no trace of a watch that found nothing', async () => {
  const client = connect();
  await client.call('auth.setup', { username: 'ada', name: 'Ada', password: 'correct horse', clientKind: 'web' });
  await client.call('settings.set', { layer: 'global', path: ['providers'], value: [{ id: 'fake', type: 'openai-compatible', name: 'Fake', baseUrl: 'http://127.0.0.1:9/v1', enabled: true, headers: {} }] });
  await client.call('providers.refresh', {});
  await client.call('account.clock', { timeZone: 'Europe/Berlin' });
  const notices: DeviceNotice[] = [];
  client.on('notice', (n) => notices.push(n));
  const settled = async (id: string, runs: number) => {
    for (let i = 0; i < 400; i++) {
      const item = (await client.call('scheduled.list', {})).find((x) => x.id === id)!;
      if (item.runs === runs && item.lastResult !== 'running') return item;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('it did not end');
  };
  const task = await client.call('scheduled.create', { item: { kind: 'watch', title: 'AI news', prompt: 'Anything new?', model: 'fake/m', when: { type: 'weekly', days: [1], time: '07:00' } } });
  expect(task.timeZone).toBe('Europe/Berlin');
  await client.call('scheduled.run', { id: task.id });
  const first = await settled(task.id, 1);
  expect(first).toMatchObject({ lastResult: 'done', lastError: null });
  expect(notices).toMatchObject([{ title: 'AI news', body: 'Two things happened.', sessionId: first.sessionId }]);
  const before = await client.call('sessions.subscribe', { id: first.sessionId! });
  expect(before.messages[0]!.parts.some((p) => p.type === 'context' && p.notice?.kind === 'scheduled')).toBe(true);

  reply = 'NOTHING_NEW';
  await client.call('scheduled.run', { id: task.id });
  expect(await settled(task.id, 2)).toMatchObject({ lastResult: 'quiet', sessionId: first.sessionId });
  expect(notices).toHaveLength(1);
  const after = await client.call('sessions.subscribe', { id: first.sessionId! });
  expect(after.messages.map((m) => m.id)).toEqual(before.messages.map((m) => m.id));
  expect(JSON.stringify(bodies.at(-1))).toContain('NOTHING_NEW');
});
