import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { devices, modelCache, users } from '../store/schema.ts';
import { openDatabase, type Db } from '../store/db.ts';
import { NodeWorkspaceFs } from '../fs/workspace-fs.ts';
import { SettingsService } from '../settings/settings-service.ts';
import { AesGcmCipher, SecretStore } from '../secrets/secret-store.ts';
import { ModelHiddenError, ModelUnavailableError } from '../agent/chat-service.ts';
import { PersonalProviderRepo, type PersonalAccess } from './personal.ts';
import { ProviderRegistry } from './registry.ts';
import type { AdapterDeps, ProviderAdapter, ProviderInstance } from './types.ts';

let dir: string;
let db: Db;
let settings: SettingsService;
let secrets: SecretStore;
const instances: ProviderInstance[] = [];
const requests: import('./types.ts').ChatRequest[] = [];

const factory = (instance: ProviderInstance): ProviderAdapter => {
  instances.push(instance);
  return {
    type: instance.type,
    health: async () => ({ ok: true, latencyMs: 12, version: '1.0', warnings: [] }),
    listModels: async () => [
      {
        ref: `${instance.id}/small`,
        providerId: instance.id,
        modelId: 'small',
        displayName: 'Small',
        contextLength: 8192,
        maxOutput: 2048,
        capabilities: { tools: 'native', vision: false, pdf: false, reasoning: 'none', caching: false },
        tier: 'compact',
        source: 'detected',
      },
    ],
    stream: async function* (req) {
      requests.push(req);
      yield { type: 'finish' as const, reason: 'end' as const };
    },
  };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'atelier-reg-'));
  db = openDatabase(':memory:');
  settings = new SettingsService(new NodeWorkspaceFs(), dir);
  await settings.load();
  secrets = new SecretStore(db, new AesGcmCipher(Buffer.alloc(32, 3)));
  instances.length = 0;
});
afterEach(async () => {
  db.$client.close();
  await rm(dir, { recursive: true, force: true });
});

const offline = async (): Promise<Response> => {
  throw new TypeError('fetch failed');
};

function registry(env: Record<string, string> = {}, fetch: (url: string) => Promise<Response> = offline) {
  return new ProviderRegistry({ db, settings, secrets, env, createAdapter: factory, adapterDeps: { fetch, readBlob: async () => new Uint8Array() } });
}

