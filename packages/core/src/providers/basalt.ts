/**
 * Basalt (https://github.com/jesdga95/basalt), a local engine for NVIDIA Blackwell GPUs. Chat streaming is the
 * OpenAI-compatible core. `/v1/models` lists every model of its config, loaded or not, with its context, inputs and
 * effort levels; a request that names another one makes Basalt swap to it. Context size, KV format and the like are
 * fixed in Basalt's config when it starts, so Atelier only reads them.
 */
import { Effort } from '@atelier/protocol';
import { clampEffort, DEFAULT_CONTEXT, listedModel, providerEffort } from './catalog.ts';
import { bearer, jsonHeaders, probe, requestJson } from './http.ts';
import { flattenPrompt, MESSAGE_OVERHEAD } from './llamacpp.ts';
import { streamChatCompletions, type ChatCompletionsConfig } from './openai-compatible.ts';
import type { AdapterDeps, ChatRequest, ListedModel, ProviderAdapter, ProviderInstance, StreamEvent } from './types.ts';
import { arr, num, rec, rootUrl, str, strings } from './util.ts';

const LEVELS = Effort.options.filter((e) => e !== 'ultracode');
/** How long a reply may be held up to learn whether its model has to be loaded first. */
const STATUS_TIMEOUT_MS = 1_000;

interface Row {
  id: string;
  loaded: boolean;
  contextLength?: number;
  vision: boolean;
  /** The effort levels the model's template tells apart, and whether its thinking can be off. */
  levels: Effort[];
  canBeOff: boolean;
}

export function parseRows(json: unknown): Row[] {
  return arr(rec(json).data).flatMap((raw) => {
    const row = rec(raw);
    const id = str(row.id);
    if (!id) return [];
    const efforts = strings(rec(row.reasoning).supported_efforts);
    const contextLength = num(row.context_length) ?? num(rec(row.meta).n_ctx);
    return [{
      id,
      loaded: str(rec(row.status).value) === 'loaded',
      ...(contextLength ? { contextLength } : {}),
      vision: strings(rec(row.architecture).input_modalities).includes('image'),
      levels: LEVELS.filter((level) => efforts.includes(level)),
      canBeOff: efforts.includes('none'),
    }];
  });
}

/** `reasoning_effort` for this request; undefined leaves it to the server's default. */
export function basaltEffort(row: Pick<Row, 'levels' | 'canBeOff'> | undefined, effort: ChatRequest['effort']): string | undefined {
  if (!row || row.levels.length === 0) return undefined;
  if (!effort) return row.canBeOff ? 'none' : undefined;
  return clampEffort(providerEffort(effort), row.levels, LEVELS);
}

export function createBasaltAdapter(instance: ProviderInstance, deps: AdapterDeps): ProviderAdapter {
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
    extraBody: (request) => ({ reasoning_effort: basaltEffort(known.get(request.model), request.effort) }),
  };

  async function* stream(request: ChatRequest): AsyncGenerator<StreamEvent> {
    const list = await rows(AbortSignal.any([request.signal, AbortSignal.timeout(STATUS_TIMEOUT_MS)])).catch(() => null);
    const row = list?.find((r) => r.id === request.model);
    yield { type: 'phase', phase: row && !row.loaded ? 'loading' : 'reading' };
    yield* streamChatCompletions(config, request);
  }

  return {
    type: instance.type,

    async listModels(signal) {
      return (await rows(signal)).map((row): ListedModel => {
        const contextLength = row.contextLength ?? DEFAULT_CONTEXT;
        // One level and off is a switch.
        const reasoning = row.levels.length === 0 ? 'none' : row.levels.length === 1 && row.canBeOff ? 'toggle' : 'effort';
        return listedModel(instance, row.id, {
          displayName: row.id,
          contextLength,
          maxOutput: Math.min(contextLength, DEFAULT_CONTEXT),
          capabilities: { tools: 'native', vision: row.vision, pdf: false, reasoning, caching: false },
          ...(reasoning === 'effort' ? { effortLevels: row.levels } : {}),
          source: row.contextLength ? 'detected' : 'default',
        });
      });
    },

    health(signal) {
      // The model list, not `/health`: that one answers without the key.
      return probe(deps, instance, url('/v1/models'), headers(), signal);
    },

    stream,

    async serverLimits(signal) {
      // With several models allowed at once, `/health` names the loaded ones.
      const [props, health] = await Promise.all([get('/props', signal).catch(() => null), get('/health', signal).catch(() => null)]);
      const slots = num(rec(props).total_slots);
      return slots ? { parallel: slots, modelsAtOnce: Math.max(1, arr(rec(health).loaded_models).length) } : {};
    },

    async countTokens(request) {
      const json = await requestJson(deps, instance, url('/tokenize'), {
        method: 'POST',
        headers: headers(),
        body: { model: request.model, content: flattenPrompt(request) },
        ...(request.signal ? { signal: request.signal } : {}),
      });
      return arr(rec(json).tokens).length + request.messages.length * MESSAGE_OVERHEAD;
    },
  };
}
