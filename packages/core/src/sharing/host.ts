/**
 * The sharer's side of a shared provider (sharing/protocol.ts): the shares this Atelier gave out, a relay room for
 * each, and the requests their recipients send. A recipient's request runs on this Atelier's own adapter for the
 * provider, exactly as one of its own would, and only the reply's events go back. Nothing of the provider's
 * configuration (its address, key, headers or sign-in) is ever sent.
 *
 * What is checked, here and only here (the recipient's Atelier can't be trusted to): the share is active, not past its
 * end, within its token and spend limits, the model is one it offers, the recipient's device key is the one pinned at
 * redemption, at most `SHARE_PARALLEL` requests run at once and `SHARE_REQUESTS_PER_MINUTE` start in a minute, and
 * every image or file a request refers to came with it (so a request can't make the model read one of this
 * Atelier's own files by naming its hash).
 *
 * The shares are kept as one encrypted record in the secret store (`provider-shares`), the relay tokens and keys with
 * them. Revoking ends the room on the relay, so the recipient's key is worth nothing from that moment.
 */
import { randomUUID } from 'node:crypto';
import { PLAN_USAGE_TYPES, SHAREABLE_PLAN_TYPES, SHAREABLE_PROVIDER_TYPES, type ModelInfo, type Price, type ProviderType } from '@atelier/protocol';
import type { StaticKey } from '../coop/channel.ts';
import { newInviteSecret, pskFromSecret } from '../coop/invite.ts';
import { costOf } from '../providers/prices.ts';
import type { ChatRequest, ProviderAdapter, StreamEvent } from '../providers/types.ts';
import { blobsOf, makeShareCode, readBlobs, SHARE_CODE_TTL_MS, SHARE_PARALLEL, SHARE_REQUESTS_PER_MINUTE, type SharedModel, type ShareTerms, type ToRecipient, type ToSharer } from './protocol.ts';

/** Provider kinds that may be shared (protocol: `SHAREABLE_PROVIDER_TYPES`); plans only with the sharer's explicit yes. */
export const SHAREABLE_TYPES: ReadonlySet<ProviderType> = new Set(SHAREABLE_PROVIDER_TYPES);

export type ShareState = 'pending' | 'active' | 'ended';

export interface ShareRecord {
  id: string;
  providerId: string;
  /** Who it is for, as the sharer wrote it. */
  label: string;
  /** Model ids it offers; null: every model of the provider that isn't hidden. */
  models: string[] | null;
  createdAt: number;
  /** The code can be redeemed until then. */
  codeExpiresAt: number;
  endsAt: number | null;
  maxTokens: number | null;
  maxCostUsd: number | null;
  /** A plan: requests stop once its allowance is this many percent used. */
  maxPlanPercent?: number | null;
  usedTokens: number;
  usedCostUsd: number;
  requests: number;
  lastUsedAt: number | null;
  state: ShareState;
  endedReason?: string;
  endedAt?: number;
  /** The recipient: its Atelier's name for itself and its device key, from the redemption on. */
  recipientName?: string;
  recipientKey?: string;
  relayUrl: string;
  roomId: string;
  hostToken: string;
  inviteSecret?: string;
  memberSecret?: string;
}

/** A share as the sharer's settings show it: no tokens or keys. */
export type ShareView = Omit<ShareRecord, 'hostToken' | 'inviteSecret' | 'memberSecret' | 'recipientKey' | 'relayUrl' | 'roomId'> & { providerName: string; online: boolean };

export interface PeerPort {
  readonly remoteKey: string;
  readonly pskIndex: number;
  readonly hello: { name: string };
  send(message: unknown): Promise<void>;
  onMessage(listener: (message: unknown) => void): () => void;
  onClose(listener: () => void): () => void;
  close(): void;
}

export interface RoomPort {
  onPeer(listener: (peer: PeerPort) => void): void;
  setPsks(psks: Uint8Array[]): void;
  close(): void;
}

