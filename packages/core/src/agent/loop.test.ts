import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelInfo, Part, RunEvent } from '@atelier/protocol';
import { openDatabase, type Db } from '../store/db.ts';
import { SessionRepo } from '../sessions/session-repo.ts';
import { ArtifactRepo } from '../artifacts/artifact-repo.ts';
import { createArtifactTool } from '../tools/artifact.ts';
import { describeTool } from '../tools/types.ts';
import type { ChatRequest, ProviderAdapter, StreamEvent } from '../providers/types.ts';
import { BUSY_RETRY_DELAYS_MS, callInsideText, timedUsage, callWrittenAsText, EMPTY_REPLY_MESSAGE, NETWORK_RETRY_DELAYS_MS, retryWaitMs, runTurn } from './loop.ts';

const model: ModelInfo = {
  ref: 'fake/m',
  providerId: 'fake',
  modelId: 'm',
  displayName: 'Fake',
  contextLength: 8000,
  maxOutput: 1000,
  capabilities: { tools: 'native', vision: false, pdf: false, reasoning: 'none', caching: false },
  tier: 'compact',
  source: 'default',
  hidden: false,
  favorite: false,
  order: 0,
};

function scripted(steps: StreamEvent[][], seen: ChatRequest[]): ProviderAdapter {
  let i = 0;
  return {
    type: 'openai-compatible',
    listModels: async () => [],
    health: async () => ({ ok: true, latencyMs: 1, warnings: [] }),
    async *stream(req) {
      seen.push(req);
      const events = steps[i++] ?? [{ type: 'finish', reason: 'end' }];
      for (const e of events) {
        if (req.signal.aborted) {
          yield { type: 'finish', reason: 'aborted' };
          return;
        }
        await new Promise((r) => setTimeout(r, 1));
        yield e;
      }
    },
  };
}

let db: Db;
let repo: SessionRepo;
let sessionId: string;
beforeEach(async () => {
  db = openDatabase(':memory:');
  repo = new SessionRepo(db);
  sessionId = (await repo.create({ mode: 'chat' })).id;
  await repo.insertMessage({ id: 'u1', sessionId, parentId: null, role: 'user', parts: [{ type: 'text', text: 'make a page' }], model: null, usage: null, stopReason: null, error: null, kind: 'normal', summarizesThroughId: null });
});
afterEach(() => db.$client.close());

/** Sends the stored history as is. */
const history = (maxOutputTokens: number) => async () => ({ messages: await repo.history(sessionId), maxOutputTokens });