describe('ProviderRegistry', () => {
  it('keeps OpenRouter discovery out of the picker until curated, preserving favorites and defaults', async () => {
    const r = registry();
    await r.save({ id: 'router', type: 'openai-compatible', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', headers: {}, enabled: true });
    expect((await r.listModels())[0]?.hidden).toBe(true);
    expect(await r.firstAvailable()).toBeUndefined();
    await settings.set('global', ['models', 'overrides', 'router/small', 'hidden'], false);
    expect(await r.firstAvailable()).toBe('router/small');
    await r.refresh();
    expect((await r.resolve('router/small')).info.hidden).toBe(false);
    await settings.reset('global', ['models', 'overrides', 'router/small']);
    await settings.set('global', ['models', 'overrides', 'router/small', 'favorite'], true);
    expect((await r.listModels())[0]?.hidden).toBe(false);
    await settings.set('global', ['models', 'overrides', 'router/small', 'hidden'], true);
    expect((await r.listModels())[0]?.hidden).toBe(true);
    await settings.reset('global', ['models', 'overrides', 'router/small']);
    await settings.set('global', ['models', 'defaults', 'chat'], 'router/small');
    expect((await r.listModels())[0]?.hidden).toBe(false);
  });
  it('resolves a hidden model for admins and for work that names no account, and refuses everyone else by name', async () => {
    const admins = new Set(['ada']);
    const r = new ProviderRegistry({ db, settings, secrets, env: {}, createAdapter: factory, adapterDeps: { fetch: offline, readBlob: async () => new Uint8Array() }, isAdmin: async (id) => (id === 'gone' ? Promise.reject(new Error('No such account')) : admins.has(id)) });
    await r.save({ id: 'p', type: 'ollama', name: 'P', baseUrl: 'http://localhost:11434', headers: {}, enabled: true });
    await settings.set('global', ['models', 'overrides', 'p/small', 'hidden'], true);
    expect((await r.listModels())[0]?.hidden).toBe(true);
    await expect(r.resolve('p/small', 'bob')).rejects.toBeInstanceOf(ModelHiddenError);
    await expect(r.resolve('p/small', 'bob')).rejects.toThrow(`There's no model "p/small".`);
    // A model that was never discovered is hidden by its override just the same.
    await settings.set('global', ['models', 'overrides', 'p/unlisted', 'hidden'], true);
    await expect(r.resolve('p/unlisted', 'bob')).rejects.toBeInstanceOf(ModelHiddenError);
    await expect(r.assertVisible('p/small', 'bob')).rejects.toBeInstanceOf(ModelHiddenError);
    // A removed account is no admin.
    await expect(r.resolve('p/small', 'gone')).rejects.toBeInstanceOf(ModelHiddenError);
    expect((await r.resolve('p/small', 'ada')).info.ref).toBe('p/small');
    expect((await r.resolve('p/small')).info.ref).toBe('p/small');
    expect((await r.resolve('p/small', null)).info.ref).toBe('p/small');
    await expect(r.assertVisible('p/small', 'ada')).resolves.toBeUndefined();
    // A visible model is not affected.
    await settings.set('global', ['models', 'overrides', 'p/small', 'hidden'], false);
    expect((await r.resolve('p/small', 'bob')).info.ref).toBe('p/small');
  });
  it('saves a provider with its key in the secret store, never in settings', async () => {
    const r = registry();
    await r.save({ id: 'anthropic', type: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com/', apiKey: 'sk-secret-9999', headers: {}, enabled: true });
    const file = await readFile(join(dir, 'settings.json'), 'utf8');
    expect(file).not.toContain('sk-secret');
    expect(file).toContain('${secret:provider-anthropic}');
    expect(instances.at(-1)?.apiKey).toBe('sk-secret-9999');
    expect(instances.at(-1)?.baseUrl).toBe('https://api.anthropic.com');
    expect(r.statusList()[0]).toMatchObject({ providerId: 'anthropic', ok: true, modelCount: 1 });
  });

  it('recalculates cached context offline while preserving a separate explicit request override', async () => {
    await settings.set('global', ['providers'], [{ id: 'gpu', type: 'ollama', name: 'GPU', baseUrl: 'http://localhost:11434', enabled: true, headers: {}, vramGiB: 16 }]);
    const cached = (await factory({ id: 'gpu', type: 'ollama', name: 'GPU', baseUrl: 'http://localhost:11434', headers: {} }).listModels())[0]!;
    await db.insert(modelCache).values({ providerId: 'gpu', modelId: 'small', discoveredAt: Date.now(), info: { ...cached, contextLength: 8192,
      contextEstimate: { modelBytes: 8 * 1024 ** 3, metadata: { trainedContext: 131072, layers: 32, kvHeads: 8, keyLength: 128, valueLength: 128 } },
    } });
    const r = registry();
    expect((await r.listModels())[0]).toMatchObject({ contextLength: 57600, calculatedContextLength: 57600 });
    await settings.set('global', ['providers', 0, 'vramGiB'], 24);
    expect((await r.listModels())[0]?.calculatedContextLength).toBe(119808);
    await settings.set('global', ['models', 'overrides', 'gpu/small', 'contextLength'], 65536);
    expect((await r.resolve('gpu/small')).info).toMatchObject({ contextLength: 65536, calculatedContextLength: 119808 });
  });

  it('says where each model\u2019s context calculation stands, in words, only where a memory budget is set', async () => {
    const GiB = 1024 ** 3;
    await settings.set('global', ['providers'], [
      { id: 'gpu', type: 'ollama', name: 'GPU', baseUrl: 'http://localhost:11434', enabled: true, headers: {}, vramGiB: 16 },
      { id: 'cpp', type: 'llamacpp', name: 'llama.cpp', baseUrl: 'http://localhost:8080', enabled: true, headers: {}, vramGiB: 16 },
      { id: 'free', type: 'ollama', name: 'Free', baseUrl: 'http://localhost:11435', enabled: true, headers: {} },
    ]);
    const base = (await factory({ id: 'gpu', type: 'ollama', name: 'GPU', baseUrl: 'http://localhost:11434', headers: {} }).listModels())[0]!;
    const metadata = { trainedContext: 131072, layers: 32, kvHeads: 8, keyLength: 128, valueLength: 128 };
    const row = (providerId: string, modelId: string, extra: object) =>
      db.insert(modelCache).values({ providerId, modelId, discoveredAt: Date.now(), info: { ...base, ref: `${providerId}/${modelId}`, providerId, modelId, ...extra } });
    await row('gpu', 'fits', { contextEstimate: { modelBytes: 8 * GiB, metadata } });
    await row('gpu', 'huge', { contextEstimate: { modelBytes: 40 * GiB, metadata } });
    await row('gpu', 'table', { contextEstimate: { modelBytes: 40 * GiB, hostBytes: 32 * GiB, metadata } });
    await row('gpu', 'strange', { contextUnsized: { reason: 'architecture', architecture: 'mamba9' } });
    await row('gpu', 'nosize', { contextUnsized: { reason: 'size', architecture: 'llama' } });
    await row('gpu', 'noshow', { contextUnsized: { reason: 'metadata' } });
    await row('gpu', 'old', {});
    await row('cpp', 'local', {});
    await row('free', 'plain', { contextEstimate: { modelBytes: 8 * GiB, metadata } });
    const byRef = Object.fromEntries((await registry().listModels()).map((m) => [m.ref, m]));
    expect(byRef['gpu/fits']).toMatchObject({ calculatedContextLength: 57600, calculation: { state: 'calculated' } });
    // A table the server keeps in system memory is not weighed against the budget, and the model says so.
    expect(byRef['gpu/table']).toMatchObject({ calculatedContextLength: 57600, calculation: { state: 'calculated', detail: '34.4 GB of its 42.9 GB is a lookup table the server keeps in system memory, so 8.6 GB count against the memory budget.' } });
    expect(byRef['gpu/fits']!.calculation).toEqual({ state: 'calculated' });
    expect(byRef['gpu/huge']!.calculatedContextLength).toBeUndefined();
    expect(byRef['gpu/huge']!.calculation).toEqual({ state: 'too-large', detail: expect.stringMatching(/^Its weights are 42\.9 GB, which leaves too little of the 17\.2 GB memory budget for a usable context\./) });
    expect(byRef['gpu/strange']!.calculation).toEqual({ state: 'unsupported', detail: expect.stringContaining('mamba9 architecture') });
    expect(byRef['gpu/nosize']!.calculation).toMatchObject({ state: 'unknown-size' });
    expect(byRef['gpu/noshow']!.calculation).toMatchObject({ state: 'unsupported', detail: expect.stringContaining('metadata') });
    expect(byRef['gpu/old']!.calculation).toMatchObject({ state: 'pending', detail: expect.stringContaining('Calculate context') });
    expect(byRef['cpp/local']!.calculation).toMatchObject({ state: 'not-applicable' });
    // No budget, nothing to say (and nothing calculated).
    expect(byRef['free/plain']!.calculation).toBeUndefined();
    expect(byRef['free/plain']!.calculatedContextLength).toBeUndefined();
  });

  describe('calculate one model', () => {
    const GiB = 1024 ** 3;
    const metadata = { trainedContext: 131072, layers: 32, kvHeads: 8, keyLength: 128, valueLength: 128 };
    /** An Ollama-like adapter whose `refreshModel` reads one model's (changing) size, counting what it was asked. */
    function oneModel(withRefreshModel: boolean) {
      const asked = { refreshModel: [] as string[], listModels: 0 };
      let bytes = 8 * GiB;
      const make = (instance: ProviderInstance): ProviderAdapter => {
        const adapter = factory(instance);
        return {
          ...adapter,
          listModels: async () => {
            asked.listModels += 1;
            const [small] = await factory(instance).listModels();
            return [{ ...small!, contextEstimate: { modelBytes: bytes, metadata } }];
          },
          ...(withRefreshModel
            ? {
                refreshModel: async (id: string) => {
                  asked.refreshModel.push(id);
                  if (id !== 'small') return null;
                  const [small] = await factory(instance).listModels();
                  return { ...small!, contextEstimate: { modelBytes: bytes, metadata } };
                },
              }
            : {}),
        };
      };
      return { asked, grow: (to: number) => (bytes = to), r: new ProviderRegistry({ db, settings, secrets, env: {}, createAdapter: make, adapterDeps: { fetch: offline, readBlob: async () => new Uint8Array() } }) };
    }
    const provider = { id: 'gpu', type: 'ollama' as const, name: 'GPU', baseUrl: 'http://localhost:11434', enabled: true, headers: {}, vramGiB: 16 };

    it('reads just that model again, stores it and tells the models changed', async () => {
      const { r, asked, grow } = oneModel(true);
      await r.save(provider);
      expect((await r.listModels())[0]).toMatchObject({ calculatedContextLength: 57600 });
      grow(12 * GiB);
      const changed = vi.fn();
      r.on('models', changed);
      const before = asked.listModels;
      const model = await r.calculate('gpu/small');
      expect(model).toMatchObject({ ref: 'gpu/small', calculation: { state: 'calculated' } });
      expect(model.calculatedContextLength).toBeLessThan(57600);
      expect(asked).toMatchObject({ refreshModel: ['small'], listModels: before });
      expect(changed).toHaveBeenCalled();
      expect((await r.listModels())[0]?.calculatedContextLength).toBe(model.calculatedContextLength);
      grow(40 * GiB);
      expect((await r.calculate('gpu/small')).calculation).toMatchObject({ state: 'too-large' });
    });

    it('asks the provider for all its models when its adapter can\u2019t ask for one, and refuses what isn\u2019t there', async () => {
      const { r, asked } = oneModel(false);
      await r.save(provider);
      const before = asked.listModels;
      expect(await r.calculate('gpu/small')).toMatchObject({ calculation: { state: 'calculated' } });
      expect(asked.listModels).toBe(before + 1);
      await expect(r.calculate('gpu/missing')).rejects.toBeInstanceOf(ModelUnavailableError);
      await expect(r.calculate('nowhere/small')).rejects.toBeInstanceOf(ModelUnavailableError);
      const one = oneModel(true);
      await one.r.save(provider);
      await expect(one.r.calculate('gpu/gone')).rejects.toThrow('no longer lists gone');
    });

    it('turns a server that can\u2019t be reached into a message', async () => {
      const { r } = oneModel(true);
      await r.save(provider);
      const failing = new ProviderRegistry({
        db, settings, secrets, env: {}, adapterDeps: { fetch: offline, readBlob: async () => new Uint8Array() },
        createAdapter: (instance) => ({ ...factory(instance), refreshModel: async () => { throw new TypeError('Cannot reach http://localhost:11434.'); } }),
      });
      await failing.refresh();
      await expect(failing.calculate('gpu/small')).rejects.toThrow('Cannot reach http://localhost:11434.');
    });
  });

  it('round-trips memory and concurrency budgets through test, save and settings edits, preserving model overrides', async () => {
    const r = registry();
    const draft = { id: 'gpu', type: 'ollama' as const, name: 'GPU', baseUrl: 'http://localhost:11434', headers: {}, enabled: true, vramGiB: 24.5, parallelRequests: 2, modelsAtOnce: 3 };
    await r.test(draft);
    expect(instances.at(-1)).toMatchObject({ vramGiB: 24.5, parallelRequests: 2, modelsAtOnce: 3 });
    const changed = vi.fn();
    r.on('models', changed);
    await r.save(draft);
    expect(changed).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ ref: 'gpu/small' })]));
    expect(settings.effective.providers[0]).toMatchObject({ vramGiB: 24.5 });
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).providers[0].vramGiB).toBe(24.5);
    await settings.set('global', ['models', 'overrides', 'gpu/small', 'contextLength'], 65536);
    expect((await r.resolve('gpu/small')).info.contextLength).toBe(65536);
    await settings.set('global', ['providers', 0, 'vramGiB'], 48);
    await r.syncWithSettings();
    expect(instances.at(-1)?.vramGiB).toBe(48);
    expect((await r.resolve('gpu/small')).info.contextLength).toBe(65536);
    await r.save({ ...draft, vramGiB: undefined });
    expect(settings.effective.providers[0]?.vramGiB).toBeUndefined();
    expect(instances.at(-1)?.vramGiB).toBeUndefined();
  });

  it('resolves a model during its discovery with what discovery finds, not the fallback', async () => {
    await settings.set('global', ['providers'], [{ id: 'local', type: 'ollama', name: 'Local', baseUrl: 'http://localhost:11434', headers: {}, enabled: true }]);
    const r = registry();
    const syncing = r.syncWithSettings();
    const { info } = await r.resolve('local/small');
    expect(info).toMatchObject({ source: 'detected', contextLength: 8192, maxOutput: 2048 });
    await syncing;
  });

  it('lists discovered models with overrides applied and resolves them', async () => {
    const r = registry();
    await r.save({ id: 'local', type: 'ollama', name: 'Local', baseUrl: 'http://localhost:11434', headers: {}, enabled: true });
    await settings.set('global', ['models', 'overrides', 'local/small'], { displayName: 'Tiny', contextLength: 4096, favorite: true });
    const [m] = await r.listModels();
    expect(m).toMatchObject({ ref: 'local/small', displayName: 'Tiny', contextLength: 4096, favorite: true, source: 'override' });
    const resolved = await r.resolve('local/small');
    expect(resolved.info.contextLength).toBe(4096);
    expect(await r.firstAvailable()).toBe('local/small');
  });

  it('lists a model added by id for its provider until it is removed, and through refreshes', async () => {
    const r = registry();
    await r.save({ id: 'local', type: 'openai-compatible', name: 'Local', baseUrl: 'http://localhost:1234/v1', headers: {}, enabled: true });
    await settings.set('global', ['models', 'overrides', 'local/glm-5.3-flash-free'], { manual: true });
    await settings.set('global', ['models', 'overrides', 'gone/extra'], { manual: true });
    const added = (await r.listModels()).find((m) => m.modelId === 'glm-5.3-flash-free');
    expect(added).toMatchObject({ ref: 'local/glm-5.3-flash-free', providerId: 'local', manual: true, source: 'default', contextLength: 32_768, tier: 'full', hidden: false });
    expect((await r.listModels()).map((m) => m.ref)).toEqual(['local/glm-5.3-flash-free', 'local/small']);

    await r.refresh('local');
    expect((await r.listModels()).map((m) => m.ref)).toContain('local/glm-5.3-flash-free');
    expect((await r.resolve('local/glm-5.3-flash-free')).info.modelId).toBe('glm-5.3-flash-free');

    await settings.set('global', ['models', 'overrides', 'local/small', 'manual'], true);
    expect((await r.listModels()).find((m) => m.ref === 'local/small')).toMatchObject({ source: 'detected' });
    expect((await r.listModels()).find((m) => m.ref === 'local/small')?.manual).toBeUndefined();

    await settings.reset('global', ['models', 'overrides', 'local/glm-5.3-flash-free']);
    expect((await r.listModels()).map((m) => m.ref)).toEqual(['local/small']);
  });

  it('uses a rotated key on the next request', async () => {
    const r = registry();
    await r.save({ id: 'x', type: 'openai', name: 'X', baseUrl: 'https://api.openai.com', apiKey: 'old-key', headers: {}, enabled: true });
    const before = (await r.resolve('x/small')).adapter;
    expect((await r.resolve('x/small')).adapter).toBe(before);
    await secrets.set({ id: 'provider-x', label: 'X', kind: 'api_key', value: 'new-key' });
    expect((await r.resolve('x/small')).adapter).not.toBe(before);
    expect(instances.at(-1)?.apiKey).toBe('new-key');
  });

  it('removes a provider together with its secret and cached models', async () => {
    const r = registry();
    await r.save({ id: 'x', type: 'openai', name: 'X', baseUrl: 'https://api.openai.com', apiKey: 'k', headers: {}, enabled: true });
    await r.remove('x');
    expect(await secrets.has('provider-x')).toBe(false);
    expect(await r.listModels()).toEqual([]);
    await expect(r.resolve('x/small')).rejects.toThrow(/not configured/);
  });

  it('wraps models marked "prompted" so tools travel in the prompt instead of the API', async () => {
    const r = registry();
    await r.save({ id: 'local', type: 'ollama', name: 'Local', baseUrl: 'http://localhost:11434', headers: {}, enabled: true });
    await settings.set('global', ['models', 'overrides', 'local/small', 'toolCalling'], 'prompted');
    const { adapter } = await r.resolve('local/small');
    const tool = { name: 'artifact', description: 'Make an artifact', inputSchema: { type: 'object', properties: {} } };
    for await (const _ of adapter.stream({ model: 'small', system: [{ text: 'base' }], messages: [], tools: [tool], maxOutputTokens: 100, signal: new AbortController().signal })) void _;
    expect(requests.at(-1)!.tools ?? []).toEqual([]);
    expect(requests.at(-1)!.system.map((b) => b.text).join('\n')).toContain('artifact');
    expect((await r.resolve('local/small')).adapter).toBe(adapter);
  });

  it('picks up providers added outside the app and does not re-probe after its own save', async () => {
    const r = registry();
    const models: string[][] = [];
    r.on('models', (list: { ref: string }[]) => models.push(list.map((m) => m.ref)));
    settings.on('change', () => void r.syncWithSettings());

    await settings.set('global', ['providers'], [{ id: 'hand', type: 'ollama', name: 'Hand-edited', baseUrl: 'http://127.0.0.1:11500' }]);
    await r.syncWithSettings();
    expect(models.at(-1)).toEqual(['hand/small']);

    const probes = instances.length;
    await r.save({ id: 'second', type: 'ollama', name: 'Second', baseUrl: 'http://127.0.0.1:11501', headers: {}, enabled: true });
    await r.syncWithSettings();
    expect(instances.length - probes).toBe(1);
  });

  it('sizes each server’s queue from settings, else from what it reports, else from where it runs', async () => {
    const r = new ProviderRegistry({
      db,
      settings,
      secrets,
      env: {},
      // The llama.cpp server says it has 4 slots.
      createAdapter: (instance) => ({ ...factory(instance), ...(instance.type === 'llamacpp' ? { serverLimits: async () => ({ parallel: 4, modelsAtOnce: 1 }) } : {}) }),
      adapterDeps: { fetch: offline, readBlob: async () => new Uint8Array() },
    });
    await r.save({ id: 'ollama', type: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:11434', headers: {}, enabled: true });
    await r.save({ id: 'llama', type: 'llamacpp', name: 'llama.cpp', baseUrl: 'http://gpu-box:8080', headers: {}, enabled: true });
    await r.save({ id: 'claude', type: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'k', headers: {}, enabled: true });
    expect(r.statusList().map((s) => [s.providerId, s.queue])).toEqual([
      ['ollama', { parallel: 1, modelsAtOnce: 1 }],
      ['llama', { parallel: 4, modelsAtOnce: 1 }],
      ['claude', { parallel: 16, modelsAtOnce: null }],
    ]);
    await r.save({ id: 'ollama', type: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:11434', headers: {}, enabled: true, parallelRequests: 2, modelsAtOnce: 3 });
    expect(r.statusList()[0]?.queue).toEqual({ parallel: 2, modelsAtOnce: 3 });
    expect(settings.effective.providers[0]).toMatchObject({ parallelRequests: 2, modelsAtOnce: 3 });
  });

  it('keeps helper work on the loaded model when the server holds one model at a time', async () => {
    const r = registry();
    await r.save({ id: 'gpu', type: 'ollama', name: 'GPU', baseUrl: 'http://localhost:11434', headers: {}, enabled: true });
    await r.save({ id: 'gpu-alias', type: 'openai-compatible', name: 'Same GPU', baseUrl: 'http://LOCALHOST:11434/', headers: {}, enabled: true });
    await r.save({ id: 'cloud', type: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'k', headers: {}, enabled: true });
    // Same server, one model at a time: stay on the conversation's model, even through another provider entry.
    expect(r.avoidSwap('gpu/qwen3:8b', 'gpu/qwen3:32b')).toBe('gpu/qwen3:32b');
    expect(r.avoidSwap('gpu-alias/qwen3:8b', 'gpu/qwen3:32b')).toBe('gpu/qwen3:32b');
    // Another server, or one with room for both: the model asked for.
    expect(r.avoidSwap('cloud/claude-haiku-5-5', 'gpu/qwen3:32b')).toBe('cloud/claude-haiku-5-5');
    expect(r.avoidSwap('gpu/qwen3:8b', 'cloud/claude-opus-5-5')).toBe('gpu/qwen3:8b');
    await r.save({ id: 'gpu', type: 'ollama', name: 'GPU', baseUrl: 'http://localhost:11434', headers: {}, enabled: true, modelsAtOnce: 2 });
    expect(r.avoidSwap('gpu/qwen3:8b', 'gpu/qwen3:32b')).toBe('gpu/qwen3:8b');
  });

  it('says which server gave no answer in time, in the test and in the provider’s status', async () => {
    // Every check's time runs out at once; the server never answers.
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')));
    const r = new ProviderRegistry({
      db,
      settings,
      secrets,
      env: {},
      createAdapter: (instance) => ({
        ...factory(instance),
        health: async (signal) => {
          throw signal!.reason;
        },
      }),
      adapterDeps: { fetch: offline, readBlob: async () => new Uint8Array() },
    });
    try {
      const draft = { id: 'lan', type: 'ollama' as const, name: 'LAN', baseUrl: 'http://192.168.1.50:11434', headers: {}, enabled: true };
      const message = 'No answer from 192.168.1.50:11434 within 6 seconds. Check that the server is running and that this computer can reach it (firewall, address, port).';
      expect((await r.test(draft)).status).toMatchObject({ ok: false, error: message });
      await r.save(draft);
      expect(r.statusList()[0]).toMatchObject({ ok: false, error: message });
      // Health checks wait 6 seconds, not 15.
      expect(timeout.mock.calls).toEqual([[6_000], [6_000]]);
    } finally {
      timeout.mockRestore();
    }
  });

  it('detects local servers only when they answer with their own API shape', async () => {
    const r = registry({}, async (url) => {
      if (url === 'http://localhost:11434/api/version') return Response.json({ version: '0.12.3' });
      // Some unrelated web app on llama.cpp's default port.
      if (url === 'http://localhost:8080/health') return new Response('<!doctype html><title>HomeHub</title>', { headers: { 'content-type': 'text/html' } });
      throw new TypeError('fetch failed');
    });
    expect(await r.detect()).toEqual([{ type: 'ollama', baseUrl: 'http://localhost:11434', label: 'Ollama', via: 'port' }]);
  });

  it('accepts a llama.cpp server that is still loading its model', async () => {
    const r = registry({}, async (url) =>
      url === 'http://localhost:8080/health' ? Response.json({ error: { code: 503, message: 'Loading model' } }, { status: 503 }) : offline(),
    );
    expect((await r.detect()).map((d) => d.type)).toEqual(['llamacpp']);
  });

  it('suggests providers from environment keys without exposing them', async () => {
    const r = registry({ ANTHROPIC_API_KEY: 'sk-env' });
    const found = await r.detect();
    const env = found.find((f) => f.via === 'env');
    expect(env).toMatchObject({ type: 'anthropic', envVar: 'ANTHROPIC_API_KEY' });
    expect(JSON.stringify(found)).not.toContain('sk-env');
  });
});

describe('looking at providers again, unasked', () => {
  const listed = (providerId: string, modelId: string): import('./types.ts').ListedModel => ({
    ref: `${providerId}/${modelId}`,
    providerId,
    modelId,
    displayName: modelId,
    contextLength: 8192,
    maxOutput: 2048,
    capabilities: { tools: 'native', vision: false, pdf: false, reasoning: 'none', caching: false },
    tier: 'compact',
    source: 'detected',
  });
  /** A server that can be switched off and given models, counting what it is asked. */
  function server(options: { stamp?: boolean } = {}) {
    const state = { up: true, models: ['small'], health: 0, lists: 0 };
    const create = (instance: ProviderInstance): ProviderAdapter => ({
      type: instance.type,
      health: async () => {
        state.health++;
        if (!state.up) throw new TypeError('fetch failed');
        return { ok: true, latencyMs: 3, warnings: [] };
      },
      listModels: async () => {
        state.lists++;
        return state.models.map((m) => listed(instance.id, m));
      },
      ...(options.stamp ? { modelsStamp: async () => state.models.join(',') } : {}),
      stream: async function* () {
        yield { type: 'finish' as const, reason: 'end' as const };
      },
    });
    const r = new ProviderRegistry({ db, settings, secrets, env: {}, createAdapter: create, adapterDeps: { fetch: offline, readBlob: async () => new Uint8Array() } });
    return { r, state };
  }
  const OLLAMA = { id: 'pc', type: 'ollama' as const, name: 'Ollama PC', baseUrl: 'http://192.168.20.236:11434', headers: {}, enabled: true };

  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }));
  afterEach(() => void vi.useRealTimers());

  it('takes a provider that stops answering out of the list of usable models, and brings it back within seconds', async () => {
    const { r, state } = server();
    await r.save(OLLAMA);
    const events: string[] = [];
    r.on('status', (s) => events.push(`status:${s[0]!.ok}`));
    r.on('models', (m) => events.push(`models:${m.map((x) => `${x.modelId}${x.available === false ? '(away)' : ''}`).join(',')}`));
    expect((await r.listModels())[0]?.available).toBeUndefined();

    // Nothing is due yet, so nothing is asked and nothing announced.
    await r.recheck();
    expect(events).toEqual([]);

    state.up = false;
    await vi.advanceTimersByTimeAsync(31_000);
    const look = r.recheck();
    // One failed request is not an outage: it is asked once more before its models leave the pickers.
    await vi.advanceTimersByTimeAsync(2_500);
    await look;
    expect(events).toEqual(['status:false', 'models:small(away)']);
    expect(r.statusList()[0]).toMatchObject({ ok: false, error: expect.stringContaining('192.168.20.236') });
    // Its models stay known (their settings, their calculation), marked as unable to answer; a request may still try.
    expect(await r.listModels()).toMatchObject([{ ref: 'pc/small', available: false }]);
    expect((await r.resolve('pc/small')).info.modelId).toBe('small');

    // Still away: looked at again, announced once.
    await vi.advanceTimersByTimeAsync(11_000);
    await r.recheck();
    expect(events).toHaveLength(2);

    state.up = true;
    await vi.advanceTimersByTimeAsync(11_000);
    await r.recheck();
    expect(events.slice(2)).toEqual(['status:true', 'models:small']);
    expect((await r.listModels())[0]?.available).toBeUndefined();
  });

  it('recovers by itself from one failed check at start', async () => {
    const { r, state } = server();
    state.up = false;
    await r.save(OLLAMA);
    expect(r.statusList()[0]?.ok).toBe(false);
    state.up = true;
    const stop = r.watch();
    await vi.advanceTimersByTimeAsync(16_000);
    stop();
    expect(r.statusList()[0]).toMatchObject({ ok: true, modelCount: 1 });
    expect(await r.listModels()).toMatchObject([{ ref: 'pc/small' }]);
  });

  it('shows a model added on the server without anyone testing the connection, asking for the whole list only when it changed', async () => {
    const { r, state } = server({ stamp: true });
    await r.save(OLLAMA);
    const seen: string[][] = [];
    r.on('models', (m) => seen.push(m.map((x) => x.modelId)));
    expect(state.lists).toBe(1);
    const stop = r.watch();
    await vi.advanceTimersByTimeAsync(65_000);
    // Two looks, each one cheap question: the list was the same, so it was not read again and nobody was told anything.
    expect(state.lists).toBe(1);
    expect(seen).toEqual([]);
    state.models.push('new');
    await vi.advanceTimersByTimeAsync(36_000);
    stop();
    expect(state.lists).toBe(2);
    expect(seen).toEqual([['new', 'small']]);
    expect(r.statusList()[0]?.modelCount).toBe(2);
  });

  it('asks a hosted provider far less often, and leaves alone one that people sign in to themselves', async () => {
    const { r, state } = server();
    await r.save({ id: 'cloud', type: 'openai-compatible', name: 'Cloud', baseUrl: 'https://api.example.com/v1', headers: {}, enabled: true });
    const asked = state.health;
    const stop = r.watch(() => true);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(state.health).toBe(asked);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(state.health).toBe(asked + 1);
    stop();
    // Nobody connected: nothing is asked at all.
    const idle = r.watch(() => false);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    idle();
    expect(state.health).toBe(asked + 1);
  });

  it('never hides the models of a provider where each person signs in for themselves', async () => {
    const { r, state } = server();
    await r.save({ id: 'plan', type: 'claude-code', name: 'Claude Plan', baseUrl: 'https://claude.ai', headers: {}, enabled: true });
    state.up = false;
    await r.refresh('plan');
    expect(r.statusList()[0]?.ok).toBe(false);
    expect((await r.listModels())[0]?.available).toBeUndefined();
  });
});

