/**
 * Radiance (https://codeberg.org/StillDeadcode/radiance), a local engine for AMD GPUs. Chat streaming is the
 * OpenAI-compatible core. `/v1/models` lists every model of its config, loaded or not, with its context and what it
 * can do; a request that names another one makes Radiance load it. Its engine settings are fixed in its config when it
 * starts, so Atelier only reads them.
 */
import { Effort } from '@atelier/protocol';
import { clampEffort, DEFAULT_CONTEXT, listedModel, providerEffort } from './catalog.ts';
import { bearer, jsonHeaders, probe, requestJson } from './http.ts';
import { streamChatCompletions, toChatCompletionsMessages, type ChatCompletionsConfig } from './openai-compatible.ts';
import type { AdapterDeps, ChatRequest, ListedModel, ProviderAdapter, ProviderInstance, StreamEvent } from './types.ts';
import { arr, num, rec, rootUrl, str, strings } from './util.ts';

const LEVELS = Effort.options.filter((e) => e !== 'ultracode');
/** How long a reply may be held up to learn whether its model has to be loaded first. */
const STATUS_TIMEOUT_MS = 1_000;

interface Row {
  id: string;
  name: string;
  /** Undefined: the server doesn't say. */
  loaded?: boolean;
  /** Stands for whichever model of a pool answers: not a model that is loaded itself. */
  virtual: boolean;
  contextLength?: number;
  vision: boolean;
  tools: boolean;
  /** Undefined: not known before the model was loaded once. Off is always possible. */
  thinks?: boolean;
  /** The effort levels the model's template tells apart; empty where it knows only on and off. */
  levels: Effort[];
}

export function parseRows(json: unknown): Row[] {
  const cards = arr(rec(json).data).map(rec);
  const byId = new Map(cards.map((card) => [str(card.id), card]));
  return cards.flatMap((card) => {
    const id = str(card.id);
    if (!id) return [];
    const parent = str(card.parent);
    // Another name for a model already in the list. An adapter (`model:adapter`) has a parent too, but no state.
    if (parent && card.state !== undefined) return [];
    const base = (parent ? byId.get(parent) : undefined) ?? {};
    const caps = rec(card.capabilities ?? base.capabilities);
    // Models for speech, pictures, embeddings.
    if (caps.chat === false) return [];
    const state = str(card.state ?? base.state);
    const contextLength = num(card.max_model_len) ?? num(base.max_model_len);
    const efforts = strings(caps.reasoning_efforts);
    return [{
      id,
      name: str(rec(card.metadata).display_name) ?? id,
      ...(state ? { loaded: state === 'resident' } : {}),
      virtual: card.virtual === true,
      ...(contextLength ? { contextLength } : {}),
      vision: caps.image === true,
      tools: caps.tools !== false,
      ...(typeof caps.reasoning === 'boolean' ? { thinks: caps.reasoning } : {}),
      levels: LEVELS.filter((level) => efforts.includes(level)),
    }];
  });
}

/** What a request says about thinking; nothing where the server doesn't say that the model thinks. */
export function radianceThinking(row: Pick<Row, 'thinks' | 'levels'> | undefined, effort: ChatRequest['effort']): { reasoning_effort?: string; enable_thinking?: boolean } {
  if (!row?.thinks) return { reasoning_effort: undefined };
  if (!effort) return { reasoning_effort: 'none' };
  if (row.levels.length === 0) return { reasoning_effort: undefined, enable_thinking: true };
  return { reasoning_effort: clampEffort(providerEffort(effort), row.levels, LEVELS) };
}

export function createRadianceAdapter(instance: ProviderInstance, deps: AdapterDeps): ProviderAdapter {
  const headers = (): Record<string, string> => jsonHeaders(instance, bearer(instance));
  const url = (path: string): string => rootUrl(instance.baseUrl, path);
  const get = (path: string, signal?: AbortSignal): Promise<unknown> =>
    requestJson(deps, instance, url(path), { headers: headers(), ...(signal ? { signal } : {}) });
  /** What each model takes, learned when the models were listed. */
  let known = new Map<string, Row>();
  const rows = async (signal?: AbortSignal): Promise<Row[]> => {
    const list = parseRows(await get('/v1/models', signal));
    known = new Map(list.map((row) => [row.id, row]));
    return list;
  };
  const config: ChatCompletionsConfig = {
    instance,
    deps,
    url: url('/v1/chat/completions'),
    headers,
    extraBody: (request) => radianceThinking(known.get(request.model), request.effort),
  };

  async function* stream(request: ChatRequest): AsyncGenerator<StreamEvent> {
    const list = await rows(AbortSignal.any([request.signal, AbortSignal.timeout(STATUS_TIMEOUT_MS)])).catch(() => null);
    yield { type: 'phase', phase: list?.find((r) => r.id === request.model)?.loaded === false ? 'loading' : 'reading' };
    yield* streamChatCompletions(config, request);
  }

  return {
    type: instance.type,

    async listModels(signal) {
      return (await rows(signal)).map((row): ListedModel => {
        const contextLength = row.contextLength ?? DEFAULT_CONTEXT;
        // One level and off is a switch.
        const reasoning = !row.thinks ? 'none' : row.levels.length < 2 ? 'toggle' : 'effort';
        return listedModel(instance, row.id, {
          displayName: row.name,
          contextLength,
          maxOutput: Math.min(contextLength, DEFAULT_CONTEXT),
          capabilities: { tools: row.tools ? 'native' : 'prompted', vision: row.vision, pdf: false, reasoning, caching: false },
          ...(reasoning === 'effort' ? { effortLevels: row.levels } : {}),
          source: row.contextLength ? 'detected' : 'default',
        });
      });
    },

    health(signal) {
      return probe(deps, instance, url('/v1/models'), headers(), signal);
    },

    stream,

    async serverLimits(signal) {
      // `/props` loads the model it is asked about, so only one that is loaded is asked.
      const loaded = (await rows(signal).catch(() => [])).filter((row) => row.loaded && !row.virtual && !row.id.includes(':'));
      if (!loaded[0]) return {};
      const slots = num(rec(await get(`/props?model=${encodeURIComponent(loaded[0].id)}`, signal).catch(() => null)).total_slots);
      return slots ? { parallel: slots, modelsAtOnce: loaded.length } : {};
    },

    async countTokens(request) {
      const json = await requestJson(deps, instance, url('/v1/chat/completions/input_tokens'), {
        method: 'POST',
        headers: headers(),
        body: {
          model: request.model,
          messages: await toChatCompletionsMessages(request, deps, instance.type),
          ...(request.tools?.length ? { tools: request.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
        },
        ...(request.signal ? { signal: request.signal } : {}),
      });
      const tokens = num(rec(json).input_tokens);
      if (tokens === undefined) throw new Error('Radiance gave no token count');
      return tokens;
    },
  };
}