describe('runTurn', () => {
  it('retries a failed request ten times with increasing visible waits before surfacing an error', async () => {
    vi.useFakeTimers();
    try {
      const seen: ChatRequest[] = [];
      const events: RunEvent[] = [];
      const failure: StreamEvent = { type: 'finish', reason: 'error', error: { code: 'provider_offline', message: 'DNS lookup failed', retryable: true } };
      const pending = runTurn({ sessionId, repo, adapter: scripted(Array.from({ length: 11 }, () => [failure]), seen), model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: (event) => events.push(event), prepare: history(500) });
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(seen).toHaveLength(11);
      expect(result.error?.code).toBe('provider_offline');
      expect(events.filter((event) => event.type === 'phase' && event.phase === 'retrying')).toHaveLength(10);
      expect(events.filter((event) => event.type === 'done')).toHaveLength(1);
      expect(NETWORK_RETRY_DELAYS_MS.slice(0, 4)).toEqual([5000, 10000, 15000, 30000]);
    } finally { vi.useRealTimers(); }
  });

  it('asks again for a reply that came back empty, and succeeds when the second try writes something', async () => {
    vi.useFakeTimers();
    try {
      const seen: ChatRequest[] = [];
      const adapter = scripted([[{ type: 'thinking', delta: 'Hm' }, { type: 'finish', reason: 'end' }], [{ type: 'text', delta: 'Here it is.' }, { type: 'finish', reason: 'end' }]], seen);
      const pending = runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(500) });
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(result.error).toBeNull();
      expect(seen).toHaveLength(2);
      const stored = (await repo.branch(sessionId)).messages.filter((m) => m.role === 'assistant');
      expect(stored).toHaveLength(1);
      expect(stored[0]!.parts).toEqual([{ type: 'text', text: 'Here it is.' }]);
    } finally { vi.useRealTimers(); }
  });

  it('says so when a reply stays empty after two more tries', async () => {
    vi.useFakeTimers();
    try {
      const seen: ChatRequest[] = [];
      const empty: StreamEvent[] = [{ type: 'finish', reason: 'end' }];
      const pending = runTurn({ sessionId, repo, adapter: scripted([empty, empty, empty, empty], seen), model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(500) });
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(seen).toHaveLength(3);
      expect(result.stopReason).toBe('error');
      expect(result.error).toEqual({ code: 'empty_reply', message: EMPTY_REPLY_MESSAGE, retryable: false });
    } finally { vi.useRealTimers(); }
  });

  it('does not take a reply with only a tool call for an empty one', async () => {
    const seen: ChatRequest[] = [];
    const run = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'saved' }] }));
    const adapter = scripted([[{ type: 'tool_call_start', id: 'a', name: 'save' }, { type: 'tool_call_end', id: 'a', input: {} }, { type: 'finish', reason: 'tool_use' }], [{ type: 'text', delta: 'Saved.' }, { type: 'finish', reason: 'end' }]], seen);
    const result = await runTurn({ sessionId, repo, adapter, model, system: [], tools: [{ name: 'save', description: 'save', inputSchema: { type: 'object' }, readOnly: false, run }], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(500) });
    expect(result.error).toBeNull();
    expect(seen).toHaveLength(2);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('waits the provider\'s Retry-After, and half a second first when it asked for nothing', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const seen: ChatRequest[] = [];
      const limited: StreamEvent = { type: 'finish', reason: 'error', error: { code: 'provider_busy', message: 'Rate limit exceeded', retryable: true, retryAfterMs: 2000 } };
      const plain: StreamEvent = { type: 'finish', reason: 'error', error: { code: 'provider_busy', message: 'Rate limit exceeded', retryable: true } };
      const done: StreamEvent[] = [{ type: 'text', delta: 'ok' }, { type: 'finish', reason: 'end' }];
      const pending = runTurn({ sessionId, repo, adapter: scripted([[limited], [plain], done], seen), model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(500) });
      await vi.advanceTimersByTimeAsync(1500);
      expect(seen).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1500);
      expect(seen).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(seen).toHaveLength(3);
      expect((await pending).error).toBeNull();
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
  });

  it('plans the waits: quick for a busy provider, long for an outage, none for a limit that lasts the day', () => {
    const busy = { code: 'provider_busy', message: 'x', retryable: true };
    expect(retryWaitMs(busy, 1, 0)).toBe(500);
    expect(retryWaitMs(busy, 1, 1)).toBe(750);
    expect(BUSY_RETRY_DELAYS_MS.slice(0, 3)).toEqual([500, 1000, 2000]);
    expect(BUSY_RETRY_DELAYS_MS).toHaveLength(NETWORK_RETRY_DELAYS_MS.length);
    expect(retryWaitMs(busy, BUSY_RETRY_DELAYS_MS.length + 1)).toBeNull();
    expect(retryWaitMs({ code: 'provider_offline', message: 'x', retryable: true }, 1, 0.9)).toBe(5000);
    expect(retryWaitMs({ ...busy, retryAfterMs: 7000 }, 5, 0)).toBe(7000);
    expect(retryWaitMs({ ...busy, retryAfterMs: 3_600_000 }, 1)).toBeNull();
  });

  it('says so after a minute without output from the model, and drops the notice with the next output', async () => {
    vi.useFakeTimers();
    try {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const quiet: ProviderAdapter = {
        type: 'openai-compatible',
        listModels: async () => [],
        health: async () => ({ ok: true, latencyMs: 1, warnings: [] }),
        async *stream() {
          yield { type: 'text', delta: 'Let me write that' };
          await gate;
          yield { type: 'text', delta: ' file.' };
          yield { type: 'finish', reason: 'end' };
        },
      };
      const events: RunEvent[] = [];
      const phases = () => events.flatMap((e) => (e.type === 'phase' ? [e.phase] : []));
      const pending = runTurn({ sessionId, repo, adapter: quiet, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: (event) => events.push(event), prepare: history(500) });
      await vi.advanceTimersByTimeAsync(50_000);
      expect(phases()).toEqual([]);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(phases()).toEqual(['quiet']);
      // Said once, not on every check.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(phases()).toEqual(['quiet']);
      release();
      const result = await pending;
      expect(phases()).toEqual(['quiet', null]);
      expect(result.error).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('discards incomplete tool calls on reconnect and executes the successful call only once', async () => {
    vi.useFakeTimers();
    try {
      const seen: ChatRequest[] = [];
      const run = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'saved' }] }));
      const adapter = scripted([
        [{ type: 'text', delta: 'incomplete' }, { type: 'tool_call_start', id: 'broken', name: 'save' }, { type: 'finish', reason: 'error', error: { code: 'provider_offline', message: 'reset', retryable: true } }],
        [{ type: 'tool_call_start', id: 'good', name: 'save' }, { type: 'tool_call_end', id: 'good', input: {} }, { type: 'finish', reason: 'tool_use' }],
        [{ type: 'text', delta: 'done' }, { type: 'finish', reason: 'end' }],
      ], seen);
      const pending = runTurn({ sessionId, repo, adapter, model, system: [], tools: [{ name: 'save', description: 'save', inputSchema: { type: 'object' }, readOnly: false, run }], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(500) });
      await vi.runAllTimersAsync();
      expect((await pending).error).toBeNull();
      expect(run).toHaveBeenCalledTimes(1);
      const stored = (await repo.branch(sessionId)).messages;
      expect(JSON.stringify(stored)).not.toContain('incomplete');
      expect(JSON.stringify(stored)).not.toContain('broken');
    } finally { vi.useRealTimers(); }
  });

  it('stops immediately during a reconnect wait without showing a provider error', async () => {
    const controller = new AbortController();
    const seen: ChatRequest[] = [];
    const adapter = scripted([[{ type: 'finish', reason: 'error', error: { code: 'provider_offline', message: 'offline', retryable: true } }]], seen);
    const result = await runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: controller.signal, emit: (event) => { if (event.type === 'phase' && event.phase === 'retrying') controller.abort(); }, prepare: history(500) });
    expect(result.stopReason).toBe('aborted');
    expect(result.error).toBeNull();
    expect(seen).toHaveLength(1);
  });

  it('replaces revised browser text in the live reply and stored message without duplication', async () => {
    const seen: ChatRequest[] = [];
    const events: RunEvent[] = [];
    const adapter = scripted([[
      { type: 'text', delta: 'A **cool' },
      { type: 'text_snapshot', text: 'A cool homelab' },
      { type: 'text', delta: '.' },
      { type: 'finish', reason: 'end' },
    ]], seen);
    const result = await runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: event => events.push(event), prepare: history(500) });
    expect(result.error).toBeNull();
    expect((await repo.branch(sessionId)).messages.at(-1)!.parts).toEqual([{ type: 'text', text: 'A cool homelab.' }]);
    expect(events.some(event => event.type === 'part' && event.index === 0 && event.part.type === 'text' && event.part.text === 'A cool homelab')).toBe(true);
    expect(seen).toHaveLength(1);
  });

  it('streams, executes a tool call, then continues to a final answer', async () => {
    const seen: ChatRequest[] = [];
    const events: RunEvent[] = [];
    const adapter = scripted(
      [
        [
          { type: 'thinking', delta: 'plan' },
          { type: 'text', delta: 'Creating it.' },
          { type: 'tool_call_start', id: 'c1', name: 'artifact' },
          { type: 'tool_call_delta', id: 'c1', json: '{"command":"create"' },
          { type: 'tool_call_end', id: 'c1', input: { command: 'create', identifier: 'page', type: 'html', title: 'Page', content: '<p>x</p>' } },
          { type: 'usage', usage: { input: 10, output: 5 } },
          { type: 'finish', reason: 'tool_use' },
        ],
        [
          { type: 'text', delta: 'Done' },
          { type: 'text', delta: '!' },
          { type: 'finish', reason: 'end' },
        ],
      ],
      seen,
    );
    const result = await runTurn({
      sessionId,
      repo,
      adapter,
      model,
      system: [{ text: 'sys' }],
      tools: [describeTool(createArtifactTool(new ArtifactRepo(db)), { tier: 'compact', mode: 'chat', has: () => false })],
      effort: null,
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
      prepare: history(500),
    });
    expect(result.stopReason).toBe('end');
    const { messages } = await repo.branch(sessionId);
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(messages[1]!.parts.map((p) => p.type)).toEqual(['thinking', 'text', 'tool_call']);
    expect(messages[2]!.parts[0]).toMatchObject({ type: 'tool_result', callId: 'c1' });
    expect(messages[3]!.parts).toEqual([{ type: 'text', text: 'Done!' }]);
    // The second request includes the tool result as history.
    expect(seen[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(events.some((e) => e.type === 'artifact')).toBe(true);
    expect(seen[0]!.contextLength).toBe(8000);
  });

  it('rejects tool input that fails the schema and feeds the error back', async () => {
    const seen: ChatRequest[] = [];
    const adapter = scripted(
      [
        [
          { type: 'tool_call_start', id: 'c1', name: 'artifact' },
          { type: 'tool_call_end', id: 'c1', input: { command: 'explode' } },
          { type: 'finish', reason: 'tool_use' },
        ],
        [{ type: 'text', delta: 'ok' }, { type: 'finish', reason: 'end' }],
      ],
      seen,
    );
    await runTurn({ sessionId, repo, adapter, model, system: [], tools: [describeTool(createArtifactTool(new ArtifactRepo(db)), { tier: 'compact', mode: 'chat', has: () => false })], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(100) });
    const tool = (await repo.branch(sessionId)).messages[2]!;
    expect(tool.parts[0]).toMatchObject({ type: 'tool_result', isError: true });
  });

  it('parses an array or object argument the model sent as JSON text', async () => {
    // nemotron-3.5 sent AskUser's `questions` as a string and got "/questions must be array".
    const ran: unknown[] = [];
    const ask = {
      name: 'AskUser',
      description: 'Ask',
      inputSchema: { type: 'object', properties: { questions: { type: 'array', items: { type: 'object' } }, note: { type: 'string' } }, required: ['questions'], additionalProperties: false },
      readOnly: true,
      run: async (input: unknown) => (ran.push(input), { content: [{ type: 'text' as const, text: 'answered' }] }),
    };
    const sentArgs = { questions: '[{"question": "Which?", "options": []}]', note: '[not parsed: a string property]' };
    const adapter = scripted(
      [
        [{ type: 'tool_call_start', id: 'c1', name: 'AskUser' }, { type: 'tool_call_end', id: 'c1', input: sentArgs }, { type: 'finish', reason: 'tool_use' }],
        [{ type: 'tool_call_start', id: 'c2', name: 'AskUser' }, { type: 'tool_call_end', id: 'c2', input: { questions: 'not json' } }, { type: 'finish', reason: 'tool_use' }],
        [{ type: 'text', delta: 'ok' }, { type: 'finish', reason: 'end' }],
      ],
      [],
    );
    await runTurn({ sessionId, repo, adapter, model, system: [], tools: [ask], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(100) });
    expect(ran).toEqual([{ questions: [{ question: 'Which?', options: [] }], note: '[not parsed: a string property]' }]);
    const { messages } = await repo.branch(sessionId);
    // The stored call stays as sent; text that isn't JSON still fails validation.
    expect(messages[1]!.parts[0]).toMatchObject({ type: 'tool_call', input: sentArgs });
    expect(messages[4]!.parts[0]).toMatchObject({ type: 'tool_result', isError: true, content: [{ text: 'Invalid input for AskUser: /questions must be array' }] });
  });

  it("reports the server's phase until the first output and clears it then, or when the reply fails or is stopped", async () => {
    const run = async (steps: StreamEvent[], opts: { abortOn?: 'phase' | 'retry'; throws?: boolean } = {}) => {
      const controller = new AbortController();
      const events: RunEvent[] = [];
      const adapter = opts.throws
        ? { ...scripted([], []), async *stream(): AsyncGenerator<StreamEvent> { yield { type: 'phase', phase: 'loading' }; throw new Error('socket hang up'); } }
        : scripted([steps], []);
      await runTurn({
        sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: controller.signal, prepare: history(100),
        emit: (e) => {
          events.push(e);
          if (e.type === 'phase' && ((opts.abortOn === 'phase' && e.phase) || (opts.abortOn === 'retry' && e.phase === 'retrying'))) controller.abort();
        },
      });
      // What happened around each phase change, by event type.
      return events.filter((e) => e.type !== 'message').map((e) => (e.type === 'phase' ? `phase:${e.phase}` : e.type));
    };

    expect(await run([{ type: 'phase', phase: 'loading' }, { type: 'text', delta: 'Hi' }, { type: 'text', delta: '!' }, { type: 'finish', reason: 'end' }]))
      .toEqual(['phase:loading', 'phase:null', 'part', 'delta', 'delta', 'done']);
    expect(await run([{ type: 'phase', phase: 'reading' }, { type: 'thinking', delta: 'Hm' }, { type: 'text', delta: 'Ok' }, { type: 'finish', reason: 'end' }]))
      .toEqual(['phase:reading', 'phase:null', 'part', 'delta', 'part', 'delta', 'done']);
    // An error before any output, a stop and a failed request clear it too, before the reply ends.
    expect(await run([{ type: 'phase', phase: 'loading' }, { type: 'finish', reason: 'error', error: { code: 'provider_offline', message: 'gone', retryable: true } }], { abortOn: 'retry' }))
      .toEqual(['phase:loading', 'phase:null', 'phase:retrying', 'phase:null', 'done']);
    expect(await run([{ type: 'phase', phase: 'reading' }, { type: 'text', delta: 'never' }], { abortOn: 'phase' })).toEqual(['phase:reading', 'phase:null', 'done']);
    expect(await run([], { throws: true, abortOn: 'retry' })).toEqual(['phase:loading', 'phase:null', 'phase:retrying', 'phase:null', 'done']);
    // Providers that report no phase send none.
    expect(await run([{ type: 'text', delta: 'Hi' }, { type: 'finish', reason: 'end' }])).toEqual(['part', 'delta', 'done']);
  });

  it('persists partial output when aborted', async () => {
    const controller = new AbortController();
    const adapter = scripted([[{ type: 'text', delta: 'partial' }, { type: 'text', delta: ' more' }, { type: 'finish', reason: 'end' }]], []);
    const result = await runTurn({
      sessionId,
      repo,
      adapter,
      model,
      system: [],
      tools: [],
      effort: null,
      signal: controller.signal,
      emit: (e) => {
        if (e.type === 'delta') controller.abort();
      },
      prepare: history(100),
    });
    expect(result.stopReason).toBe('aborted');
    const last = (await repo.branch(sessionId)).messages.at(-1)!;
    expect(last.parts).toEqual([{ type: 'text', text: 'partial' }]);
    expect(last.stopReason).toBe('aborted');
  });

  it("asks again, up to twice, when the server couldn't parse the model's reply and nothing arrived", async () => {
    const seen: ChatRequest[] = [];
    const events: RunEvent[] = [];
    const malformed: StreamEvent[] = [
      { type: 'finish', reason: 'error', error: { code: 'model_output_invalid', message: "The model's reply didn't follow its own format", retryable: true } },
    ];
    const adapter = scripted([malformed, malformed, [{ type: 'text', delta: 'Third time' }, { type: 'usage', usage: { input: 9, output: 2 } }, { type: 'finish', reason: 'end' }], malformed, malformed, malformed], seen);
    const result = await runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: (e) => events.push(e), prepare: history(100) });
    expect(result).toMatchObject({ stopReason: 'end', error: null });
    expect(seen).toHaveLength(3);
    const { messages } = await repo.branch(sessionId);
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[1]).toMatchObject({ parts: [{ type: 'text', text: 'Third time' }], error: null, usage: { input: 9, output: 2 } });
    expect(events.filter((e) => e.type === 'done')).toHaveLength(1);

    // Three failures in a row end the turn with the error.
    const again = await runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(100) });
    expect(again.error?.code).toBe('model_output_invalid');
    expect(seen).toHaveLength(6);
  });

  it('does not repeat a malformed reply once part of it streamed', async () => {
    const seen: ChatRequest[] = [];
    const adapter = scripted(
      [[{ type: 'text', delta: 'Half' }, { type: 'finish', reason: 'error', error: { code: 'model_output_invalid', message: 'bad format', retryable: true } }]],
      seen,
    );
    const result = await runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(100) });
    expect(result.error?.code).toBe('model_output_invalid');
    expect(seen).toHaveLength(1);
  });

  it('retries a request the provider rejects as too long into the same message, once', async () => {
    const seen: ChatRequest[] = [];
    const events: RunEvent[] = [];
    const overflow: StreamEvent[] = [{ type: 'finish', reason: 'error', error: { code: 'context_overflow', message: 'prompt is too long', retryable: false } }];
    const adapter = scripted([overflow, [{ type: 'text', delta: 'Fits now' }, { type: 'finish', reason: 'end' }], overflow, overflow], seen);
    let recovered = 0;
    const result = await runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: (e) => events.push(e), prepare: history(100), recoverOverflow: () => recovered++ });
    expect(result.stopReason).toBe('end');
    expect(recovered).toBe(1);
    const { messages } = await repo.branch(sessionId);
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[1]!.parts).toEqual([{ type: 'text', text: 'Fits now' }]);
    // The retry streams into the message the first attempt opened, which never ended with the error.
    const opened = events.filter((e) => e.type === 'message').map((e) => (e.type === 'message' ? e.message.id : ''));
    expect(new Set(opened)).toEqual(new Set([messages[1]!.id]));
    expect(events.filter((e) => e.type === 'done')).toHaveLength(1);
    expect(seen[1]!.messages.map((m) => m.role)).toEqual(['user']);

    // A second rejection ends the turn with the error.
    const again = await runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(100), recoverOverflow: () => recovered++ });
    expect(again.error?.code).toBe('context_overflow');
    expect(recovered).toBe(2);
  });
});