export interface ShareHostDeps {
  load(): Promise<ShareRecord[]>;
  save(records: ShareRecord[]): Promise<void>;
  relayUrl(): string | null;
  createRoom(relayUrl: string): Promise<{ roomId: string; hostToken: string }>;
  deleteRoom(relayUrl: string, roomId: string, hostToken: string): Promise<void>;
  openRoom(opts: { relayUrl: string; roomId: string; hostToken: string; psks: Uint8Array[]; staticKey: StaticKey; knownPeers: string[] }): Promise<RoomPort>;
  staticKey(): Promise<StaticKey>;
  /** The provider's configuration as the sharer has it (only its name and type are used). */
  provider(id: string): { name: string; type: ProviderType; enabled: boolean; local: boolean } | null;
  /** The provider's models, hidden ones included (they are left out here). */
  models(providerId: string): Promise<ModelInfo[]>;
  /** The provider's adapter, as this Atelier's own requests use it. */
  adapter(providerId: string): Promise<ProviderAdapter>;
  price(model: ModelInfo, type: ProviderType): Price | null;
  /** How much of a plan's allowance is used now (its most used window), in percent; null where it doesn't say. */
  planUsedPercent(providerId: string, type: ProviderType): Promise<number | null>;
  /** Images and files a recipient's request carries, readable by the adapter while it runs. */
  lendBlobs(blobs: Map<string, Uint8Array>): () => void;
  sharerName(): Promise<string>;
  /** Something about the shares changed (the settings list reads them again). */
  changed(): void;
  log?(message: string): void;
  now?(): number;
}

interface Live {
  room: RoomPort | null;
  peer: PeerPort | null;
  running: Map<string, AbortController>;
  started: number[];
}

export class ShareHost {
  private records: ShareRecord[] | null = null;
  private readonly live = new Map<string, Live>();
  private saving: Promise<void> = Promise.resolve();
  private loading: Promise<ShareRecord[]> | null = null;

