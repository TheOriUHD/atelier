/**
 * Claude's signed thinking through a whole turn: the real loop, the real store and the real Anthropic adapter against
 * a stand-in for the API that checks, as Claude Opus 5.6 does, that every thinking block sent back still follows the
 * conversation it was written in.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Message, ModelInfo } from '@atelier/protocol';
import { API_KEY, deps, fakeFetch, jsonResponse, providerInstance, sse, streamResponse, type RecordedCall } from '../providers/__fixtures__/harness.ts';
import { createAnthropicAdapter } from '../providers/anthropic.ts';
import { SessionRepo } from '../sessions/session-repo.ts';
import { openDatabase, type Db } from '../store/db.ts';
import { runTurn } from './loop.ts';

type Block = Record<string, unknown>;
interface Sent {
  messages: { role: string; content: Block[] }[];
  system?: unknown;
  tools?: unknown;
  thinking?: { block_binding?: { prefix_mismatch_behavior?: string } };
}

const model: ModelInfo = {
  ref: 'anthropic/claude-opus-5-6',
  providerId: 'anthropic',
  modelId: 'claude-opus-5-6',
  displayName: 'Claude Opus 5.6',
  contextLength: 200_000,
  maxOutput: 32_000,
  capabilities: { tools: 'native', vision: true, pdf: true, reasoning: 'effort', caching: true },
  tier: 'full',
  source: 'default',
  hidden: false,
  favorite: false,
  order: 0,
};

const isThinking = (b: Block) => b.type === 'thinking' || b.type === 'redacted_thinking';
const idOf = (b: Block) => String(b.type === 'thinking' ? b.signature : b.data);
const plain = (value: unknown) => JSON.stringify(value, (key, v: unknown) => (key === 'cache_control' ? undefined : v));

/** The API's side: it remembers what each thinking block it wrote came after, and refuses one that no longer does. */
function strictClaude(replies: Block[][], options: { knowsDropSetting?: boolean } = {}) {
  const wrote = new Map<string, { before: string; previous: string | null }>();
  /** Blocks written right after another thinking block. */
  const inRow = new Set<string>();
  let next = 0;
  /** What came before each block of a request, thinking aside, and the thinking block before it. */
  const walk = (body: Sent, visit: (block: Block, path: string, before: string, previous: string | null) => void) => {
    let before = plain([body.system, body.tools]);
    let previous = null as string | null;
    body.messages.forEach((m, i) =>
      m.content.forEach((b, k) => {
        visit(b, `messages.${i}.content.${k}`, before, previous);
        if (isThinking(b)) previous = idOf(b);
        else before += `${m.role}:${plain(b)}`;
      }),
    );
    return { before, previous };
  };
  const respond = (call: RecordedCall): Response => {
    const body = call.body as Sent;
    const setting = body.thinking?.block_binding;
    const beta = (call.headers['anthropic-beta'] ?? '').includes('thinking-binding-controls-2026-08-01');
    const refuse = (text: string) => jsonResponse({ type: 'error', error: { type: 'invalid_request_error', message: text } }, 400);
    if (setting && (!beta || options.knowsDropSetting === false)) return refuse('thinking.adaptive.block_binding: Extra inputs are not permitted');
    let wrong: string | null = null;
    const end = walk(body, (b, path, before, previous) => {
      if (wrong || !isThinking(b)) return;
      const origin = wrote.get(idOf(b));
      // The oldest blocks may be left out, but blocks written in a row go together.
      const gap = previous === null ? inRow.has(idOf(b)) : origin?.previous !== previous;
      if (!origin || origin.before !== before || gap) wrong = path;
    });
    if (wrong && setting?.prefix_mismatch_behavior !== 'drop_block')
      return refuse(`${String(wrong)}: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation. Remove the block, or set \`thinking.block_binding.prefix_mismatch_behavior\` to "drop_block". The \`thinking\` block that preceded this one when it was created is missing from this request.`);

    const blocks = replies[next++] ?? [{ type: 'text', text: 'Done.' }];
    let { before, previous } = end;
    const events: { event: string; data: unknown }[] = [];
    const ev = (type: string, data: Record<string, unknown> = {}) => events.push({ event: type, data: { type, ...data } });
    ev('message_start', { message: { usage: { input_tokens: 10, output_tokens: 1 } } });
    blocks.forEach((b, index) => {
      if (isThinking(b)) {
        wrote.set(idOf(b), { before, previous });
        if (index > 0 && isThinking(blocks[index - 1]!)) inRow.add(idOf(b));
        previous = idOf(b);
      } else before += `assistant:${plain(b)}`;
      if (b.type === 'thinking') {
        ev('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } });
        if (b.thinking) ev('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: b.thinking } });
        ev('content_block_delta', { index, delta: { type: 'signature_delta', signature: b.signature } });
      } else if (b.type === 'tool_use') {
        ev('content_block_start', { index, content_block: { ...b, input: {} } });
        ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
      } else if (b.type === 'text') {
        ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
        ev('content_block_delta', { index, delta: { type: 'text_delta', text: b.text } });
      } else ev('content_block_start', { index, content_block: b });
      ev('content_block_stop', { index });
    });
    ev('message_delta', { delta: { stop_reason: blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 5 } });
    ev('message_stop');
    return streamResponse(sse(events), { chunkSize: 64 });
  };
  const { fetch, calls } = fakeFetch({ 'POST /v1/messages': respond });
  return { fetch, bodies: () => calls.map((c) => c.body as Sent), calls };
}

const think = (signature: string, thinking = `Thoughts ${signature}`): Block => ({ type: 'thinking', thinking, signature });
const use = (id: string, name = 'look'): Block => ({ type: 'tool_use', id, name, input: { path: `${id}.png` } });

/** Many tool rounds with pictures, as in a long first turn; round four thinks in several blocks in a row. */
const LONG_TURN: Block[][] = [
  [think('s1'), { type: 'text', text: 'I look at the site first.' }, use('t1'), use('t2')],
  [use('t3')],
  [think('s2'), { type: 'text', text: 'Now the pictures.' }, use('t4')],
  [think('s3a'), think('s3b', ''), { type: 'redacted_thinking', data: 's3c' }, think('s3d'), use('t5'), use('t6')],
  [think('s4', ''), use('t7')],
  [think('s5'), { type: 'text', text: 'All done.' }],
];

let db: Db;
let repo: SessionRepo;
let sessionId: string;
beforeEach(async () => {
  db = openDatabase(':memory:');
  repo = new SessionRepo(db);
  sessionId = (await repo.create({ mode: 'code' })).id;
  await say('u1', null, 'Build an app like this one.');
});
afterEach(() => db.$client.close());

const say = (id: string, parentId: string | null, text: string) =>
  repo.insertMessage({ id, sessionId, parentId, role: 'user', parts: [{ type: 'text', text }], model: null, usage: null, stopReason: null, error: null, kind: 'normal', summarizesThroughId: null });

const look = {
  name: 'look',
  description: 'Looks at a picture',
  inputSchema: { type: 'object' },
  readOnly: true,
  run: async (input: unknown) => ({
    content: [
      { type: 'text' as const, text: `Seen: ${(input as { path: string }).path}` },
      { type: 'image' as const, mime: 'image/png', blob: 'png' },
    ],
  }),
};

const adapterFor = (fetch: ReturnType<typeof strictClaude>['fetch']) => createAnthropicAdapter(providerInstance('anthropic', 'https://api.anthropic.com', API_KEY), deps(fetch));

const turn = (adapter: ReturnType<typeof adapterFor>, change: (messages: Message[]) => Message[] = (m) => m) =>
  runTurn({
    sessionId,
    repo,
    adapter,
    model,
    system: [{ text: 'You are helpful.', cache: true }],
    tools: [look],
    effort: 'high',
    signal: new AbortController().signal,
    emit: () => {},
    prepare: async () => ({ messages: change(await repo.history(sessionId)), maxOutputTokens: 8000 }),
  });

describe('signed thinking over a long turn', () => {
  it('sends every thinking block back as it came, several in a row too', async () => {
    const api = strictClaude(LONG_TURN);
    const result = await turn(adapterFor(api.fetch));
    expect(result.error).toBeNull();
    // One request per round: nothing was refused and sent again.
    expect(api.calls).toHaveLength(LONG_TURN.length);
    const assistants = api.bodies().at(-1)!.messages.filter((m) => m.role === 'assistant');
    expect(assistants.map((m) => m.content.filter(isThinking))).toEqual(LONG_TURN.slice(0, -1).map((r) => r.filter(isThinking)));
  });

  it('goes on by itself when Atelier changed what came before, and keeps going without another refusal', async () => {
    const api = strictClaude(LONG_TURN);
    // An older tool result leaves the request after a while, as screenshots and old output do.
    const trimmed = (messages: Message[]) =>
      messages.filter((m) => m.role === 'tool').length < 4
        ? messages
        : messages.map((m, i) => (i === 2 ? { ...m, parts: m.parts.map((p) => (p.type === 'tool_result' ? { ...p, content: [{ type: 'text' as const, text: '[left out]' }] } : p)) } : m));
    const result = await turn(adapterFor(api.fetch), trimmed);
    expect(result.error).toBeNull();
    expect(api.calls).toHaveLength(LONG_TURN.length + 1);
    // From the refusal on, every request says it: the API doesn't remember.
    expect(api.bodies().map((b) => b.thinking?.block_binding?.prefix_mismatch_behavior)).toEqual([undefined, undefined, undefined, undefined, undefined, 'drop_block', 'drop_block']);
  });

  it('leaves all earlier thinking out where the server does not know the drop setting', async () => {
    const api = strictClaude(LONG_TURN, { knowsDropSetting: false });
    const trimmed = (messages: Message[]) => (messages.length < 8 ? messages : messages.map((m, i) => (i === 0 ? { ...m, parts: [{ type: 'text' as const, text: 'Changed.' }] } : m)));
    const result = await turn(adapterFor(api.fetch), trimmed);
    expect(result.error).toBeNull();
    const last = api.bodies().at(-1)!;
    expect(last.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(last.messages.flatMap((m) => m.content).some(isThinking)).toBe(false);
    expect(last.messages.flatMap((m) => m.content).filter((b) => b.type === 'tool_use')).toHaveLength(7);
  });

  it('opens a chat again that was stored with two blocks merged into one', async () => {
    const api = strictClaude([[think('s1'), think('s2'), use('t1')], [think('s3'), { type: 'text', text: 'Back at work.' }]]);
    // What versions before this fix kept of the first reply: both texts, the second signature.
    const damaged = (messages: Message[]) =>
      messages.map((m) => {
        if (m.role !== 'assistant' || m.parts.length < 3) return m;
        return { ...m, parts: [{ type: 'thinking' as const, text: 'Thoughts s1Thoughts s2', provider: 'anthropic', replay: 's2' }, ...m.parts.slice(2)] };
      });
    await turn(adapterFor(api.fetch), damaged);
    // Atelier started anew since: nothing is remembered.
    const head = (await repo.history(sessionId)).at(-1)!;
    await say('u2', head.id, 'Carry on.');
    const result = await turn(adapterFor(api.fetch), damaged);
    expect(result.error).toBeNull();
    expect(api.bodies().at(-1)!.thinking?.block_binding).toEqual({ prefix_mismatch_behavior: 'drop_block' });
  });
});
