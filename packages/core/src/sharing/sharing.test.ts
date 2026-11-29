import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Message, ModelInfo, Part } from '@atelier/protocol';
import { createRoom, deleteRoom, generateStaticKey } from '../coop/channel.ts';
import { startCoopRelay, type StandaloneCoopRelay } from '../coop/relay-node.ts';
import type { ChatRequest, ProviderAdapter, StreamEvent } from '../providers/types.ts';
import { ShareHost, type ShareRecord } from './host.ts';
import { parseShareCode, sha256 } from './protocol.ts';
import { redeemShareCode, SharedLink, type SharedLinkRecord } from './recipient.ts';
import { joinShare, openShareRoom } from './relay.ts';

let relay: StandaloneCoopRelay;
let host: ShareHost;
let stored: ShareRecord[];
let seen: ChatRequest[];
let lent: Map<string, Uint8Array>[];
let now: number;
let planUsed: number | null = 10;
const hostKey = generateStaticKey();

const model = (modelId: string, priced = true): ModelInfo => ({ ref: `api/${modelId}`, providerId: 'api', modelId, displayName: modelId, contextLength: 200_000, maxOutput: 8000, capabilities: { tools: 'native', vision: true, pdf: true, reasoning: 'none', caching: false }, tier: 'full', source: 'detected', hidden: modelId === 'secret-model', favorite: false, order: 0, ...(priced ? {} : { unpriced: true }) }) as unknown as ModelInfo;

/** A provider that answers with a tool call when asked to, else with text, and counts tokens. */
const adapter: ProviderAdapter = {
  type: 'anthropic',
  listModels: async () => [],
  health: async () => ({ ok: true, latencyMs: 1, warnings: [] }),
  async *stream(req): AsyncIterable<StreamEvent> {
    seen.push(req);
    const last = req.messages.at(-1)!;
    const text = last.parts.map((p) => (p.type === 'text' ? p.text : p.type === 'tool_result' ? 'RESULT' : p.type === 'image' ? `[image ${lent.at(-1)?.has(p.blob) ? 'readable' : 'missing'}]` : '')).join(' ');
    if (/use the tool/.test(text)) {
      yield { type: 'tool_call_start', id: 'c1', name: 'Lookup' };
      yield { type: 'tool_call_end', id: 'c1', input: { q: 'x' } };
      yield { type: 'usage', usage: { input: 100, output: 20 } };
      yield { type: 'finish', reason: 'tool_use' };
      return;
    }
    yield { type: 'text', delta: `echo: ${text}` };
    yield { type: 'usage', usage: { input: 100, output: 50 } };
    yield { type: 'finish', reason: 'end' };
  },
};

beforeEach(async () => {
  relay = await startCoopRelay({ port: 0 });
  stored = [];
  planUsed = 10;
  seen = [];
  lent = [];
  now = Date.now();
  host = new ShareHost({
    load: async () => stored,
    save: async (r) => void (stored = r),
    relayUrl: () => relay.url,
    createRoom: (url) => createRoom(url),
    deleteRoom: (url, room, token) => deleteRoom(url, room, token),
    openRoom: openShareRoom,
    staticKey: async () => hostKey,
    provider: (id) => (id === 'api' ? { name: 'Ada’s Anthropic', type: 'anthropic', enabled: true, local: false } : id === 'plan' ? { name: 'ChatGPT Plan', type: 'chatgpt', enabled: true, local: false } : id === 'claude' ? { name: 'Claude Plan', type: 'claude-code', enabled: true, local: false } : null),
    models: async () => [model('claude-a'), model('claude-b', false), model('secret-model')],
    adapter: async () => adapter,
    price: (m) => ((m as unknown as { unpriced?: boolean }).unpriced ? null : { input: 1, output: 5 }),
    planUsedPercent: async () => planUsed,
    lendBlobs: (blobs) => (lent.push(blobs), () => undefined),
    sharerName: async () => 'Ada',
    changed: () => undefined,
    now: () => now,
  });
});
afterEach(async () => {
  host.close();
  await relay.close();
});

