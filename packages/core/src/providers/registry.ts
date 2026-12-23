/**
 * Builds adapters from configured providers, discovers and caches models, merges user overrides,
 * tracks provider health and handles the "Add provider" flow (test, save, detect, remove).
 */
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { and, eq, inArray } from 'drizzle-orm';
import {
  DEFAULT_BASE_URLS,
  isDeviceOnlyPlatform,
  isPersonalProviderId,
  modelRef,
  tierOfSize,
  type PromptSize,
  type ProviderType,
  parseModelRef,
  presetOf,
  PROVIDER_LABELS,
  type ModelInfo,
  type PersonalProvider,
  type PersonalProviderDraft,
  type ProviderConfig,
  type ProviderStatus,
  type Settings,
  type ToolSupport,
} from '@atelier/protocol';
import type { DetectedProvider, ProviderDraft } from '@atelier/protocol';
import type { SecretStore } from '../secrets/secret-store.ts';
import type { SettingsService } from '../settings/settings-service.ts';
import type { Db } from '../store/db.ts';
import { modelCache } from '../store/schema.ts';
import { interpolate } from '../util/interpolate.ts';
import { ModelHiddenError, ModelUnavailableError, type ModelResolver, type ResolvedModel } from '../agent/chat-service.ts';
import { promptSizeFor, tierFor } from './catalog.ts';
import { budgetBytes, estimateContextResult } from './context-estimator.ts';
import { isAbortError, noAnswerError } from './http.ts';
import { detectLocalServers } from './local-servers.ts';
import { personalKeyId, type PersonalAccess, type PersonalRow } from './personal.ts';
import { withPromptedTools } from './prompted-tools.ts';
import { defaultLimits, RequestScheduler, serverName, type ServerLimits } from './scheduler.ts';
import type { AdapterDeps, HealthResult, PlanUsage, ProviderAdapter, ProviderInstance } from './types.ts';

export type AdapterFactory = (instance: ProviderInstance, deps: AdapterDeps) => ProviderAdapter;
type DiscoveredModel = Omit<ModelInfo, 'hidden' | 'favorite' | 'order'>;

export interface RegistryDeps {
  db: Db;
  settings: SettingsService;
  secrets: SecretStore;
  env: Record<string, string | undefined>;
  createAdapter: AdapterFactory;
  adapterDeps: AdapterDeps;
  /** People's own providers on their computers (personal.ts); without it there are none. */
  personal?: PersonalAccess;
  /**
   * Whether an account is an admin. `hidden` models are the admin's decision, so only admins (and requests that name no
   * account: titles, memory and other work the backend picks a model for itself) resolve one. Without it every caller
   * is trusted, as on a desktop that has no other accounts.
   */
  isAdmin?(userId: string): Promise<boolean>;
}

/** A health check that gets no answer this soon says so: the server is down or unreachable. */
const HEALTH_TIMEOUT_MS = 6_000;
/** How long a subscription's allowance reading is shown before it is asked for again. */
const PLAN_USAGE_TTL_MS = 30_000;
/** How often the registry looks for providers whose next look is due (`watch`). */
const WATCH_TICK_MS = 5_000;
/** A server on this network is asked this often: a look costs it nothing, and its models change when someone pulls one. */
const LOCAL_CHECK_MS = 30_000;
/** A hosted provider is asked this often while it answers. */
const HOSTED_CHECK_MS = 5 * 60_000;
/** A provider that can't be reached is asked again this soon, so it is back within seconds of answering again. */
const DOWN_CHECK_MS = 10_000;
/** One that has been away longer than `LONG_DOWN_MS` (a computer that is switched off) is asked this often. */
const LONG_DOWN_CHECK_MS = 30_000;
const LONG_DOWN_MS = 5 * 60_000;
/** One failed look at a provider that answered until now is tried again after this long before it counts as away. */
const CONFIRM_DOWN_MS = 2_000;
/** Where each person signs in for themselves, a failed check says "not signed in", not "unreachable": its models stay listed. */
const SIGN_IN_TYPES: ReadonlySet<string> = new Set(['chatgpt', 'copilot', 'claude-code']);

/** Whether `baseUrl` is on this computer or its network (a model server someone runs themselves). */
function onLocalNetwork(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname;
    return host === 'localhost' || host === '[::1]' || !host.includes('.') || /\.(local|lan|home|internal)$/.test(host) || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host);
  } catch {
    return false;
  }
}

/** What of a status people are told about: a look that changed none of it needs no announcement. */
const statusKey = (s: ProviderStatus | undefined): string => (s ? JSON.stringify([s.ok, s.error ?? null, s.version ?? null, s.modelCount, s.warnings]) : '');
/** Listing models may ask the server about each one in turn. */
const DISCOVERY_TIMEOUT_MS = 15_000;

/** Why a health check or model listing that threw failed, in words: a timeout or a failed connection names the server's address. */
function checkError(error: unknown, baseUrl: string, timeoutMs: number): string {
  if (isAbortError(error)) return noAnswerError(baseUrl, timeoutMs);
  // What fetch says when no connection could be made at all ("fetch failed") tells a person nothing.
  if (error instanceof TypeError && /fetch failed|failed to fetch|network/i.test(error.message)) {
    let where = baseUrl;
    try {
      where = new URL(baseUrl).host;
    } catch {
      // Not an address: said as it was typed.
    }
    return `Couldn’t connect to ${where}. It may be switched off, or the network between here and there is down.`;
  }
  return error instanceof Error ? error.message : 'Unreachable';
}

/** Gigabytes as a person reads them: decimal, one decimal place only where it matters. */
const gb = (bytes: number): string => String(Number((bytes / 1e9).toFixed(1)));

type SizedWeights = { modelBytes: number; hostBytes?: number | undefined };

/** What a calculated model keeps outside the budget, when it does: a lookup table the server leaves in system memory. */
function hostDetail(size: SizedWeights): string | undefined {
  if (budgetBytes(size) === size.modelBytes) return undefined;
  return `${gb(size.modelBytes - budgetBytes(size))} GB of its ${gb(size.modelBytes)} GB is a lookup table the server keeps in system memory, so ${gb(budgetBytes(size))} GB count against the memory budget.`;
}

/** Why a model's weights leave too little of the memory budget for a usable context. */
function tooLargeDetail(provider: ProviderConfig, size: SizedWeights): string {
  const shared = (provider.modelsAtOnce ?? 1) > 1 ? ` (shared by ${provider.modelsAtOnce} models loaded at once)` : '';
  return `Its weights are ${gb(budgetBytes(size))} GB${size.hostBytes ? ' (without the table kept in system memory)' : ''}, which leaves too little of the ${gb((provider.vramGiB ?? 0) * 1024 ** 3)} GB memory budget${shared} for a usable context. Raise the budget or pick a smaller model.`;
}

