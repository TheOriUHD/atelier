import { describe, expect, it } from 'vitest';
import { chatRequest, collect, deps, fakeFetch, finishOf, jsonResponse, providerInstance, sse, streamResponse, textOf, thinkingOf, usageOf } from './__fixtures__/harness.ts';
import { detectLocalServers } from './local-servers.ts';
import { createRadianceAdapter, radianceSchema, radianceThinking } from './radiance.ts';

const instance = providerInstance('radiance', 'http://localhost:8000/v1');

/** Written after Radiance's source (core/server/front.cpp, admin.cpp), not recorded from a server. */
const card = (id: string, state: string, capabilities: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
  id,
  object: 'model',
  owned_by: 'radiance',
  state,
  ...(capabilities ? { capabilities: { chat: true, tools: true, reasoning: false, image: false, reasoning_efforts: null, ...capabilities } } : {}),
  ...extra,
});
const levels = card('qwen4', 'resident', { reasoning: true, reasoning_efforts: ['none', 'minimal', 'low', 'medium', 'high'] }, { max_model_len: 262144, metadata: { display_name: 'Qwen 4' } });
const MODELS = {
  object: 'list',
  data: [
    levels,
    { ...levels, id: 'default', parent: 'qwen4' },
    { id: 'qwen4:legal', object: 'model', owned_by: 'radiance', parent: 'qwen4' },
    card('gemma', 'cold', { reasoning: true, image: true, tools: false }, { max_model_len: 8192 }),
    card('new', 'cold', null),
    card('pool', 'resident', { reasoning: false }, { max_model_len: 32768, virtual: true, pool: ['qwen4', 'gemma'], routes_to: 'qwen4' }),
    card('whisper', 'cold', { chat: false }),
  ],
};
const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({ data: { object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] } });
const REPLY = sse(
  [chunk({ reasoning_content: 'Easy.' }), chunk({ content: '4' }), chunk({}, 'stop'), { data: { choices: [], usage: { prompt_tokens: 30, completion_tokens: 12, prompt_tokens_details: { cached_tokens: 10 } } } }],
  true,
);

