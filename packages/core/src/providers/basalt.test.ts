import { describe, expect, it } from 'vitest';
import { chatRequest, collect, deps, fakeFetch, finishOf, jsonResponse, providerInstance, sse, streamResponse, textOf, thinkingOf, usageOf } from './__fixtures__/harness.ts';
import { basaltEffort, createBasaltAdapter } from './basalt.ts';
import { detectLocalServers } from './local-servers.ts';

const instance = providerInstance('basalt', 'http://localhost:8080/v1');

/** A row as Basalt 0.11.0 sends it (recorded 2026-12-23, trimmed). */
const row = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  id,
  object: 'model',
  owned_by: 'basalt',
  status: { value: status },
  meta: { n_ctx: 1048576 },
  architecture: { input_modalities: ['text'], output_modalities: ['text'] },
  reasoning: { supported_efforts: ['xhigh', 'high', 'low', 'none'], default_effort: 'high' },
  context_length: 1048576,
  ...extra,
});
const MODELS = {
  object: 'list',
  data: [
    row('qwen4', 'loaded'),
    row('gemma', 'unloaded', { context_length: 8192, meta: { n_ctx: 8192 }, architecture: { input_modalities: ['text', 'image'] }, reasoning: { supported_efforts: ['high', 'none'] } }),
    // Not checked yet: the config's context alone.
    { id: 'plain', status: { value: 'starting' } },
  ],
};
const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({ data: { object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] } });
const REPLY = sse(
  [
    chunk({ reasoning_content: 'Easy.' }),
    chunk({ content: '4' }),
    chunk({}, 'stop'),
    { data: { choices: [], usage: { prompt_tokens: 30, completion_tokens: 12, prompt_tokens_details: { cached_tokens: 10 }, completion_tokens_details: { reasoning_tokens: 5 } } } },
  ],
  true,
);

describe('Basalt adapter', () => {
  it('lists every configured model with the context, vision and effort levels the server reports', async () => {
    const { fetch, calls } = fakeFetch({ 'GET /v1/models': () => jsonResponse(MODELS) });
    const models = await createBasaltAdapter(instance, deps(fetch)).listModels();
    expect(calls.map((c) => c.url)).toEqual(['http://localhost:8080/v1/models']);
    expect(models.map((m) => [m.modelId, m.contextLength, m.capabilities.vision, m.capabilities.reasoning, m.effortLevels, m.source])).toEqual([
      ['qwen4', 1048576, false, 'effort', ['low', 'high', 'xhigh'], 'detected'],
      ['gemma', 8192, true, 'toggle', undefined, 'detected'],
      ['plain', 32768, false, 'none', undefined, 'default'],
    ]);
  });

  it('asks for the nearest level the model has, and turns thinking off with none', () => {
    const qwen = { levels: ['low', 'high', 'xhigh'] as const, canBeOff: true };
    const ask = (effort: Parameters<typeof basaltEffort>[1]) => basaltEffort({ levels: [...qwen.levels], canBeOff: true }, effort);
    expect([ask('low'), ask('medium'), ask('max'), ask('ultracode'), ask(null)]).toEqual(['low', 'low', 'xhigh', 'xhigh', 'none']);
    expect(basaltEffort({ levels: ['high'], canBeOff: false }, null)).toBeUndefined();
    expect(basaltEffort(undefined, 'high')).toBeUndefined();
  });

  it('streams a reply, and says when the model has to be loaded first', async () => {
    const { fetch, calls } = fakeFetch({ 'GET /v1/models': () => jsonResponse(MODELS), 'POST /v1/chat/completions': () => streamResponse(REPLY) });
    const adapter = createBasaltAdapter(instance, deps(fetch));
    const events = await collect(adapter.stream(chatRequest({ model: 'qwen4', effort: 'high' })));
    expect(events[0]).toEqual({ type: 'phase', phase: 'reading' });
    expect(thinkingOf(events)).toBe('Easy.');
    expect(textOf(events)).toBe('4');
    expect(usageOf(events)).toEqual({ input: 20, cacheRead: 10, output: 12, reasoning: 5 });
    expect(finishOf(events).reason).toBe('end');
    expect(calls.at(-1)!.body).toMatchObject({ model: 'qwen4', reasoning_effort: 'high' });

    const swapped = await collect(adapter.stream(chatRequest({ model: 'gemma' })));
    expect(swapped[0]).toEqual({ type: 'phase', phase: 'loading' });
    expect(calls.at(-1)!.body).toMatchObject({ model: 'gemma', reasoning_effort: 'none' });
  });

  it('reports its slots, and the models it holds at once', async () => {
    const health = { status: 'ok', service: 'basalt', loaded_models: ['qwen4', 'gemma'] };
    const { fetch } = fakeFetch({ 'GET /props': () => jsonResponse({ total_slots: 4 }), 'GET /health': () => jsonResponse(health) });
    expect(await createBasaltAdapter(instance, deps(fetch)).serverLimits!()).toEqual({ parallel: 4, modelsAtOnce: 2 });
  });

  it('is told apart from llama-server on the same port', async () => {
    const answer = (body: unknown, status = 200) => async (url: string) => {
      if (url === 'http://localhost:8080/health') return Response.json(body, { status });
      throw new TypeError('fetch failed');
    };
    const types = async (body: unknown, status?: number) => (await detectLocalServers(answer(body, status))).map((s) => s.type);
    expect(await types({ status: 'ok', service: 'basalt', model: 'qwen4' })).toEqual(['basalt']);
    expect(await types({ status: 'starting', service: 'basalt' }, 503)).toEqual(['basalt']);
    expect(await types({ status: 'ok' })).toEqual(['llamacpp']);
  });
});