/** What discovery says about a model it could not size (cache rows from before it said anything are `pending`). */
function unsizedCalculation(why: ModelInfo['contextUnsized']): NonNullable<ModelInfo['calculation']> {
  if (!why) return { state: 'pending', detail: 'Not worked out yet. Use Calculate context to read its size and metadata from the server.' };
  if (why.reason === 'size') return { state: 'unknown-size', detail: 'The server didn’t say how large its weights are, so its memory use can’t be worked out.' };
  if (why.reason === 'metadata') return { state: 'unsupported', detail: 'The server wouldn’t show this model’s metadata, so its memory use can’t be worked out.' };
  return { state: 'unsupported', detail: `Atelier can’t read the memory use of the ${why.architecture ?? 'model’s'} architecture from its metadata, so no context is calculated.` };
}

/** Order-independent identity of a provider config (settings normalization may reorder keys). */
const configKey = (p: ProviderConfig): string => JSON.stringify(Object.fromEntries(Object.entries(p).sort(([a], [b]) => a.localeCompare(b))));

/** A personal provider's row as a provider config (its key is the owner's own secret, read separately). */
const personalConfig = (row: PersonalRow): ProviderConfig => ({ id: row.id, type: row.type, name: row.name, baseUrl: row.baseUrl, headers: {}, enabled: row.enabled, ...row.options });
const deviceLabel = (row: PersonalRow): string => row.deviceName ?? 'a removed computer';
/** What a personal model says about where it runs; a phone's models are for that phone alone. */
const personalTag = (row: PersonalRow) => ({ deviceId: row.deviceId, deviceName: deviceLabel(row), ...(isDeviceOnlyPlatform(row.devicePlatform) ? { exclusive: true } : {}) });

/**
 * `models` carries the shared models whenever they change; `personalModels` names a person whose own models (personal
 * providers) changed, which only their windows hear about.
 */
export class ProviderRegistry extends EventEmitter<{ status: [ProviderStatus[]]; models: [ModelInfo[]]; personalModels: [string] }> implements ModelResolver {
  private adapters = new Map<string, { key: string; adapter: ProviderAdapter }>();
  private plans = new Map<string, { at: number; usage: PlanUsage | null }>();
  /** Provider configs as last probed, to notice edits made outside save/remove (e.g. a hand-edited settings.json). */
  private known = new Map<string, string>();
  private overridesKey = '';
  private syncing: Promise<void> = Promise.resolve();
  private statuses = new Map<string, ProviderStatus>();
  /** One queue per model server, for every request and sub-agent run (providers/scheduler.ts); image jobs share it. */
  readonly scheduler = new RequestScheduler();
  /** What each provider's server said about its capacity, by provider id. */
  private reported = new Map<string, { parallel?: number; modelsAtOnce?: number }>();
  /** Personal providers whose computer lent them at the last look, to discover one again when it comes back. */
  private reachable = new Set<string>();
  /** What each provider's server said its model list was at the last discovery (`modelsStamp`), to notice a new one cheaply. */
  private stamps = new Map<string, string>();
  /** Since when each provider that can't be reached has been away. */
  private downSince = new Map<string, number>();
  /** The look at each provider that is under way, so two askers share one. */
  private looking = new Map<string, Promise<{ status: boolean; models: boolean }>>();

  constructor(private readonly deps: RegistryDeps) {
    super();
  }

  private get providers(): ProviderConfig[] {
    return this.deps.settings.effective.providers;
  }