describe('personal providers', () => {
  const OWN = 'u-aaaaaaaaaa';
  const IMAGE_SERVER = 'u-iiiiiiiiii';
  /** Computers connected and lending, by device id. */
  let connected: Set<string>;
  let fetched: string[][];
  let tools: Record<string, Record<string, 'native' | 'prompted' | 'none'>>;
  let built: { id: string; deps: AdapterDeps }[];
  const inspected = vi.fn(offline);

  beforeEach(async () => {
    connected = new Set(['laptop']);
    fetched = [];
    tools = {};
    built = [];
    const now = Date.now();
    await db.insert(users).values(['ada', 'bob'].map((id) => ({ id, username: id, name: id, role: 'user' as const, passwordHash: 'x', createdAt: now, updatedAt: now })));
    await db.insert(devices).values({ id: 'laptop', userId: 'ada', name: 'Ada’s Laptop', platform: 'darwin', createdAt: now, lastSeenAt: now });
  });

  function personalRegistry() {
    const access: PersonalAccess = {
      repo: new PersonalProviderRepo(db),
      imageServer: async (id) => id === IMAGE_SERVER,
      lends: (_userId, deviceId) => connected.has(deviceId),
      fetch: (userId, deviceId, providerId) => {
        fetched.push([userId, deviceId, providerId]);
        return offline;
      },
      toolCalling: async (userId) => tools[userId] ?? {},
      setToolCalling: async (userId, ref, value) => void (tools[userId] = { ...tools[userId], [ref]: value }),
    };
    return new ProviderRegistry({
      db,
      settings,
      secrets,
      env: {},
      createAdapter: (instance, deps) => {
        built.push({ id: instance.id, deps });
        return factory(instance);
      },
      adapterDeps: { fetch: inspected, readBlob: async () => new Uint8Array() },
      personal: access,
    });
  }
  const draft = { id: OWN, type: 'ollama' as const, name: 'My Ollama', baseUrl: 'http://localhost:11434/' };

  it('serves a person’s own models to them alone, through their computer, and says when it isn’t connected', async () => {
    const r = personalRegistry();
    await r.savePersonal('ada', 'laptop', draft);
    expect((await r.listModels('ada')).find((m) => m.ref === `${OWN}/small`)).toMatchObject({ personal: { deviceId: 'laptop', deviceName: 'Ada’s Laptop' }, available: true });
    expect(await r.listModels('bob')).toEqual([]);
    expect(await r.listModels()).toEqual([]);
    expect(await r.firstAvailable()).toBeUndefined();

    expect((await r.resolve(`${OWN}/small`, 'ada')).info.personal?.deviceName).toBe('Ada’s Laptop');
    expect(instances.at(-1)).toMatchObject({ id: OWN, baseUrl: 'http://localhost:11434' });
    // Its requests go out from the laptop, never through the request inspector.
    const own = built.findLast((b) => b.id === OWN)!.deps;
    expect(own.fetch).not.toBe(inspected);
    await own.fetch('http://localhost:11434/api/tags', {}).catch(() => undefined);
    expect(fetched.at(-1)).toEqual(['ada', 'laptop', OWN]);
    expect(inspected).not.toHaveBeenCalled();

    // Anyone else, or no one, is told it isn't there.
    await expect(r.resolve(`${OWN}/small`, 'bob')).rejects.toThrow(`${OWN}/small isn't available.`);
    await expect(r.resolve(`${OWN}/small`)).rejects.toBeInstanceOf(ModelUnavailableError);

    connected.delete('laptop');
    expect((await r.listModels('ada')).find((m) => m.ref === `${OWN}/small`)?.available).toBe(false);
    await expect(r.resolve(`${OWN}/small`, 'ada')).rejects.toThrow("My Ollama runs on Ada’s Laptop, which isn't connected.");
    expect((await r.personalProviders('ada'))[0]).toMatchObject({ id: OWN, online: false, deviceName: 'Ada’s Laptop', hasKey: false });
    expect(await r.personalProviders('bob')).toEqual([]);
  });

  it('keeps its id shape and its key to its owner', async () => {
    const r = personalRegistry();
    await r.savePersonal('ada', 'laptop', { ...draft, apiKey: 'sk-own-1234' });
    expect(instances.at(-1)?.apiKey).toBe('sk-own-1234');
    expect((await r.personalProviders('ada'))[0]?.hasKey).toBe(true);
    expect(await secrets.forSettings(`provider-user-ada-${OWN}`)).toBeUndefined();
    expect(await secrets.forUser('bob', `provider-user-ada-${OWN}`)).toBeUndefined();
    // An admin provider can't take a personal provider's id, or the shape of one.
    await expect(r.save({ id: OWN, type: 'ollama', name: 'Taken', baseUrl: 'http://localhost:11434', headers: {}, enabled: true })).rejects.toThrow("can't be a provider id");
    await expect(r.save({ id: 'u-bbbbbbbbbb', type: 'ollama', name: 'Shape', baseUrl: 'http://localhost:11434', headers: {}, enabled: true })).rejects.toThrow("can't be a provider id");
    // Nor can another person.
    await expect(r.savePersonal('bob', 'laptop', draft)).rejects.toThrow('taken');
    await expect(r.removePersonal('bob', OWN)).rejects.toThrow('gone');
    // A desktop lends addresses by id, so an id can't also be someone's image server.
    await expect(r.savePersonal('ada', 'laptop', { ...draft, id: IMAGE_SERVER })).rejects.toThrow('taken');
    // A new one needs the computer it runs on.
    await expect(r.savePersonal('ada', null, { ...draft, id: 'u-cccccccccc' })).rejects.toThrow('desktop app');

    await r.removePersonal('ada', OWN);
    expect(await secrets.has(`provider-user-ada-${OWN}`)).toBe(false);
    expect(await r.listModels('ada')).toEqual([]);
  });

  it('queues a computer’s server apart from the same address next to the server', async () => {
    const r = personalRegistry();
    await r.save({ id: 'local', type: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:11434', headers: {}, enabled: true });
    await r.savePersonal('ada', 'laptop', draft);
    const signal = new AbortController().signal;
    const held = await r.agentTurn('local/small', signal);
    // The server's own Ollama takes one sub-agent at a time; the laptop's has a queue of its own.
    await expect(r.agentTurn(`${OWN}/small`, signal, undefined, 'ada')).resolves.toBeTypeOf('function');
    let next = false;
    void r.agentTurn('local/small', signal).then(() => (next = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(next).toBe(false);
    held();
    await vi.waitFor(() => expect(next).toBe(true));
  });

  it('tells only the owner when their models change, and finds them again when their computer comes back', async () => {
    const r = personalRegistry();
    const told: string[] = [];
    const shared = vi.fn();
    r.on('personalModels', (userId) => told.push(userId));
    r.on('models', shared);
    await r.savePersonal('ada', 'laptop', draft);
    expect(told).toEqual(['ada']);
    expect(shared).not.toHaveBeenCalled();

    await r.devicesChanged('ada');
    connected.delete('laptop');
    await db.delete(modelCache);
    await r.devicesChanged('ada');
    expect((await r.listModels('ada')).length).toBe(0);
    connected.add('laptop');
    await r.devicesChanged('ada');
    // Back: its models are asked for again.
    expect((await r.listModels('ada')).map((m) => [m.ref, m.available])).toEqual([[`${OWN}/small`, true]]);
    expect(told).toEqual(['ada', 'ada', 'ada', 'ada']);
    // Someone without their own providers hears nothing.
    await r.devicesChanged('bob');
    expect(told).toHaveLength(4);
  });

  it('records a tool-calling test of a person’s own model in their prefs, not the admin’s settings', async () => {
    const r = personalRegistry();
    await r.savePersonal('ada', 'laptop', draft);
    expect(await r.probeTools(`${OWN}/small`, 'ada')).toMatchObject({ native: false });
    expect(tools.ada).toEqual({ [`${OWN}/small`]: 'prompted' });
    expect(settings.effective.models.overrides).toEqual({});
    expect((await r.resolve(`${OWN}/small`, 'ada')).info.capabilities.tools).toBe('prompted');
  });
});