describe('Radiance adapter', () => {
  it('lists the chat models once each, loaded or not, with what the server says they can do', async () => {
    const { fetch, calls } = fakeFetch({ 'GET /v1/models': () => jsonResponse(MODELS) });
    const models = await createRadianceAdapter(instance, deps(fetch)).listModels();
    expect(calls.map((c) => c.url)).toEqual(['http://localhost:8000/v1/models']);
    expect(models.map((m) => [m.modelId, m.displayName, m.contextLength, m.capabilities.vision, m.capabilities.tools, m.capabilities.reasoning, m.effortLevels])).toEqual([
      ['qwen4', 'Qwen 4', 262144, false, 'native', 'effort', ['low', 'medium', 'high']],
      ['qwen4:legal', 'qwen4:legal', 262144, false, 'native', 'effort', ['low', 'medium', 'high']],
      ['gemma', 'gemma', 8192, true, 'prompted', 'toggle', undefined],
      ['new', 'new', 32768, false, 'native', 'none', undefined],
      ['pool', 'pool', 32768, false, 'native', 'none', undefined],
    ]);
  });

  it('asks for a level the model has, a switch, or nothing', () => {
    const leveled = { thinks: true, levels: ['low' as const, 'high' as const] };
    expect(radianceThinking(leveled, 'medium')).toEqual({ reasoning_effort: 'low' });
    expect(radianceThinking(leveled, 'ultracode')).toEqual({ reasoning_effort: 'high' });
    expect(radianceThinking(leveled, null)).toEqual({ reasoning_effort: 'none' });
    expect(radianceThinking({ thinks: true, levels: [] }, 'high')).toEqual({ enable_thinking: true });
    expect(radianceThinking({ thinks: false, levels: [] }, 'high')).toEqual({});
    expect(radianceThinking(undefined, null)).toEqual({});
  });

  it('streams a reply, and says when the model has to be loaded first', async () => {
    const { fetch, calls } = fakeFetch({ 'GET /v1/models': () => jsonResponse(MODELS), 'POST /v1/chat/completions': () => streamResponse(REPLY) });
    const adapter = createRadianceAdapter(instance, deps(fetch));
    const events = await collect(adapter.stream(chatRequest({ model: 'qwen4', effort: 'high' })));
    expect(events[0]).toEqual({ type: 'phase', phase: 'reading' });
    expect(thinkingOf(events)).toBe('Easy.');
    expect(textOf(events)).toBe('4');
    expect(usageOf(events)).toEqual({ input: 20, cacheRead: 10, output: 12 });
    expect(finishOf(events).reason).toBe('end');
    expect(calls.at(-1)!.body).toMatchObject({ model: 'qwen4', reasoning_effort: 'high' });

    const cold = await collect(adapter.stream(chatRequest({ model: 'gemma', effort: 'high' })));
    expect(cold[0]).toEqual({ type: 'phase', phase: 'loading' });
    expect(calls.at(-1)!.body).toMatchObject({ model: 'gemma', enable_thinking: true });
    expect(calls.at(-1)!.body).not.toHaveProperty('reasoning_effort');
  });

  it('leaves out of tools what Radiance refuses a whole request for', async () => {
    expect(
      radianceSchema({
        type: 'object',
        properties: {
          names: { type: 'array', items: { type: 'string' }, maxItems: 3, uniqueItems: true },
          uniqueItems: { type: 'boolean', default: { uniqueItems: true } },
          any: true,
          list: { type: 'array', items: true },
          pair: { type: 'array', prefixItems: [{ type: 'string' }], items: false },
          either: { anyOf: [true, { type: 'string', uniqueItems: true }] },
          odd: { type: 'file', description: 'A file' },
          some: { type: ['string', 'any'] },
          known: { $ref: '#/$defs/known' },
          self: { $ref: '#' },
          lost: { $ref: '#/$defs/lost', description: 'Kept' },
          far: { $ref: 'https://example.com/x.json' },
        },
        $defs: { known: { type: 'array', uniqueItems: true } },
        required: ['names'],
        additionalProperties: false,
      }),
    ).toEqual({
      type: 'object',
      properties: {
        names: { type: 'array', items: { type: 'string' }, maxItems: 3 },
        uniqueItems: { type: 'boolean', default: { uniqueItems: true } },
        any: {},
        list: { type: 'array' },
        pair: { type: 'array', prefixItems: [{ type: 'string' }] },
        either: { anyOf: [{}, { type: 'string' }] },
        odd: { description: 'A file' },
        some: { type: ['string'] },
        known: { $ref: '#/$defs/known' },
        self: { type: 'object' },
        lost: { description: 'Kept' },
        far: {},
      },
      $defs: { known: { type: 'array' } },
      required: ['names'],
      additionalProperties: false,
    });

    const { fetch, calls } = fakeFetch({ 'GET /v1/models': () => jsonResponse(MODELS), 'POST /v1/chat/completions': () => streamResponse(REPLY), 'POST /v1/chat/completions/input_tokens': () => jsonResponse({ input_tokens: 42 }) });
    const adapter = createRadianceAdapter(instance, deps(fetch));
    const request = chatRequest({ model: 'qwen4', tools: [{ name: 't', description: 'd', inputSchema: { type: 'object', properties: { a: { type: 'array', uniqueItems: true } } } }] });
    await collect(adapter.stream(request));
    await adapter.countTokens!(request);
    const sent = calls.filter((call) => call.url.includes('/chat/completions'));
    expect(sent).toHaveLength(2);
    for (const call of sent) expect(JSON.stringify(call.body)).not.toContain('uniqueItems');
  });

  it('asks only a loaded model for its slots, as asking loads it', async () => {
    const { fetch, calls } = fakeFetch({ 'GET /v1/models': () => jsonResponse(MODELS), 'GET /props': () => jsonResponse({ total_slots: 8 }) });
    expect(await createRadianceAdapter(instance, deps(fetch)).serverLimits!()).toEqual({ parallel: 8, modelsAtOnce: 1 });
    expect(calls.at(-1)!.url).toBe('http://localhost:8000/props?model=qwen4');
    const cold = fakeFetch({ 'GET /v1/models': () => jsonResponse({ data: [card('gemma', 'cold', {})] }) });
    expect(await createRadianceAdapter(instance, deps(cold.fetch)).serverLimits!()).toEqual({});
    expect(cold.calls).toHaveLength(1);
  });

  it('counts tokens on the server', async () => {
    const { fetch, calls } = fakeFetch({ 'POST /v1/chat/completions/input_tokens': () => jsonResponse({ input_tokens: 42 }) });
    expect(await createRadianceAdapter(instance, deps(fetch)).countTokens!(chatRequest({ model: 'qwen4' }))).toBe(42);
    expect(calls[0]!.body).toMatchObject({ model: 'qwen4' });
  });

  it('is found on its port, and vLLM there is not taken for it', async () => {
    const types = async (owner: string) =>
      (await detectLocalServers(async (url) => {
        if (url === 'http://localhost:8000/v1/models') return Response.json({ object: 'list', data: [{ id: 'm', owned_by: owner }] });
        throw new TypeError('fetch failed');
      })).map((s) => s.type);
    expect(await types('radiance')).toEqual(['radiance']);
    expect(await types('vllm')).toEqual([]);
  });
});