describe('a call written out as the reply', () => {
  const tools = [
    { name: 'Read', inputSchema: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] } },
    { name: 'artifact', inputSchema: { type: 'object', properties: { command: { type: 'string' }, content: { type: 'string' } }, required: ['command'] } },
  ];
  const text = (t: string): Part[] => [{ type: 'text', text: t }];

  it('is made when the reply is exactly one call to a tool the session has', () => {
    const plain = callWrittenAsText(text('Read {"file_path": "src/app.ts"}'), tools);
    expect(plain?.call).toMatchObject({ type: 'tool_call', name: 'Read', input: { file_path: 'src/app.ts' } });
    expect(callWrittenAsText(text('Read[CALL_7f3a]{"file_path":"a.md"}'), tools)?.call).toMatchObject({ name: 'Read', input: { file_path: 'a.md' } });
    expect(callWrittenAsText(text('```json\nartifact {"command":"create","content":"<h1>Hi</h1>"}\n```'), tools)?.call).toMatchObject({ name: 'artifact' });
    // Thinking beside it doesn't count as something said.
    expect(callWrittenAsText([{ type: 'thinking', text: 'hm' }, ...text('Read {"file_path":"x"}')], tools)?.index).toBe(1);
  });

  it('is left as text when anything else is said, the tool is unknown or the input does not fit', () => {
    expect(callWrittenAsText(text('I will read it: Read {"file_path": "a"}'), tools)).toBeNull();
    expect(callWrittenAsText(text('Read {"file_path": "a"} and then I will summarize'), tools)).toBeNull();
    expect(callWrittenAsText(text('Delete {"file_path": "a"}'), tools)).toBeNull();
    expect(callWrittenAsText(text('Read {"path": "a"}'), tools)).toBeNull();
    expect(callWrittenAsText(text('Read {not json}'), tools)).toBeNull();
    expect(callWrittenAsText([...text('Read {"file_path":"a"}'), ...text('second')], tools)).toBeNull();
  });

  describe('output limit', () => {
    const cut = (events: StreamEvent[] = []): StreamEvent[] => [...events, { type: 'finish', reason: 'max_tokens' }];
    const run = (adapter: ProviderAdapter, onOutputCut?: () => Promise<void>) =>
      runTurn({ sessionId, repo, adapter, model, system: [], tools: [], effort: null, signal: new AbortController().signal, emit: () => {}, prepare: history(500), ...(onOutputCut ? { onOutputCut } : {}) });

    it('stops with an error when the reply was cut off twice with nothing but thinking', async () => {
      const seen: ChatRequest[] = [];
      const onOutputCut = vi.fn(async () => {});
      const adapter = scripted([cut([{ type: 'thinking', delta: 'hmm' }]), cut([{ type: 'thinking', delta: 'hmm' }]), cut([{ type: 'text', delta: 'never asked for' }])], seen);
      const result = await run(adapter, onOutputCut);
      expect(result.stopReason).toBe('error');
      expect(result.error?.code).toBe('empty_output');
      expect(seen).toHaveLength(2);
      expect(onOutputCut).toHaveBeenCalledTimes(1);
    });

    it('stops at once when there is no way to continue', async () => {
      const seen: ChatRequest[] = [];
      const result = await run(scripted([cut()], seen));
      expect(result.error?.code).toBe('empty_output');
      expect(seen).toHaveLength(1);
    });

    it('still continues once after a cut-off reply that wrote something, and carries on from there', async () => {
      const seen: ChatRequest[] = [];
      const onOutputCut = vi.fn(async () => {});
      const adapter = scripted([cut([{ type: 'text', delta: 'part one' }]), [{ type: 'text', delta: ' and two' }, { type: 'finish', reason: 'end' }]], seen);
      const result = await run(adapter, onOutputCut);
      expect(result.stopReason).toBe('end');
      expect(result.error).toBeNull();
      expect(seen).toHaveLength(2);
      expect(onOutputCut).toHaveBeenCalledTimes(1);
    });
  });
});

