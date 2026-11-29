/**
 * Two whole Atelier backends and a relay: one shares a hosted provider, the other redeems the code and chats with it.
 * The provider's key is only ever seen by the sharer's fake API.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contract, createMemoryTransportPair, createRpcClient, RpcError, type AppContract, type RpcClient } from '@atelier/protocol';
import { createBackend, type Backend } from '../backend/backend.ts';
import { startCoopRelay, type StandaloneCoopRelay } from '../coop/relay-node.ts';
import { jsonResponse, sse, streamResponse } from '../providers/__fixtures__/harness.ts';

let relay: StandaloneCoopRelay;
const dirs: string[] = [];
const backends: Backend[] = [];
beforeEach(async () => {
  relay = await startCoopRelay({ port: 0 });
});
afterEach(async () => {
  for (const b of backends.splice(0)) await b.dispose().catch(() => undefined);
  await relay.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
}, 60_000);

const until = async (check: () => unknown, ms = 20_000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await Promise.resolve(check()).catch(() => false)) return;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

interface Call {
  auth: string | null;
  body: { model: string; messages: { content: unknown }[] };
}

/** A desktop backend whose only network is the relay and, for the sharer, a fake Anthropic API. */
async function desktop(name: string, api: Call[] | null) {
  const dir = await mkdtemp(join(tmpdir(), `atelier-share-${name}-`));
  dirs.push(dir);
  const backend = await createBackend({
    surface: 'desktop',
    configDir: dir,
    dataDir: dir,
    cipher: { encrypt: async (s) => s, decrypt: async (s) => s },
    env: { ATELIER_COOP_RELAY: relay.url, ATELIER_FINISH_CHECK: 'off' },
    logger: { info: () => {}, error: () => {} },
    fetch: async (url, init) => {
      const u = String(url);
      if (!u.startsWith('https://api.anthropic.com/')) return fetch(url, init);
      if (!api) throw new Error('The recipient must never call the provider itself.');
      if (u.includes('/v1/models')) return jsonResponse({ data: [{ id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', max_input_tokens: 200000, max_tokens: 8000 }], has_more: false });
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body)) as Call['body'];
      api.push({ auth: headers.get('x-api-key'), body });
      return streamResponse(
        sse([
          { event: 'message_start', data: { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 0 } } } },
          { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
          { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello from Ada’s key' } } },
          { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
          { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } } },
          { event: 'message_stop', data: { type: 'message_stop' } },
        ]),
      );
    },
  });
  backends.push(backend);
  const [clientSide, serverSide] = createMemoryTransportPair();
  backend.connect(serverSide, { client: { clientKind: 'desktop', ip: '127.0.0.1', userAgent: 'test' } });
  const rpc: RpcClient<AppContract> = createRpcClient(contract, clientSide);
  await rpc.call('auth.setupLocal', { name, clientKind: 'desktop' });
  return { backend, rpc };
}

const replyOf = async (rpc: RpcClient<AppContract>, id: string) => {
  const snap = await rpc.call('sessions.subscribe', { id });
  const last = snap.messages.at(-1)!;
  return { text: last.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(''), error: last.error };
};

describe('sharing a provider between two Ateliers', () => {
  it('a code adds the provider elsewhere; requests run on the sharer with its key; ending the share cuts it off', { timeout: 90_000 }, async () => {
    const api: Call[] = [];
    const ada = await desktop('Ada', api);
    const ben = await desktop('Ben', null);
    await ada.rpc.call('providers.save', { id: 'anthropic', type: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant-SECRET-KEY', headers: {}, enabled: true });
    await until(async () => (await ada.rpc.call('models.list', {})).some((m) => m.ref === 'anthropic/claude-haiku-5-5'));

    const { code, share } = await ada.rpc.call('shares.create', { providerId: 'anthropic', label: 'Ben', models: null, durationMs: 3_600_000, maxTokens: 1000, maxCostUsd: null });
    expect(code).toMatch(/^atelier-share:v1\./);

    const added = await ben.rpc.call('shares.redeem', { code });
    expect(added).toMatchObject({ type: 'shared', name: 'Anthropic (from Ada)' });
    // Nothing of the key reached Ben's Atelier: not its settings, not its secrets.
    expect(JSON.stringify(await ben.rpc.call('settings.get', {}))).not.toContain('sk-ant');
    expect(JSON.stringify(await ben.rpc.call('secrets.list', {}))).not.toContain('sk-ant');
    await until(async () => (await ben.rpc.call('models.list', {})).some((m) => m.ref === `${added.id}/claude-haiku-5-5`));

    // Ben chats with it.
    const session = await ben.rpc.call('sessions.create', { mode: 'chat', model: `${added.id}/claude-haiku-5-5` });
    await ben.rpc.call('chat.send', { sessionId: session.id, parts: [{ type: 'text', text: 'Hi from Ben' }] });
    await until(async () => (await replyOf(ben.rpc, session.id)).text === 'Hello from Ada’s key');
    // Ada's Atelier made the call, with Ada's key; Ben's never did.
    const call = api.find((c) => JSON.stringify(c.body.messages).includes('Hi from Ben'))!;
    expect(call.auth).toBe('sk-ant-SECRET-KEY');
    await until(async () => (await ada.rpc.call('shares.list', {}))[0]!.usedTokens > 0);
    expect((await ada.rpc.call('shares.list', {}))[0]).toMatchObject({ id: share.id, state: 'active', recipientName: 'Atelier', label: 'Ben' });
    await until(async () => (await ben.rpc.call('shares.received', { providerId: added.id }))?.terms.usedTokens);

    // The code worked once.
    await expect(ben.rpc.call('shares.redeem', { code })).rejects.toBeInstanceOf(RpcError);

    // Ada ends it: Ben's next message fails, and says why.
    await ada.rpc.call('shares.revoke', { id: share.id });
    await until(async () => (await ben.rpc.call('shares.received', { providerId: added.id }))?.ended);
    await ben.rpc.call('chat.send', { sessionId: session.id, parts: [{ type: 'text', text: 'Still there?' }] });
    await until(async () => (await replyOf(ben.rpc, session.id)).error);
    expect((await replyOf(ben.rpc, session.id)).error?.message).toMatch(/ended/);
    expect(api.some((c) => JSON.stringify(c.body.messages).includes('Still there?'))).toBe(false);
  });
});