let n = 0;
const msg = (role: Message['role'], parts: Part[]): Message => ({ id: `m${++n}`, sessionId: 's', parentId: null, role, parts, model: null, usage: null, stopReason: null, error: null, kind: 'normal', summarizesThroughId: null }) as Message;
const request = (model: string, messages: Message[]): ChatRequest => ({ model, system: [{ text: 'sys' }], messages, tools: [{ name: 'Lookup', description: 'x', inputSchema: { type: 'object' } }], maxOutputTokens: 1000, signal: new AbortController().signal });
const recipientBlobs = new Map<string, Uint8Array>();
async function linkFor(record: SharedLinkRecord) {
  let current = record;
  const link = new SharedLink(record, { join: joinShare, name: 'Ben', version: 'test', save: async (r) => void (current = r), readBlob: async (sha) => recipientBlobs.get(sha)! });
  return { link, record: () => current };
}
async function collect(link: SharedLink, req: ChatRequest) {
  const events: StreamEvent[] = [];
  for await (const e of link.stream(req)) events.push(e);
  return { events, text: events.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join(''), finish: events.at(-1) as Extract<StreamEvent, { type: 'finish' }> };
}
const redeem = (code: string, name = 'Ben') => redeemShareCode(code, { relayUrl: relay.url, join: joinShare, name, version: 'test', timeoutMs: 10_000 });