describe('a call written out inside a reply', () => {
  const tools = [
    { name: 'inline_visual', inputSchema: { type: 'object', properties: { title: { type: 'string' }, html: { type: 'string' }, description: { type: 'string' } }, required: ['title', 'html', 'description'] } },
  ];
  const visual = '{"title":"Sun angle","html":"<div style=\\"color:red\\">{curly} \\"quoted\\"</div>","description":"Drag the sun."}';

  it('is made, with the prose before and after it kept around the call', () => {
    const found = callInsideText([{ type: 'text', text: `Rayleigh scattering.\n\nTry moving the Sun toward the horizon below.\n\n functions.inline_visual ${visual}\n\nViolet is absorbed too.` }], tools);
    expect(found?.parts.map((p) => p.type)).toEqual(['text', 'tool_call', 'text']);
    expect(found?.parts[0]).toMatchObject({ text: 'Rayleigh scattering.\n\nTry moving the Sun toward the horizon below.' });
    expect(found?.parts[1]).toMatchObject({ name: 'inline_visual', input: { title: 'Sun angle', html: '<div style="color:red">{curly} "quoted"</div>' } });
    expect(found?.parts[2]).toMatchObject({ text: 'Violet is absorbed too.' });
    expect(callInsideText([{ type: 'text', text: `Here it is:\nto=functions.inline_visual\n${visual}` }], tools)?.parts.map((p) => p.type)).toEqual(['text', 'tool_call']);
  });

  it('is left as text without the functions. form, for an unknown tool, or with input that does not fit', () => {
    expect(callInsideText([{ type: 'text', text: `Call it like this: inline_visual ${visual}` }], tools)).toBeNull();
    expect(callInsideText([{ type: 'text', text: `functions.delete_all ${visual}` }], tools)).toBeNull();
    expect(callInsideText([{ type: 'text', text: 'functions.inline_visual {"title":"x"}' }], tools)).toBeNull();
    expect(callInsideText([{ type: 'text', text: 'functions.inline_visual {"title":"x", "html": "<b>' }], tools)).toBeNull();
  });
});