  private async instance(config: ProviderConfig | ProviderDraft, rawKey?: string): Promise<ProviderInstance> {
    const resolvers = { secret: (id: string) => this.deps.secrets.forSettings(id), env: (name: string) => this.deps.env[name] };
    const apiKey = rawKey ?? (config.apiKey ? (await interpolate(config.apiKey, resolvers)).value : undefined);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(config.headers ?? {})) headers[k] = (await interpolate(v, resolvers)).value;
    return { id: config.id, type: config.type, name: config.name, baseUrl: config.baseUrl.replace(/\/+$/, ''), ...(apiKey ? { apiKey } : {}), headers,
      ...(config.vramGiB !== undefined ? { vramGiB: config.vramGiB } : {}),
      ...(config.parallelRequests !== undefined ? { parallelRequests: config.parallelRequests } : {}),
      ...(config.modelsAtOnce !== undefined ? { modelsAtOnce: config.modelsAtOnce } : {}),
    };
  }

  private async adapterFor(config: ProviderConfig, personal?: PersonalRow): Promise<ProviderAdapter> {
    // Keyed on the resolved key and headers too, so a rotated secret takes effect on the next request.
    const instance = personal ? await this.instance(config, await this.personalKey(personal)) : await this.instance(config);
    const key = createHash('sha256').update(JSON.stringify(personal ? [instance, personal.userId, personal.deviceId] : instance)).digest('hex');
    const cached = this.adapters.get(config.id);
    if (cached && cached.key === key) return cached.adapter;
    // Limits are read per request, so an edit in Settings applies to the next one.
    const adapter = personal
      ? this.scheduler.wrap(this.deps.createAdapter(instance, this.personalDeps(personal)), this.serverOf(config, personal), () => this.limitsOf(config))
      : this.scheduler.wrap(this.deps.createAdapter(instance, this.deps.adapterDeps), serverName(config.baseUrl), () => this.limits(config.id) ?? defaultLimits(config.baseUrl));
    this.adapters.set(config.id, { key, adapter });
    return adapter;
  }

  /**
   * The queue of a provider's server. A personal provider's is its computer's (`localhost` there is neither the
   * server's own nor another computer's), so desktops and an Ollama next to the server never share one.
   */
  private serverOf(config: ProviderConfig, personal?: PersonalRow | null): string {
    return personal ? `device:${personal.deviceId}|${serverName(config.baseUrl)}` : serverName(config.baseUrl);
  }

  /** The provider's server limits: from settings, else as the server reported them, else the defaults for where it runs. */
  private limits(providerId: string): ServerLimits | null {
    const config = this.providers.find((p) => p.id === providerId);
    return config ? this.limitsOf(config) : null;
  }

  private limitsOf(config: ProviderConfig): ServerLimits {
    const reported = this.reported.get(config.id) ?? {};
    const fallback = defaultLimits(config.baseUrl);
    return {
      parallel: config.parallelRequests ?? reported.parallel ?? fallback.parallel,
      modelsAtOnce: config.modelsAtOnce ?? reported.modelsAtOnce ?? fallback.modelsAtOnce,
    };
  }

  /**
   * `ref`, unless running it would make a server that holds one model at a time swap out `current` (a sub-agent's,
   * summary's or title's model next to the conversation's): then `current`, which is loaded already.
   */
  avoidSwap(ref: string, current: string): string {
    const a = parseModelRef(ref);
    const b = parseModelRef(current);
    if (!a || !b || ref === current) return ref;
    const configA = this.providers.find((p) => p.id === a.providerId);
    const configB = this.providers.find((p) => p.id === b.providerId);
    if (!configA?.enabled || !configB?.enabled || serverName(configA.baseUrl) !== serverName(configB.baseUrl)) return ref;
    return (this.limits(configB.id)?.modelsAtOnce ?? Infinity) <= 1 ? current : ref;
  }

  /** Waits until a sub-agent may start on the server of `ref` (as many at once as it answers requests); returns the release. */
  async agentTurn(ref: string, signal: AbortSignal, onWait?: (ahead: number | null) => void, userId?: string | null): Promise<() => void> {
    const providerId = parseModelRef(ref)?.providerId;
    const personal = providerId && isPersonalProviderId(providerId) ? await this.ownPersonal(providerId, userId) : null;
    const config = personal ? personalConfig(personal) : this.providers.find((p) => p.id === providerId);
    if (!config) return () => {};
    const limits = () => (personal ? this.limitsOf(config) : (this.limits(config.id) ?? defaultLimits(config.baseUrl)));
    return this.scheduler.agentTurn(this.serverOf(config, personal), limits, signal, onWait);
  }

  // ------------------------------------------------------------- models

  /** The context a provider's memory budget allows the model (Ollama's, from its size and metadata), and where that stands. */
  private calculated(model: DiscoveredModel, provider = this.providers.find((p) => p.id === model.providerId)): DiscoveredModel {
    if (!provider?.vramGiB) return model;
    if (provider.type !== 'ollama') return { ...model, calculation: { state: 'not-applicable', detail: 'Only Ollama models are sized from a memory budget; this server sets its own context.' } };
    if (!model.contextEstimate) return { ...model, calculation: unsizedCalculation(model.contextUnsized) };
    const result = estimateContextResult({ ...provider, ...model.contextEstimate });
    if ('tokens' in result) {
      const detail = hostDetail(model.contextEstimate);
      return { ...model, contextLength: result.tokens, calculatedContextLength: result.tokens, calculation: { state: 'calculated', ...(detail ? { detail } : {}) } };
    }
    if (result.reason === 'fit') return { ...model, calculation: { state: 'too-large', detail: tooLargeDetail(provider, model.contextEstimate) } };
    return { ...model, calculation: { state: 'unsupported', detail: 'The memory settings of this provider are not valid, so its memory use can’t be worked out.' } };
  }

  private configured(model: DiscoveredModel): ModelInfo {
    const settings = this.deps.settings.effective;
    const provider = this.providers.find((p) => p.id === model.providerId);
    const info = applyOverrides(this.calculated(model), settings.models.overrides, provider?.type);
    const override = settings.models.overrides[model.ref];
    if (provider && presetOf(provider.baseUrl) === 'openrouter' && override?.hidden === undefined) {
      const selected = [...Object.values(settings.models.defaults), ...Object.values(settings.models.aliases)].includes(model.ref);
      info.hidden = !info.favorite && !info.manual && !selected;
    }
    return info;
  }

  /** The shared models, and with `userId` that person's own after them. */
  async listModels(userId?: string | null): Promise<ModelInfo[]> {
    const shared = await this.sharedModels();
    return userId ? [...shared, ...(await this.personalModels(userId))] : shared;
  }

  private async sharedModels(): Promise<ModelInfo[]> {
    const enabled = new Set(this.providers.filter((p) => p.enabled).map((p) => p.id));
    const rows = await this.deps.db.select().from(modelCache).all();
    const overrides = this.deps.settings.effective.models.overrides;
    const reported = rows.filter((r) => enabled.has(r.providerId)).map((r) => r.info as unknown as DiscoveredModel);
    const known = new Set(reported.map((m) => m.ref));
    const manual = Object.entries(overrides).flatMap(([ref, o]) => {
      const parsed = o.manual && !known.has(ref) ? parseModelRef(ref) : null;
      const config = parsed && enabled.has(parsed.providerId) ? this.providers.find((p) => p.id === parsed.providerId) : undefined;
      return config && parsed ? [{ ...fallbackModel(config, parsed.modelId), manual: true }] : [];
    });
    const away = new Set(this.providers.filter((p) => this.unreachable(p)).map((p) => p.id));
    return [...reported, ...manual]
      .map((m) => this.configured(m))
      .map((m) => (away.has(m.providerId) ? { ...m, available: false } : m))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.order - b.order || a.displayName.localeCompare(b.displayName));
  }

  /** The shared model `modelId` of `config` as the settings configure it; waits for a discovery in flight when it isn't cached yet. */
  private async sharedInfo(config: ProviderConfig, modelId: string): Promise<ModelInfo> {
    const find = async () => (await this.deps.db.select().from(modelCache).where(eq(modelCache.providerId, config.id)).all()).find((r) => r.modelId === modelId);
    // Not discovered yet: a request right after startup or a provider change waits for the discovery in flight
    // rather than running on guessed limits (no reasoning control, an 8k reply cap).
    const cached = (await find()) ?? (await this.syncing.then(find));
    return this.configured(cached ? (cached.info as unknown as DiscoveredModel) : fallbackModel(config, modelId));
  }

  /**
   * Whether `userId` may not use `info`: it is hidden and they are no admin. The list already leaves hidden models out
   * for them, but a ref can be sent by name, so every resolve for a person checks too. An account that can't be read
   * (removed) counts as no admin.
   */
  private async hiddenFrom(info: ModelInfo, userId: string | null | undefined): Promise<boolean> {
    if (!info.hidden || !userId || !this.deps.isAdmin) return false;
    return !(await this.deps.isAdmin(userId).catch(() => false));
  }

  /** Throws a ModelHiddenError when `ref` is a hidden model and `userId` no admin; any other ref passes (resolve judges the rest). */
  async assertVisible(ref: string, userId: string | null | undefined): Promise<void> {
    const parsed = parseModelRef(ref);
    const config = parsed && !isPersonalProviderId(parsed.providerId) ? this.providers.find((p) => p.id === parsed.providerId) : undefined;
    if (parsed && config && (await this.hiddenFrom(await this.sharedInfo(config, parsed.modelId), userId))) throw new ModelHiddenError(ref);
  }

  async resolve(ref: string, userId?: string | null): Promise<ResolvedModel> {
    const parsed = parseModelRef(ref);
    if (!parsed) throw new ModelUnavailableError(`Invalid model "${ref}".`, 'settings/models');
    if (isPersonalProviderId(parsed.providerId)) return this.resolvePersonal(ref, parsed.providerId, parsed.modelId, userId);
    const config = this.providers.find((p) => p.id === parsed.providerId);
    if (!config) throw new ModelUnavailableError(`The provider for ${ref} is not configured.`);
    if (!config.enabled) throw new ModelUnavailableError(`${config.name} is disabled.`);
    const info = await this.sharedInfo(config, parsed.modelId);
    if (await this.hiddenFrom(info, userId)) throw new ModelHiddenError(ref);
    // A request is the moment its provider's state matters: a look that is due happens beside it, never before it.
    void this.recheck({ soon: true, id: config.id }).catch(() => undefined);
    // Where each person signs in for themselves (Claude Plan), the request runs under this person's sign-in.
    const shared = await this.adapterFor(config);
    const adapter = shared.forUser ? this.personAdapter(config.id, shared, userId ?? null) : shared;
    // Models without native tool calling get tools described in the prompt and parsed from the text (§7).
    return { adapter: info.capabilities.tools === 'prompted' ? this.prompted(adapter) : adapter, info };
  }

  private personAdapters = new WeakMap<ProviderAdapter, Map<string, ProviderAdapter>>();
  private personAdapter(_providerId: string, shared: ProviderAdapter, userId: string | null): ProviderAdapter {
    let byUser = this.personAdapters.get(shared);
    if (!byUser) this.personAdapters.set(shared, (byUser = new Map()));
    let adapter = byUser.get(userId ?? '');
    if (!adapter) byUser.set(userId ?? '', (adapter = shared.forUser!(userId)));
    return adapter;
  }

  private promptedAdapters = new WeakMap<ProviderAdapter, ProviderAdapter>();
  private prompted(adapter: ProviderAdapter): ProviderAdapter {
    let wrapped = this.promptedAdapters.get(adapter);
    if (!wrapped) this.promptedAdapters.set(adapter, (wrapped = withPromptedTools(adapter)));
    return wrapped;
  }

  /** Shared models only: a person's own are nobody's fallback. */
  async firstAvailable(): Promise<string | undefined> {
    const visible = (await this.listModels()).filter((m) => !m.hidden);
    return (visible.find((m) => m.available !== false) ?? visible[0])?.ref;
  }

  // ------------------------------------------------------------- health

  statusList(): ProviderStatus[] {
    return this.providers.map((p) => {
      const status = this.statuses.get(p.id) ?? { providerId: p.id, ok: false, latencyMs: null, modelCount: 0, warnings: [], checkedAt: 0 };
      const limits = this.limits(p.id) ?? defaultLimits(p.baseUrl);
      return { ...status, queue: { parallel: limits.parallel, modelsAtOnce: Number.isFinite(limits.modelsAtOnce) ? limits.modelsAtOnce : null } };
    });
  }

  /** Re-checks health and re-discovers models for one or all providers. */
  /**
   * Call on every settings change: re-probes added or edited providers and republishes the model list when
   * overrides change. Calls are serialized, so awaiting one also waits for any sync already in flight.
   */
  syncWithSettings(): Promise<void> {
    const run = this.syncing.then(() => this.sync());
    this.syncing = run.catch(() => undefined);
    return run;
  }

  private async sync(): Promise<void> {
    const current = new Map(this.providers.map((p) => [p.id, configKey(p)]));
    const changed = [...current].filter(([id, key]) => this.known.get(id) !== key).map(([id]) => id);
    for (const id of this.known.keys()) {
      if (current.has(id)) continue;
      this.adapters.delete(id);
      this.statuses.delete(id);
      this.stamps.delete(id);
      this.downSince.delete(id);
    }
    const removed = [...this.known.keys()].some((id) => !current.has(id));
    const overridesKey = JSON.stringify(this.deps.settings.effective.models);
    const overridesChanged = overridesKey !== this.overridesKey;
    this.known = current;
    this.overridesKey = overridesKey;
    if (changed.length > 0) await Promise.all(changed.map((id) => this.refresh(id)));
    else if (removed || overridesChanged) {
      this.emit('status', this.statusList());
      this.emit('models', await this.listModels());
    }
  }

  /**
   * One model's size and metadata read from its server again, and its context worked out from the provider's memory
   * budget (Settings › Admin › Models › Calculate context). A server whose adapter can't ask for one model alone is
   * asked for all of that provider's.
   */
  async calculate(ref: string): Promise<ModelInfo> {
    const parsed = parseModelRef(ref);
    const config = parsed ? this.providers.find((p) => p.id === parsed.providerId) : undefined;
    if (!parsed || !config?.enabled) throw new ModelUnavailableError(`${ref} isn't available.`, 'settings/models');
    const adapter = await this.adapterFor(config);
    if (adapter.refreshModel) {
      let listed: Awaited<ReturnType<NonNullable<ProviderAdapter['refreshModel']>>>;
      try {
        listed = await adapter.refreshModel(parsed.modelId, AbortSignal.timeout(DISCOVERY_TIMEOUT_MS));
      } catch (error) {
        throw new Error(checkError(error, config.baseUrl, DISCOVERY_TIMEOUT_MS), { cause: error });
      }
      if (!listed) throw new ModelUnavailableError(`${config.name} no longer lists ${parsed.modelId}.`, 'settings/models');
      await this.storeModel(config.id, listed);
      this.emit('models', await this.listModels());
    } else {
      await this.refresh(config.id);
    }
    const model = (await this.sharedModels()).find((m) => m.ref === ref);
    if (!model) throw new ModelUnavailableError(`${config.name} doesn't list ${parsed.modelId}.`, 'settings/models');
    return model;
  }

  async refresh(id?: string): Promise<ProviderStatus[]> {
    const targets = this.providers.filter((p) => p.enabled && (!id || p.id === id));
    await Promise.all(targets.map((p) => this.refreshOne(p)));
    this.emit('status', this.statusList());
    this.emit('models', await this.listModels());
    return this.statusList();
  }

  /** Asks one provider for its health and its models; true when its stored models changed. */
  private async refreshOne(config: ProviderConfig, personal?: PersonalRow): Promise<boolean> {
    const adapter = await this.adapterFor(config, personal);
    this.reported.delete(config.id);
    let timeoutMs = HEALTH_TIMEOUT_MS;
    let stored = false;
    try {
      const health = await adapter.health(AbortSignal.timeout(timeoutMs));
      let models: DiscoveredModel[] = [];
      if (health.ok) {
        timeoutMs = DISCOVERY_TIMEOUT_MS;
        const signal = AbortSignal.timeout(timeoutMs);
        models = await adapter.listModels(signal);
        stored = await this.storeModels(config.id, models);
        const reported = await adapter.serverLimits?.(signal).catch(() => undefined);
        if (reported) this.reported.set(config.id, reported);
        const stamp = await adapter.modelsStamp?.(signal).catch(() => undefined);
        if (stamp === undefined) this.stamps.delete(config.id);
        else this.stamps.set(config.id, stamp);
      }
      this.statuses.set(config.id, { ...health, providerId: config.id, modelCount: models.length, checkedAt: Date.now() });
    } catch (error) {
      this.statuses.set(config.id, {
        providerId: config.id,
        ok: false,
        latencyMs: null,
        modelCount: 0,
        warnings: [],
        error: checkError(error, config.baseUrl, timeoutMs),
        checkedAt: Date.now(),
      });
    }
    if (this.statuses.get(config.id)?.ok) this.downSince.delete(config.id);
    else if (!this.downSince.has(config.id)) this.downSince.set(config.id, Date.now());
    return stored;
  }

  // ------------------------------------------------- looking again, unasked

  /**
   * Whether the last look could not reach the provider, so its models can't answer now. Never where each person signs in
   * for themselves: there a failed check is about one sign-in, and hiding the models would lock everyone else out.
   */
  private unreachable(config: ProviderConfig): boolean {
    if (!config.enabled || SIGN_IN_TYPES.has(config.type)) return false;
    const status = this.statuses.get(config.id);
    return !!status && status.checkedAt > 0 && !status.ok;
  }

  /** Whether it is time to look at `config` again; `soon` when someone is about to use it or is reading the list. */
  private due(config: ProviderConfig, now: number, soon: boolean): boolean {
    const status = this.statuses.get(config.id);
    // The first look belongs to the sync that follows every settings change.
    if (!config.enabled || !status || status.checkedAt === 0) return false;
    const age = now - status.checkedAt;
    if (!status.ok) {
      if (SIGN_IN_TYPES.has(config.type)) return age >= 60_000;
      const away = now - (this.downSince.get(config.id) ?? now);
      return age >= (soon ? DOWN_CHECK_MS / 3 : away < LONG_DOWN_MS ? DOWN_CHECK_MS : LONG_DOWN_CHECK_MS);
    }
    if (SIGN_IN_TYPES.has(config.type)) return false;
    const every = config.type === 'ollama' || config.type === 'llamacpp' || config.type === 'basalt' || config.type === 'radiance' || onLocalNetwork(config.baseUrl) ? LOCAL_CHECK_MS : HOSTED_CHECK_MS;
    return age >= (soon ? every / 3 : every);
  }

  /**
   * Looks again at the providers whose look is due, and tells the windows only what changed: a provider that went away
   * or came back, a model that was added or removed. Nobody has to press Test connection for that.
   */
  async recheck(options: { soon?: boolean; id?: string } = {}): Promise<void> {
    const now = Date.now();
    const due = this.providers.filter((p) => (!options.id || p.id === options.id) && this.due(p, now, options.soon ?? false));
    if (due.length === 0) return;
    const changed = await Promise.all(due.map((p) => this.look(p)));
    if (changed.some((c) => c.status)) this.emit('status', this.statusList());
    if (changed.some((c) => c.models)) this.emit('models', await this.listModels());
  }

  /** `recheck` on a timer while `active()` (someone is connected); returns how to stop it. */
  watch(active: () => boolean = () => true): () => void {
    const timer = setInterval(() => {
      if (active()) void this.recheck().catch(() => undefined);
    }, WATCH_TICK_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  private look(config: ProviderConfig): Promise<{ status: boolean; models: boolean }> {
    const running = this.looking.get(config.id);
    if (running) return running;
    const run = this.lookOnce(config).finally(() => this.looking.delete(config.id));
    this.looking.set(config.id, run);
    return run;
  }

  private async lookOnce(config: ProviderConfig): Promise<{ status: boolean; models: boolean }> {
    const before = this.statuses.get(config.id);
    const wasOk = before?.ok === true;
    const adapter = await this.adapterFor(config);
    const stamp = this.stamps.get(config.id);
    if (before && wasOk && adapter.modelsStamp && stamp !== undefined) {
      // A server that can say cheaply whether its list changed is only asked for all of it when it did.
      try {
        const health = await adapter.health(AbortSignal.timeout(HEALTH_TIMEOUT_MS));
        if (health.ok && (await adapter.modelsStamp(AbortSignal.timeout(HEALTH_TIMEOUT_MS))) === stamp) {
          const next = { ...health, providerId: config.id, modelCount: before.modelCount, checkedAt: Date.now() };
          this.statuses.set(config.id, next);
          return { status: statusKey(before) !== statusKey(next), models: false };
        }
      } catch {
        // The full look below says what is wrong.
      }
    }
    let stored = await this.refreshOne(config);
    if (wasOk && !this.statuses.get(config.id)?.ok) {
      // One request that failed is not an outage: a provider that answered until now is asked once more first.
      await new Promise((resolve) => setTimeout(resolve, CONFIRM_DOWN_MS));
      stored = (await this.refreshOne(config)) || stored;
    }
    const after = this.statuses.get(config.id);
    return { status: statusKey(before) !== statusKey(after), models: stored || wasOk !== (after?.ok === true) };
  }

  private async storeModel(providerId: string, model: DiscoveredModel): Promise<void> {
    await this.deps.db.delete(modelCache).where(and(eq(modelCache.providerId, providerId), eq(modelCache.modelId, model.modelId)));
    await this.deps.db.insert(modelCache).values({ providerId, modelId: model.modelId, info: model as unknown as Record<string, unknown>, discoveredAt: Date.now() });
  }

  /** Replaces a provider's discovered models; false, and nothing written, when they are the ones already stored. */
  private async storeModels(providerId: string, models: DiscoveredModel[]): Promise<boolean> {
    const rows = await this.deps.db.select().from(modelCache).where(eq(modelCache.providerId, providerId)).all();
    const byId = (list: { modelId: string }[]) => [...list].sort((a, b) => a.modelId.localeCompare(b.modelId));
    // Through JSON first, as the stored ones went: a field that is `undefined` here is absent there.
    if (JSON.stringify(byId(rows.map((r) => r.info as unknown as DiscoveredModel))) === JSON.stringify(byId(models))) return false;
    const now = Date.now();
    await this.deps.db.delete(modelCache).where(eq(modelCache.providerId, providerId));
    for (const m of models) {
      await this.deps.db.insert(modelCache).values({ providerId, modelId: m.modelId, info: m as unknown as Record<string, unknown>, discoveredAt: now });
    }
    return true;
  }

  // ------------------------------------------------------- for image providers on the same GPU

  /** The queue a text provider's requests wait in. */
  queueOf(id: string): { server: string; limits: () => ServerLimits } | null {
    const config = this.providers.find((p) => p.id === id);
    return config ? { server: this.serverOf(config), limits: () => this.limits(id) ?? defaultLimits(config.baseUrl) } : null;
  }

  /** A text provider's key as it is, for "use the same key". */
  async rawKey(id: string): Promise<string | undefined> {
    const config = this.providers.find((p) => p.id === id);
    return config ? (await this.instance(config)).apiKey : undefined;
  }

  /** A provider's key and headers as they are, for its speech-to-text (dictation, ARCHITECTURE §27). */
  async credentials(id: string): Promise<{ apiKey?: string; headers: Record<string, string> } | undefined> {
    const config = this.providers.find((p) => p.id === id);
    if (!config) return undefined;
    const { apiKey, headers } = await this.instance(config);
    return { ...(apiKey ? { apiKey } : {}), headers };
  }

  /**
   * A subscription provider's allowance as it reports it (Mistral Vibe), null where it doesn't. Read for the context
   * popover and the Usage tool, so a reading is kept for half a minute rather than asked for on every look.
   */
  async planUsage(id: string): Promise<PlanUsage | null> {
    const config = this.providers.find((p) => p.id === id);
    if (!config?.enabled) return null;
    const kept = this.plans.get(id);
    if (kept && Date.now() - kept.at < PLAN_USAGE_TTL_MS) return kept.usage;
    const adapter = await this.adapterFor(config);
    const usage = (await adapter.planUsage?.(AbortSignal.timeout(10_000)).catch(() => null)) ?? null;
    this.plans.set(id, { at: Date.now(), usage });
    return usage;
  }

  /** Makes a local text server unload its models, so an image job has the GPU. A text request loads them again. */
  async freeGpu(id: string, signal: AbortSignal): Promise<void> {
    const config = this.providers.find((p) => p.id === id);
    if (config?.type !== 'ollama') return;
    const { fetch } = this.deps.adapterDeps;
    const base = config.baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/ps`, { method: 'GET', signal });
    if (!res.ok) return;
    const loaded = ((await res.json()) as { models?: { name?: string }[] }).models ?? [];
    await Promise.all(loaded.flatMap((m) => (m.name ? [fetch(`${base}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: m.name, keep_alive: 0 }), signal })] : [])));
  }

  // ------------------------------------------------------- add-provider flow

  async test(draft: ProviderDraft): Promise<{ status: ProviderStatus; models: ModelInfo[] }> {
    const rawKey = draft.apiKeyFromEnv ? this.deps.env[draft.apiKeyFromEnv] : draft.apiKey;
    const adapter = this.deps.createAdapter(await this.instance({ ...draft, apiKey: undefined }, rawKey), this.deps.adapterDeps);
    const health: HealthResult = await adapter.health(AbortSignal.timeout(HEALTH_TIMEOUT_MS)).catch((error: unknown) => ({ ok: false, latencyMs: null, warnings: [], error: checkError(error, draft.baseUrl, HEALTH_TIMEOUT_MS) }));
    const models = health.ok ? await adapter.listModels(AbortSignal.timeout(DISCOVERY_TIMEOUT_MS)).catch(() => [] as DiscoveredModel[]) : [];
    const overrides = this.deps.settings.effective.models.overrides;
    return {
      status: { ...health, providerId: draft.id, modelCount: models.length, checkedAt: Date.now() },
      models: models.map((m) => applyOverrides(m, overrides, draft.type)),
    };
  }

  /** Stores the key in the secret store and writes the provider (with a secret reference) to settings. */
  async save(draft: ProviderDraft): Promise<ProviderConfig> {
    // The personal providers' id shape is theirs alone, so a ref never means two providers.
    if (isPersonalProviderId(draft.id) || (await this.deps.personal?.repo.get(draft.id))) throw new Error(`"${draft.id}" can't be a provider id: choose another.`);
    const rawKey = draft.apiKeyFromEnv ? this.deps.env[draft.apiKeyFromEnv] : draft.apiKey;
    const existing = this.providers.find((p) => p.id === draft.id);
    let apiKey = existing?.apiKey;
    if (rawKey) {
      const secretId = await this.deps.secrets.set({ id: `provider-${draft.id}`, label: `${draft.name} API key`, kind: 'api_key', value: rawKey });
      apiKey = `\${secret:${secretId}}`;
    }
    const config: ProviderConfig = {
      id: draft.id,
      type: draft.type,
      name: draft.name,
      baseUrl: draft.baseUrl.replace(/\/+$/, ''),
      headers: draft.headers ?? {},
      enabled: draft.enabled ?? true,
      ...(apiKey ? { apiKey } : {}),
      ...(draft.vramGiB !== undefined ? { vramGiB: draft.vramGiB } : {}),
      ...(draft.parallelRequests ? { parallelRequests: draft.parallelRequests } : {}),
      ...(draft.modelsAtOnce ? { modelsAtOnce: draft.modelsAtOnce } : {}),
    };
    const list = this.providers.filter((p) => p.id !== draft.id);
    const index = existing ? this.providers.findIndex((p) => p.id === draft.id) : list.length;
    list.splice(index, 0, config);
    this.known.set(config.id, configKey(config));
    await this.deps.settings.set('global', ['providers'], list);
    this.adapters.delete(draft.id);
    await this.refresh(draft.id);
    return config;
  }

  async remove(id: string): Promise<void> {
    const remaining = this.providers.filter((p) => p.id !== id);
    this.known.delete(id);
    await this.deps.settings.set('global', ['providers'], remaining);
    this.adapters.delete(id);
    this.statuses.delete(id);
    this.reported.delete(id);
    await this.deps.db.delete(modelCache).where(eq(modelCache.providerId, id));
    if (await this.deps.secrets.has(`provider-${id}`)) await this.deps.secrets.delete(`provider-${id}`);
    this.emit('status', this.statusList());
    this.emit('models', await this.listModels());
  }

  /** Finds local servers on default ports and API keys in the environment (values are never returned). */
  async detect(): Promise<DetectedProvider[]> {
    const configured = new Set(this.providers.map((p) => `${p.type}|${p.baseUrl}`));
    const found: DetectedProvider[] = (await detectLocalServers(this.deps.adapterDeps.fetch, configured)).map((s) => ({ ...s, via: 'port' as const }));
    for (const [envVar, type] of [['ANTHROPIC_API_KEY', 'anthropic'], ['OPENAI_API_KEY', 'openai']] as const) {
      if (this.deps.env[envVar] && !this.providers.some((p) => p.type === type)) {
        found.push({ type, baseUrl: DEFAULT_BASE_URLS[type], label: PROVIDER_LABELS[type], via: 'env', envVar });
      }
    }
    return found.sort((a, b) => a.label.localeCompare(b.label));
  }

  // ------------------------------------------------------ personal providers

  /** The person's own provider `id`; null when it isn't theirs (or there is none). */
  private async ownPersonal(id: string, userId: string | null | undefined): Promise<PersonalRow | null> {
    const row = userId && this.deps.personal ? await this.deps.personal.repo.get(id) : null;
    return row && row.userId === userId ? row : null;
  }

  private requirePersonal(): PersonalAccess {
    if (!this.deps.personal) throw new Error('Models on your computers need an Atelier server.');
    return this.deps.personal;
  }

  /** Its computer is connected and lends it. */
  private online(row: PersonalRow): boolean {
    return this.deps.personal?.lends(row.userId, row.deviceId, row.id) ?? false;
  }

  private personalKey(row: PersonalRow): Promise<string | undefined> {
    return this.deps.secrets.forUser(row.userId, personalKeyId(row.userId, row.id));
  }

  /** Requests go out from the person's computer, never through the request inspector (they are the person's own). */
  private personalDeps(row: PersonalRow): AdapterDeps {
    const personal = this.requirePersonal();
    return { ...this.deps.adapterDeps, fetch: personal.fetch(row.userId, row.deviceId, row.id) };
  }

  /** The person's own models, under their computer's name; `available` false while it isn't connected. */
  async personalModels(userId: string): Promise<ModelInfo[]> {
    if (!this.deps.personal) return [];
    const rows = (await this.deps.personal.repo.list(userId)).filter((r) => r.enabled);
    if (rows.length === 0) return [];
    const cached = await this.deps.db.select().from(modelCache).where(inArray(modelCache.providerId, rows.map((r) => r.id))).all();
    const toolCalling = await this.deps.personal.toolCalling(userId);
    return rows.flatMap((row) => {
      const config = personalConfig(row);
      const extra = { personal: personalTag(row), available: this.online(row) };
      return cached
        .filter((c) => c.providerId === row.id)
        .map((c) => ({ ...this.personalInfo(c.info as unknown as DiscoveredModel, config, toolCalling), ...extra }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
    });
  }

  private personalInfo(model: DiscoveredModel, config: ProviderConfig, toolCalling: Record<string, ToolSupport | undefined>): ModelInfo {
    const tools = toolCalling[model.ref];
    return applyOverrides(this.calculated(model, config), tools ? { [model.ref]: { toolCalling: tools } } : {}, config.type);
  }

  /**
   * A personal model, for its owner only: anyone else is told it isn't available, as if it didn't exist. Its computer
   * must be connected; a turn on it isn't moved to another model.
   */
  private async resolvePersonal(ref: string, providerId: string, modelId: string, userId: string | null | undefined): Promise<ResolvedModel> {
    const row = await this.ownPersonal(providerId, userId);
    if (!row) throw new ModelUnavailableError(`${ref} isn't available.`, 'settings/models');
    if (!row.enabled) throw new ModelUnavailableError(`${row.name} is turned off.`, 'settings/personal-models');
    if (!this.online(row)) throw new ModelUnavailableError(`${row.name} runs on ${deviceLabel(row)}, which isn't connected.`, 'settings/personal-models');
    const config = personalConfig(row);
    const cached = (await this.deps.db.select().from(modelCache).where(eq(modelCache.providerId, providerId)).all()).find((r) => r.modelId === modelId);
    const base: DiscoveredModel = cached ? (cached.info as unknown as DiscoveredModel) : fallbackModel(config, modelId);
    const info: ModelInfo = { ...this.personalInfo(base, config, await this.deps.personal!.toolCalling(row.userId)), personal: personalTag(row), available: true };
    const adapter = await this.adapterFor(config, row);
    return { adapter: info.capabilities.tools === 'prompted' ? this.prompted(adapter) : adapter, info };
  }

  /** The person's own providers, with whether each computer is connected and the last check. */
  async personalProviders(userId: string): Promise<PersonalProvider[]> {
    if (!this.deps.personal) return [];
    const rows = await this.deps.personal.repo.list(userId);
    return Promise.all(
      rows.map(async (row) => {
        const status = this.statuses.get(row.id);
        const limits = this.limitsOf(personalConfig(row));
        return {
          id: row.id,
          type: row.type,
          name: row.name,
          baseUrl: row.baseUrl,
          enabled: row.enabled,
          deviceId: row.deviceId,
          deviceName: row.deviceName ?? 'A removed computer',
          online: this.online(row),
          hasKey: await this.deps.secrets.has(personalKeyId(row.userId, row.id)),
          ...row.options,
          ...(status ? { status: { ...status, queue: { parallel: limits.parallel, modelsAtOnce: Number.isFinite(limits.modelsAtOnce) ? limits.modelsAtOnce : null } } } : {}),
          createdAt: row.createdAt,
        };
      }),
    );
  }

  /** The row a draft makes on `deviceId` (or its existing one's computer); refuses an id that is someone else's. */
  private async personalDraft(userId: string, deviceId: string | null, draft: PersonalProviderDraft): Promise<{ row: PersonalRow; existing: PersonalRow | null }> {
    const personal = this.requirePersonal();
    const existing = await personal.repo.get(draft.id);
    if ((existing && existing.userId !== userId) || this.providers.some((p) => p.id === draft.id) || (await personal.imageServer(draft.id))) throw new Error('That provider id is taken: add it again.');
    const device = existing?.deviceId ?? deviceId;
    if (!device) throw new Error('Add models on your computer from the desktop app there.');
    const options = {
      ...(draft.parallelRequests ? { parallelRequests: draft.parallelRequests } : {}),
      ...(draft.modelsAtOnce ? { modelsAtOnce: draft.modelsAtOnce } : {}),
      ...(draft.vramGiB !== undefined ? { vramGiB: draft.vramGiB } : {}),
    };
    const row: PersonalRow = {
      id: draft.id,
      userId,
      deviceId: device,
      type: draft.type,
      name: draft.name,
      baseUrl: draft.baseUrl.replace(/\/+$/, ''),
      options,
      enabled: draft.enabled ?? existing?.enabled ?? true,
      createdAt: existing?.createdAt ?? Date.now(),
      deviceName: existing?.deviceName ?? null,
      devicePlatform: existing?.devicePlatform ?? null,
    };
    return { row, existing };
  }

  /** Checks a draft from its computer before it is saved: health, then its models. */
  async testPersonal(userId: string, deviceId: string | null, draft: PersonalProviderDraft): Promise<{ status: ProviderStatus; models: ModelInfo[] }> {
    const { row, existing } = await this.personalDraft(userId, deviceId, draft);
    const config = personalConfig(row);
    const adapter = this.deps.createAdapter(await this.instance(config, draft.apiKey ?? (existing ? await this.personalKey(existing) : undefined)), this.personalDeps(row));
    const health: HealthResult = await adapter.health(AbortSignal.timeout(HEALTH_TIMEOUT_MS)).catch((error: unknown) => ({ ok: false, latencyMs: null, warnings: [], error: checkError(error, draft.baseUrl, HEALTH_TIMEOUT_MS) }));
    const models = health.ok ? await adapter.listModels(AbortSignal.timeout(DISCOVERY_TIMEOUT_MS)).catch(() => [] as DiscoveredModel[]) : [];
    return {
      status: { ...health, providerId: draft.id, modelCount: models.length, checkedAt: Date.now() },
      models: models.map((m) => applyOverrides(m, {}, config.type)),
    };
  }

  /** Adds or edits one of the person's own providers (a new one on `deviceId`); its key becomes their own secret. */
  async savePersonal(userId: string, deviceId: string | null, draft: PersonalProviderDraft): Promise<PersonalProvider> {
    const personal = this.requirePersonal();
    const { row } = await this.personalDraft(userId, deviceId, draft);
    if (draft.apiKey) await this.deps.secrets.set({ id: personalKeyId(userId, draft.id), label: `${draft.name} API key`, kind: 'api_key', value: draft.apiKey });
    const { deviceName: _, devicePlatform: __, ...stored } = row;
    await personal.repo.put(stored);
    this.adapters.delete(draft.id);
    await this.refreshPersonal(userId, draft.id);
    return (await this.personalProviders(userId)).find((p) => p.id === draft.id)!;
  }

  async removePersonal(userId: string, id: string): Promise<void> {
    const personal = this.requirePersonal();
    if (!(await this.ownPersonal(id, userId))) throw new Error('That provider is gone.');
    await personal.repo.remove(id);
    this.adapters.delete(id);
    this.statuses.delete(id);
    this.reported.delete(id);
    this.reachable.delete(id);
    await this.deps.db.delete(modelCache).where(eq(modelCache.providerId, id));
    if (await this.deps.secrets.has(personalKeyId(userId, id))) await this.deps.secrets.delete(personalKeyId(userId, id));
    this.emit('personalModels', userId);
  }

  /** Re-checks the person's providers (or one) on their computers that are connected, and tells their windows. */
  async refreshPersonal(userId: string, id?: string): Promise<PersonalProvider[]> {
    if (!this.deps.personal) return [];
    const rows = (await this.deps.personal.repo.list(userId)).filter((r) => r.enabled && (!id || r.id === id) && this.online(r));
    for (const r of rows) this.reachable.add(r.id);
    await Promise.all(rows.map((r) => this.refreshOne(personalConfig(r), r)));
    this.emit('personalModels', userId);
    return this.personalProviders(userId);
  }

  /**
   * One of the person's computers came, went, or changed what it lends: their own models there become available or
   * not, and one that just came back is discovered again (its models may have changed meanwhile).
   */
  async devicesChanged(userId: string): Promise<void> {
    if (!this.deps.personal) return;
    const rows = await this.deps.personal.repo.list(userId);
    if (rows.length === 0) return;
    const back = rows.filter((r) => r.enabled && this.online(r) && !this.reachable.has(r.id));
    for (const r of rows) {
      if (r.enabled && this.online(r)) this.reachable.add(r.id);
      else this.reachable.delete(r.id);
    }
    await Promise.all(back.map((r) => this.refreshOne(personalConfig(r), r)));
    this.emit('personalModels', userId);
  }

  /** One-shot native tool-call test; records the result as an override so the picker shows it. */
  async probeTools(ref: string, userId?: string | null): Promise<{ native: boolean; detail: string }> {
    const { adapter, info } = await this.resolve(ref, userId);
    const signal = AbortSignal.timeout(60_000);
    let called = false;
    let error = '';
    for await (const ev of adapter.stream({
      model: info.modelId,
      system: [{ text: 'You are testing tool calling. Always call the provided tool.' }],
      messages: [{ id: 'p', sessionId: 'p', parentId: null, role: 'user', parts: [{ type: 'text', text: 'What is the weather in Paris? Use the tool.' }], model: null, usage: null, stopReason: null, error: null, kind: 'normal', summarizesThroughId: null, createdAt: Date.now() }],
      tools: [{ name: 'get_weather', description: 'Get the current weather for a city.', inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }],
      maxOutputTokens: 512,
      effort: null,
      contextLength: info.contextLength,
      signal,
    })) {
      if (ev.type === 'tool_call_end' && ev.input && typeof ev.input === 'object') called = true;
      if (ev.type === 'finish' && ev.error) error = ev.error.message;
    }
    // A person's own model's result is theirs (their prefs); the admin's settings hold the shared models'.
    if (info.personal && userId && this.deps.personal) {
      await this.deps.personal.setToolCalling(userId, ref, called ? 'native' : 'prompted');
      this.emit('personalModels', userId);
    } else {
      await this.deps.settings.set('global', ['models', 'overrides', ref, 'toolCalling'], called ? 'native' : 'prompted');
      this.emit('models', await this.listModels());
    }
    return { native: called, detail: called ? 'The model returned a native tool call.' : error || 'No native tool call; switched to prompted tool calling.' };
  }
}

/**
 * `type` is the provider's kind, for the automatic prompt size (a local server never gets Max); without it the choice is
 * made as for a cloud provider.
 */
export function applyOverrides(m: DiscoveredModel, overrides: Settings['models']['overrides'], type?: ProviderType): ModelInfo {
  const o = overrides[m.ref] ?? {};
  const tools = o.toolCalling ?? m.capabilities.tools;
  const contextLength = o.contextLength ?? m.contextLength;
  // The older two-way setting still decides the tier; within it the size is then chosen automatically.
  const tier = o.promptTier ?? m.tier;
  const promptSizeAuto = promptSizeFor({ type: type ?? 'openai-compatible', modelId: m.modelId, tier: m.tier, contextLength, caching: m.capabilities.caching });
  const forTier = (): PromptSize => (tier === 'compact' ? 'light' : promptSizeFor({ type: type ?? 'openai-compatible', modelId: m.modelId, tier, contextLength, caching: m.capabilities.caching }));
  const promptSize = o.promptSize ?? (o.promptTier ? forTier() : promptSizeAuto);
  return {
    ...m,
    displayName: o.displayName ?? m.displayName,
    contextLength,
    maxOutput: o.maxOutputTokens ?? m.maxOutput,
    capabilities: { ...m.capabilities, tools, vision: o.vision ?? m.capabilities.vision },
    tier: tierOfSize(promptSize),
    promptSize,
    promptSizeAuto,
    // Adding a model by id, or giving it a system prompt, says nothing about its capabilities.
    source: Object.keys(o).some((k) => k !== 'manual' && k !== 'systemPrompt') ? 'override' : m.source,
    hidden: o.hidden ?? false,
    favorite: o.favorite ?? false,
    order: o.order ?? 1000,
    ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
  };
}

/** Used when a model is configured or added by id but was never discovered (e.g. provider offline at startup). */
function fallbackModel(config: ProviderConfig, modelId: string): DiscoveredModel {
  const frontier = config.type === 'anthropic' || config.type === 'openai';
  return {
    ref: modelRef(config.id, modelId),
    providerId: config.id,
    modelId,
    displayName: modelId,
    contextLength: frontier ? 200_000 : 32_768,
    maxOutput: frontier ? 32_000 : 8192,
    capabilities: { tools: 'native', vision: frontier, pdf: config.type === 'anthropic', reasoning: frontier ? 'effort' : 'none', caching: config.type === 'anthropic' },
    tier: tierFor(config.type, modelId),
    source: 'default',
  };
}