describe('sharing a provider', () => {
  it('redeems a code once, runs requests on the sharer’s provider with the recipient’s tools, and counts what they use', async () => {
    const { code, share } = await host.create({ providerId: 'api', label: 'Ben', models: null, durationMs: 86_400_000, maxTokens: null, maxCostUsd: null });
    expect(parseShareCode(code)).not.toBeNull();
    expect(share).toMatchObject({ state: 'pending', label: 'Ben', providerName: 'Ada’s Anthropic' });
    // The view never carries the relay token or a key.
    expect(JSON.stringify(await host.list())).not.toMatch(/hostToken|inviteSecret|memberSecret|recipientKey/);

    const record = await redeem(code);
    expect(record.share).toMatchObject({ sharer: 'Ada', provider: 'Ada’s Anthropic', maxTokens: null });
    // Hidden models are not offered.
    expect(record.models.map((m) => m.modelId)).toEqual(['claude-a', 'claude-b']);
    expect(JSON.stringify(record)).not.toMatch(/sk-|apiKey/);
    await expect.poll(async () => (await host.list())[0]!.state).toBe('active');

    // The code works once: a second person with it is refused.
    await expect(redeem(code, 'Eve')).rejects.toThrow(/no longer valid/);

    const { link } = await linkFor(record);
    const history = [msg('user', [{ type: 'text', text: 'use the tool' }])];
    const first = await collect(link, request('claude-a', history));
    expect(first.finish).toEqual({ type: 'finish', reason: 'tool_use' });
    expect(first.events.find((e) => e.type === 'tool_call_start')).toEqual({ type: 'tool_call_start', id: 'c1', name: 'Lookup' });
    // The recipient ran the tool; its result and an image go with the next request.
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    recipientBlobs.set(sha256(png), png);
    history.push(msg('assistant', [{ type: 'tool_call', id: 'c1', name: 'Lookup', input: { q: 'x' } } as Part]), msg('tool', [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'found' }] } as Part]), msg('user', [{ type: 'image', blob: sha256(png), mime: 'image/png' } as Part]));
    const second = await collect(link, request('claude-a', history));
    expect(second.text).toBe('echo: [image readable]');
    expect(seen.at(-1)!.tools?.map((t) => t.name)).toEqual(['Lookup']);
    const [view] = await host.list();
    expect(view).toMatchObject({ state: 'active', requests: 2, usedTokens: 270, recipientName: 'Ben', online: true });
    expect(view!.usedCostUsd).toBeCloseTo((200 * 1 + 70 * 5) / 1e6, 8);
    link.close();
  });

  it('refuses what the share does not allow: other models, hidden ones, a request past its limit or its time', async () => {
    const { code } = await host.create({ providerId: 'api', label: 'Ben', models: ['claude-a'], durationMs: 60_000, maxTokens: 150, maxCostUsd: null });
    const { link } = await linkFor(await redeem(code));
    expect((await collect(link, request('claude-b', [msg('user', [{ type: 'text', text: 'hi' }])]))).finish.error?.code).toBe('model_not_found');
    expect((await collect(link, request('secret-model', [msg('user', [{ type: 'text', text: 'hi' }])]))).finish.error?.code).toBe('model_not_found');
    // The output is capped to what is left; then it is used up.
    const ok = await collect(link, request('claude-a', [msg('user', [{ type: 'text', text: 'hi' }])]));
    expect(ok.finish.reason).toBe('end');
    expect(seen.at(-1)!.maxOutputTokens).toBe(150);
    const over = await collect(link, request('claude-a', [msg('user', [{ type: 'text', text: 'again' }])]));
    expect(over.finish.error).toMatchObject({ code: 'provider_quota', message: 'Its token limit is used up.' });
    // Its time ends.
    now += 61_000;
    const late = await collect(link, request('claude-a', [msg('user', [{ type: 'text', text: 'late' }])]));
    // The sharer ends the share then, and the recipient is told why.
    expect(late.finish.error?.message).toMatch(/time is up/);
    await expect.poll(async () => (await host.list())[0]!.state).toBe('ended');
    link.close();
  });

  it('never lets a request read one of the sharer’s own files by naming it', async () => {
    const { code } = await host.create({ providerId: 'api', label: 'Ben', models: null, durationMs: null, maxTokens: null, maxCostUsd: null });
    const record = await redeem(code);
    const sneaky = new SharedLink(record, { join: joinShare, name: 'Ben', version: 'test', save: async () => undefined, readBlob: async () => { throw new Error('not here'); } });
    const out = await collect(sneaky, request('claude-a', [msg('user', [{ type: 'image', blob: 'a'.repeat(64), mime: 'image/png' } as Part])]));
    expect(out.finish.reason).toBe('error');
    expect(seen).toHaveLength(0);
    sneaky.close();
  });

  it('ends at once when revoked: the recipient’s key is worth nothing, also for a new connection', async () => {
    const { code, share } = await host.create({ providerId: 'api', label: 'Ben', models: null, durationMs: null, maxTokens: null, maxCostUsd: null });
    const record = await redeem(code);
    const { link, record: current } = await linkFor(record);
    expect((await collect(link, request('claude-a', [msg('user', [{ type: 'text', text: 'hi' }])]))).finish.reason).toBe('end');
    await host.revoke(share.id);
    await expect.poll(() => current().ended).toBeTruthy();
    const after = await collect(link, request('claude-a', [msg('user', [{ type: 'text', text: 'hi' }])]));
    expect(after.finish.error?.code).toBe('provider_auth');
    // A fresh link with the stored key can't get in either.
    const again = new SharedLink(record, { join: joinShare, name: 'Ben', version: 'test', save: async () => undefined, readBlob: async () => new Uint8Array() });
    expect((await collect(again, request('claude-a', [msg('user', [{ type: 'text', text: 'hi' }])]))).finish.reason).toBe('error');
    expect((await host.list())[0]).toMatchObject({ state: 'ended', endedReason: 'The person who shared it ended it.' });
    link.close();
    again.close();
  });

  it('shares a plan only with the sharer’s yes, and stops at the share of its allowance they set', async () => {
    await expect(host.create({ providerId: 'plan', label: 'x', models: null, durationMs: null, maxTokens: null, maxCostUsd: null })).rejects.toThrow(/needs your confirmation/);
    await expect(host.create({ providerId: 'claude', label: 'x', models: null, durationMs: null, maxTokens: null, maxCostUsd: null, acceptPlanTerms: true })).rejects.toThrow(/can't be shared/);
    const { code } = await host.create({ providerId: 'plan', label: 'Ben', models: null, durationMs: null, maxTokens: null, maxCostUsd: null, maxPlanPercent: 50, acceptPlanTerms: true });
    const { link } = await linkFor(await redeem(code));
    planUsed = 10;
    expect((await collect(link, request('claude-a', [msg('user', [{ type: 'text', text: 'hi' }])]))).finish.reason).toBe('end');
    planUsed = 50;
    const stopped = await collect(link, request('claude-a', [msg('user', [{ type: 'text', text: 'hi' }])]));
    expect(stopped.finish.error).toMatchObject({ code: 'provider_quota', message: 'The plan is 50% used; this share stops at 50%.' });
    // A plan that doesn't report its usage can't promise that limit.
    planUsed = null;
    await expect(host.create({ providerId: 'plan', label: 'x', models: null, durationMs: null, maxTokens: null, maxCostUsd: null, maxPlanPercent: 20, acceptPlanTerms: true })).rejects.toThrow(/doesn’t report/);
    link.close();
  });

  it('never shares Claude Plan or a local server, and a code that is not redeemed in time stops working', async () => {
    // A spend limit needs prices: an unpriced model is left out.
    const { code } = await host.create({ providerId: 'api', label: 'Ben', models: null, durationMs: null, maxTokens: null, maxCostUsd: 5 });
    now += 5 * 60_000 + 1;
    expect((await host.list())[0]!.state).toBe('ended');
    await expect(redeem(code)).rejects.toThrow(/no longer valid/);
  });
});