describe('a reply\'s timing', () => {
  it('counts the first output and the writing speed from there', () => {
    const u = timedUsage({ input: 1000, output: 200 }, { started: 0, firstAt: 2000, endedAt: 6000, sawThinking: false });
    expect(u).toMatchObject({ durationMs: 6000, firstTokenMs: 2000, tokensPerSecond: 50 });
  });
  it('leaves out reasoning the provider kept hidden, and keeps a speed the provider gave', () => {
    expect(timedUsage({ input: 1, output: 300, reasoning: 100 }, { started: 0, firstAt: 1000, endedAt: 5000, sawThinking: false }).tokensPerSecond).toBe(50);
    expect(timedUsage({ input: 1, output: 300, reasoning: 100 }, { started: 0, firstAt: 1000, endedAt: 4000, sawThinking: true }).tokensPerSecond).toBe(100);
    expect(timedUsage({ input: 1, output: 300, tokensPerSecond: 42 }, { started: 0, firstAt: 1000, endedAt: 4000, sawThinking: false }).tokensPerSecond).toBe(42);
  });
  it('gives no speed to a reply that came in one piece or had no output', () => {
    expect(timedUsage({ input: 1, output: 300 }, { started: 0, firstAt: 1000, endedAt: 1100, sawThinking: false }).tokensPerSecond).toBeUndefined();
    expect(timedUsage({ input: 1, output: 0 }, { started: 0, firstAt: null, endedAt: 900, sawThinking: false })).toEqual({ input: 1, output: 0, durationMs: 900 });
  });
});