  constructor(private readonly deps: ShareHostDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private async all(): Promise<ShareRecord[]> {
    if (this.records) return this.records;
    this.loading ??= this.deps.load().then((r) => (this.records = r));
    return this.loading;
  }

  private persist(): Promise<void> {
    const snapshot = JSON.parse(JSON.stringify(this.records ?? [])) as ShareRecord[];
    this.saving = this.saving.then(() => this.deps.save(snapshot)).catch((e: unknown) => this.deps.log?.(`Shares could not be saved: ${e instanceof Error ? e.message : String(e)}`));
    this.deps.changed();
    return this.saving;
  }

  /** Opens the rooms of the shares that are still in force (when the backend starts). */
  async start(): Promise<void> {
    for (const record of await this.all()) {
      if (this.expire(record)) continue;
      if (record.state !== 'ended') void this.open(record).catch((e: unknown) => this.deps.log?.(`Share ${record.id} could not reach the relay: ${e instanceof Error ? e.message : String(e)}`));
    }
    await this.persist();
  }

  async list(): Promise<ShareView[]> {
    const records = await this.all();
    let changed = false;
    for (const r of records) changed = this.expire(r) || changed;
    if (changed) await this.persist();
    return records
      .filter((r) => r.state !== 'ended' || (r.endedAt ?? 0) > this.now() - 30 * 86_400_000)
      .map(({ hostToken: _t, inviteSecret: _i, memberSecret: _m, recipientKey: _k, relayUrl: _r, roomId: _room, ...view }) => ({
        ...view,
        providerName: this.deps.provider(view.providerId)?.name ?? view.providerId,
        online: !!this.live.get(view.id)?.peer,
      }));
  }

  /** A new share and its code, which works once, for five minutes. */
  async create(input: { providerId: string; label: string; models: string[] | null; durationMs: number | null; maxTokens: number | null; maxCostUsd: number | null; maxPlanPercent?: number | null; acceptPlanTerms?: boolean }): Promise<{ share: ShareView; code: string; codeExpiresAt: number }> {
    const provider = this.deps.provider(input.providerId);
    if (!provider) throw new Error('That provider is not configured here.');
    if (!SHAREABLE_TYPES.has(provider.type)) throw new Error(`${provider.name} can't be shared: only providers paid per use with your own key can.`);
    const plan = SHAREABLE_PLAN_TYPES.includes(provider.type);
    if (plan && !input.acceptPlanTerms) throw new Error(`Sharing ${provider.name} needs your confirmation that you accept the risk to your plan.`);
    if (input.maxPlanPercent != null && (!plan || !PLAN_USAGE_TYPES.includes(provider.type) || (await this.deps.planUsedPercent(input.providerId, provider.type)) === null))
      throw new Error(`${provider.name} doesn’t report how much of its allowance is used, so that limit can’t be kept. Set a token limit instead.`);
    if (provider.local) throw new Error(`${provider.name} runs on this computer or its network: only hosted providers can be shared.`);
    const relayUrl = this.deps.relayUrl();
    if (!relayUrl) throw new Error('Sharing needs the co-op relay, which is turned off here (ATELIER_COOP_RELAY).');
    const offered = await this.offered(input.providerId, input.models, input.maxCostUsd);
    if (!offered.length) throw new Error(input.maxCostUsd !== null ? 'None of these models has a price Atelier knows, so a spend limit can’t be kept. Set a token limit instead, or set prices in Settings › Models.' : 'None of these models is available.');
    const { roomId, hostToken } = await this.deps.createRoom(relayUrl);
    const inviteSecret = newInviteSecret();
    const now = this.now();
    const record: ShareRecord = {
      id: randomUUID(),
      providerId: input.providerId,
      label: input.label.trim() || 'Someone',
      models: input.models,
      createdAt: now,
      codeExpiresAt: now + SHARE_CODE_TTL_MS,
      endsAt: input.durationMs ? now + input.durationMs : null,
      maxTokens: input.maxTokens,
      maxCostUsd: input.maxCostUsd,
      maxPlanPercent: input.maxPlanPercent ?? null,
      usedTokens: 0,
      usedCostUsd: 0,
      requests: 0,
      lastUsedAt: null,
      state: 'pending',
      relayUrl,
      roomId,
      hostToken,
      inviteSecret,
    };
    (await this.all()).push(record);
    await this.persist();
    try {
      await this.open(record);
    } catch (e) {
      await this.revoke(record.id, 'The relay could not be reached.');
      throw e;
    }
    // An unused code stops working when it expires, also while nobody looks at the list.
    setTimeout(() => void this.list().then(() => this.expired(record)), SHARE_CODE_TTL_MS + 1000).unref?.();
    const share = (await this.list()).find((s) => s.id === record.id)!;
    return { share, code: makeShareCode(roomId, inviteSecret).code, codeExpiresAt: record.codeExpiresAt };
  }

  /** Ends a share: its room on the relay goes, and with it every way in. */
  async revoke(id: string, reason = 'The person who shared it ended it.'): Promise<void> {
    const record = (await this.all()).find((r) => r.id === id);
    if (!record) return;
    await this.end(record, reason);
    await this.persist();
  }

  /** Forgets ended shares (the list keeps them a month otherwise). */
  async forget(id: string): Promise<void> {
    const records = await this.all();
    const i = records.findIndex((r) => r.id === id && r.state === 'ended');
    if (i >= 0) records.splice(i, 1);
    await this.persist();
  }

  /** A provider removed here: its shares end. */
  async providerRemoved(providerId: string): Promise<void> {
    for (const record of await this.all()) if (record.providerId === providerId && record.state !== 'ended') await this.end(record, 'The provider was removed.');
    await this.persist();
  }

  close(): void {
    for (const live of this.live.values()) {
      for (const c of live.running.values()) c.abort();
      live.room?.close();
    }
    this.live.clear();
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  /** Marks a share ended when its code ran out unused or its time is up; true when it changed. */
  private expire(record: ShareRecord): boolean {
    if (record.state === 'pending' && record.codeExpiresAt <= this.now()) {
      void this.end(record, 'The code was not redeemed in time.');
      return true;
    }
    if (record.state === 'active' && record.endsAt !== null && record.endsAt <= this.now()) {
      void this.end(record, 'Its time is up.');
      return true;
    }
    return false;
  }

  private async expired(record: ShareRecord): Promise<void> {
    if (record.state === 'ended') await this.persist();
  }

  private async end(record: ShareRecord, reason: string): Promise<void> {
    if (record.state === 'ended') return;
    record.state = 'ended';
    record.endedReason = reason;
    record.endedAt = this.now();
    const live = this.live.get(record.id);
    this.live.delete(record.id);
    if (live) {
      for (const c of live.running.values()) c.abort();
      await live.peer?.send({ t: 'ended', reason } satisfies ToRecipient).catch(() => undefined);
      live.peer?.close();
      live.room?.setPsks([]);
      live.room?.close();
    }
    delete record.inviteSecret;
    delete record.memberSecret;
    await this.deps.deleteRoom(record.relayUrl, record.roomId, record.hostToken).catch(() => undefined);
  }

  private async open(record: ShareRecord): Promise<void> {
    const psks = this.psks(record);
    const live: Live = { room: null, peer: null, running: new Map(), started: [] };
    this.live.set(record.id, live);
    const room = await this.deps.openRoom({ relayUrl: record.relayUrl, roomId: record.roomId, hostToken: record.hostToken, psks, staticKey: await this.deps.staticKey(), knownPeers: record.recipientKey ? [record.recipientKey] : [] });
    if (this.live.get(record.id) !== live || record.state === 'ended') {
      room.close();
      return;
    }
    live.room = room;
    room.onPeer((peer) => void this.admit(record, live, peer));
  }

  private psks(record: ShareRecord): Uint8Array[] {
    if (record.state === 'active' && record.memberSecret) return [pskFromSecret(record.memberSecret)];
    if (record.state === 'pending' && record.inviteSecret && record.codeExpiresAt > this.now()) return [pskFromSecret(record.inviteSecret)];
    return [];
  }

  private async admit(record: ShareRecord, live: Live, peer: PeerPort): Promise<void> {
    if (record.state === 'pending') {
      // The code, once, in time: this device is the recipient from now on, with a key of its own.
      if (record.codeExpiresAt <= this.now() || !record.inviteSecret) return peer.close();
      const memberSecret = newInviteSecret();
      record.state = 'active';
      record.recipientKey = peer.remoteKey;
      record.recipientName = peer.hello.name.slice(0, 100);
      record.memberSecret = memberSecret;
      delete record.inviteSecret;
      live.room?.setPsks([pskFromSecret(memberSecret)]);
      await this.persist();
      this.serve(record, live, peer);
      await peer.send({ t: 'welcome', memberSecret, share: this.terms(record, await this.deps.sharerName()), models: await this.offered(record.providerId, record.models, record.maxCostUsd) } satisfies ToRecipient);
      return;
    }
    // Only the device that redeemed it, with its own key.
    if (record.state !== 'active' || peer.remoteKey !== record.recipientKey) return peer.close();
    if (this.expire(record)) {
      await this.persist();
      return;
    }
    this.serve(record, live, peer);
  }

  private serve(record: ShareRecord, live: Live, peer: PeerPort): void {
    if (live.peer && live.peer !== peer) live.peer.close();
    live.peer = peer;
    this.deps.changed();
    peer.onClose(() => {
      if (live.peer !== peer) return;
      live.peer = null;
      for (const c of live.running.values()) c.abort();
      live.running.clear();
      this.deps.changed();
    });
    peer.onMessage((raw) => void this.receive(record, live, peer, raw as ToSharer).catch((e: unknown) => this.deps.log?.(`Share ${record.id}: ${e instanceof Error ? e.message : String(e)}`)));
  }

  private terms(record: ShareRecord, sharer: string): ShareTerms {
    return { sharer, provider: this.deps.provider(record.providerId)?.name ?? 'A provider', endsAt: record.endsAt, maxTokens: record.maxTokens, maxCostUsd: record.maxCostUsd, maxPlanPercent: record.maxPlanPercent ?? null, usedTokens: record.usedTokens, usedCostUsd: Math.round(record.usedCostUsd * 10_000) / 10_000 };
  }

  /** The models a share offers: the provider's (not hidden), those named, and with a spend limit only priced ones. */
  private async offered(providerId: string, names: string[] | null, maxCostUsd: number | null): Promise<SharedModel[]> {
    const provider = this.deps.provider(providerId);
    if (!provider?.enabled) return [];
    const models = (await this.deps.models(providerId)).filter((m) => !m.hidden && (!names || names.includes(m.modelId)) && (maxCostUsd === null || this.deps.price(m, provider.type)));
    return models.map((m) => ({
      modelId: m.modelId,
      displayName: m.displayName,
      contextLength: m.contextLength,
      maxOutput: m.maxOutput,
      capabilities: m.capabilities,
      tier: m.tier,
      ...(m.effortLevels ? { effortLevels: m.effortLevels } : {}),
      ...(m.recommendedEffort ? { recommendedEffort: m.recommendedEffort } : {}),
    }));
  }

  /** Why a request can't run now, or null. */
  private refusal(record: ShareRecord): string | null {
    if (record.state !== 'active') return record.endedReason ?? 'This share has ended.';
    if (record.endsAt !== null && record.endsAt <= this.now()) return 'Its time is up.';
    if (record.maxTokens !== null && record.usedTokens >= record.maxTokens) return 'Its token limit is used up.';
    if (record.maxCostUsd !== null && record.usedCostUsd >= record.maxCostUsd) return 'Its spend limit is used up.';
    return null;
  }

  private async receive(record: ShareRecord, live: Live, peer: PeerPort, message: ToSharer): Promise<void> {
    if (!message || typeof message !== 'object' || typeof message.id !== 'string' || message.id.length > 100) return;
    const send = (m: ToRecipient) => peer.send(m).catch(() => undefined);
    const fail = (id: string, code: string, text: string, retryable = false) => send({ t: 'event', id, event: { type: 'finish', reason: 'error', error: { code, message: text, retryable } } });
    if (message.t === 'cancel') return void live.running.get(message.id)?.abort();
    if (message.t === 'models') return void send({ t: 'models', id: message.id, models: await this.offered(record.providerId, record.models, record.maxCostUsd), share: this.terms(record, await this.deps.sharerName()) });
    if (message.t !== 'chat') return;

    const id = message.id;
    const provider0 = this.deps.provider(record.providerId);
    const planUsed = record.maxPlanPercent != null && provider0 ? await this.deps.planUsedPercent(record.providerId, provider0.type) : null;
    const refused = this.refusal(record) ?? (record.maxPlanPercent != null && (planUsed === null || planUsed >= record.maxPlanPercent) ? (planUsed === null ? 'The plan’s usage can’t be read right now, so its limit can’t be kept.' : `The plan is ${Math.round(planUsed)}% used; this share stops at ${record.maxPlanPercent}%.`) : null);
    if (refused) {
      if (this.expire(record)) await this.persist();
      return void fail(id, 'provider_quota', refused);
    }
    const now = this.now();
    live.started = live.started.filter((t) => t > now - 60_000);
    if (live.running.size >= SHARE_PARALLEL || live.started.length >= SHARE_REQUESTS_PER_MINUTE) return void fail(id, 'provider_busy', 'Too many requests on this share at once. Wait a moment.', true);
    const request = message.request;
    const provider = this.deps.provider(record.providerId);
    const offered = await this.offered(record.providerId, record.models, record.maxCostUsd);
    if (!provider || !request || typeof request.model !== 'string' || !offered.some((m) => m.modelId === request.model)) return void fail(id, 'model_not_found', 'This share does not offer that model.');
    if (!Array.isArray(request.messages) || !Array.isArray(request.system)) return void fail(id, 'provider_error', 'The request is malformed.');
    // Every image and file it names must come with it: never one of this Atelier's own.
    const blobs = readBlobs(message.blobs && typeof message.blobs === 'object' ? message.blobs : {});
    if (!blobs || [...blobsOf(request.messages)].some((sha) => !blobs.has(sha))) return void fail(id, 'provider_error', 'An image or file of the request did not arrive whole.');

    const model = (await this.deps.models(record.providerId)).find((m) => m.modelId === request.model)!;
    const price = this.deps.price(model, provider.type);
    const controller = new AbortController();
    live.running.set(id, controller);
    live.started.push(now);
    const giveBack = this.deps.lendBlobs(blobs);
    let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    try {
      const adapter = await this.deps.adapter(record.providerId);
      const outputCap = record.maxTokens !== null ? Math.max(1, Math.min(request.maxOutputTokens, record.maxTokens - record.usedTokens)) : request.maxOutputTokens;
      const run: ChatRequest = { ...request, maxOutputTokens: outputCap, signal: controller.signal, queue: { priority: 'foreground' } };
      for await (const event of adapter.stream(run)) {
        if (event.type === 'usage') usage = { input: event.usage.input, output: event.usage.output, cacheRead: event.usage.cacheRead ?? 0, cacheWrite: event.usage.cacheWrite ?? 0 };
        // Thinking replays are this provider's own data: they go back as they are, like the text.
        await send({ t: 'event', id, event: event as StreamEvent });
        if (event.type === 'finish') break;
      }
    } catch (e) {
      await fail(id, 'provider_error', e instanceof Error ? e.message : String(e), true);
    } finally {
      giveBack();
      live.running.delete(id);
      const tokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
      record.usedTokens += tokens;
      record.usedCostUsd += price ? costOf(price, usage) : 0;
      record.requests++;
      record.lastUsedAt = this.now();
      const over = this.refusal(record);
      await this.persist();
      await send({ t: 'status', share: this.terms(record, await this.deps.sharerName()) });
      // Used up: it stays listed as used up, and ends when its time is up (or is revoked); a raised limit would need a new share.
      if (over && record.state === 'active' && (record.maxTokens !== null || record.maxCostUsd !== null)) this.deps.log?.(`Share ${record.id} reached its limit.`);
    }
  }
}
