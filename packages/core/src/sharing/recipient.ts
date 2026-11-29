/**
 * The recipient's side of a shared provider (sharing/protocol.ts): redeeming a share code, and one encrypted channel
 * per shared provider over which its model requests go to the sharer's Atelier and the replies come back.
 *
 * What a redemption keeps (one encrypted secret per shared provider, `shared-provider-<id>`): the relay room, the
 * member key the sharer handed out, the sharer's device key (pinned: no one else can answer as the sharer), this
 * Atelier's own key for the share, and the last terms and models the sharer sent. No credential of the provider's.
 */
import { randomUUID } from 'node:crypto';
import type { Message } from '@atelier/protocol';
import { generateStaticKey, parseStaticKey, serializeStaticKey, type StaticKey } from '../coop/channel.ts';
import { pskFromSecret } from '../coop/invite.ts';
import type { ChatRequest, StreamEvent } from '../providers/types.ts';
import { blobsOf, parseShareCode, type RequestOverWire, type SharedModel, type ShareTerms, type ToRecipient, type ToSharer } from './protocol.ts';

export interface SharedLinkRecord {
  relayUrl: string;
  roomId: string;
  memberSecret: string;
  hostKey: string;
  /** This Atelier's device key for the share, serialized. */
  staticKey: string;
  share: ShareTerms;
  models: SharedModel[];
  /** Set once the sharer ended it (or it ran out of time): the provider stays, showing why. */
  ended?: string;
}

export interface ChannelPort {
  readonly remoteKey: string;
  send(message: unknown): Promise<void>;
  onMessage(listener: (message: unknown) => void): () => void;
  onClose(listener: (reason: string) => void): () => void;
  close(): void;
}

export interface JoinPort {
  (opts: { relayUrl: string; roomId: string; psk: Uint8Array; staticKey: StaticKey; name: string; version: string; hostKey?: string; timeoutMs?: number }): Promise<ChannelPort>;
}

/** Redeems a code: joins the sharer's room with it and waits for the welcome, which holds this device's own key. */
export async function redeemShareCode(text: string, deps: { relayUrl: string | null; join: JoinPort; name: string; version: string; timeoutMs?: number }): Promise<SharedLinkRecord> {
  const code = parseShareCode(text);
  if (!code) throw new Error('That is not a share code. It starts with "atelier-share:".');
  if (!deps.relayUrl) throw new Error('Shared providers need the co-op relay, which is turned off here (ATELIER_COOP_RELAY).');
  const staticKey = generateStaticKey();
  let channel: ChannelPort;
  try {
    channel = await deps.join({ relayUrl: deps.relayUrl, roomId: code.roomId, psk: pskFromSecret(code.secret), staticKey, name: deps.name, version: deps.version, timeoutMs: deps.timeoutMs ?? 30_000 });
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    throw new Error(/closed|refused|room/i.test(text) ? 'This code is no longer valid: it was used already, its five minutes are over, or the share was withdrawn.' : `The sharer’s Atelier could not be reached: ${text}`, { cause: e });
  }
  try {
    const welcome = await new Promise<Extract<ToRecipient, { t: 'welcome' }>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The sharer’s Atelier did not answer in time.')), deps.timeoutMs ?? 30_000);
      channel.onMessage((m) => {
        const message = m as ToRecipient;
        if (message?.t === 'welcome' && typeof message.memberSecret === 'string') {
          clearTimeout(timer);
          resolve(message);
        } else if (message?.t === 'ended') {
          clearTimeout(timer);
          reject(new Error(`The share has ended: ${message.reason}`));
        }
      });
      channel.onClose(() => {
        clearTimeout(timer);
        reject(new Error('This code is no longer valid: it was used already, its five minutes are over, or the share was withdrawn.'));
      });
    });
    pskFromSecret(welcome.memberSecret);
    return { relayUrl: deps.relayUrl, roomId: code.roomId, memberSecret: welcome.memberSecret, hostKey: channel.remoteKey, staticKey: serializeStaticKey(staticKey), share: welcome.share, models: welcome.models };
  } finally {
    channel.close();
  }
}

interface Pending {
  push(event: StreamEvent): void;
  models?(models: SharedModel[], share: ShareTerms): void;
}

/** One shared provider's channel to the sharer, opened when a request needs it and kept while it works. */
export class SharedLink {
  private channel: Promise<ChannelPort> | null = null;
  private readonly pending = new Map<string, Pending>();

  constructor(
    private record: SharedLinkRecord,
    private readonly deps: {
      join: JoinPort;
      name: string;
      version: string;
      /** The record changed (new terms, models, or the share ended): keep it. */
      save(record: SharedLinkRecord): Promise<void>;
      readBlob(sha: string): Promise<Uint8Array>;
    },
  ) {}

  get terms(): SharedLinkRecord {
    return this.record;
  }

  private connect(): Promise<ChannelPort> {
    if (this.record.ended) return Promise.reject(new Error(`This share has ended: ${this.record.ended}`));
    this.channel ??= this.deps
      .join({ relayUrl: this.record.relayUrl, roomId: this.record.roomId, psk: pskFromSecret(this.record.memberSecret), staticKey: parseStaticKey(this.record.staticKey), name: this.deps.name, version: this.deps.version, hostKey: this.record.hostKey, timeoutMs: 20_000 })
      .then((channel) => {
        channel.onMessage((m) => this.receive(m as ToRecipient));
        channel.onClose((reason) => {
          this.channel = null;
          // The sharer says why before it closes (`ended`): let that message land first.
          setTimeout(() => {
            const closed = reason === 'removed' || reason === 'room-closed';
            if (closed) void this.end('The share was ended by the person who shared it.');
            const why = this.record.ended ?? (closed ? 'The share was ended by the person who shared it.' : null);
            for (const [id, p] of this.pending) {
              p.push({ type: 'finish', reason: 'error', error: { code: why ? 'provider_auth' : 'provider_offline', message: why ? `This share has ended: ${why}` : 'The connection to the sharer’s Atelier dropped.', retryable: !why } });
              this.pending.delete(id);
            }
          }, 150);
        });
        return channel;
      })
      .catch((e: unknown) => {
        this.channel = null;
        const text = e instanceof Error ? e.message : String(e);
        if (/room.*closed|removed|refused/i.test(text)) void this.end('The share was ended, or the sharer’s Atelier was away for more than a day.');
        throw new Error(/closed|removed|refused/i.test(text) ? (this.record.ended ?? text) : `The sharer’s Atelier is not reachable right now (it may be closed): ${text}`, { cause: e });
      });
    return this.channel;
  }

  private async end(reason: string): Promise<void> {
    if (this.record.ended) return;
    this.record = { ...this.record, ended: reason };
    await this.deps.save(this.record);
  }

  private receive(message: ToRecipient): void {
    if (!message || typeof message !== 'object') return;
    if (message.t === 'event') this.pending.get(message.id)?.push(message.event);
    else if (message.t === 'models') this.pending.get(message.id)?.models?.(message.models, message.share);
    else if (message.t === 'status') {
      this.record = { ...this.record, share: message.share };
      void this.deps.save(this.record);
    } else if (message.t === 'ended') void this.end(message.reason);
  }

  /** The models the share offers now; the last known ones when the sharer can't be reached. */
  async models(timeoutMs = 15_000): Promise<SharedModel[]> {
    let channel: ChannelPort;
    try {
      channel = await this.connect();
    } catch {
      return this.record.ended ? [] : this.record.models;
    }
    const id = randomUUID();
    const answer = await new Promise<{ models: SharedModel[]; share: ShareTerms } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      this.pending.set(id, { push: () => undefined, models: (models, share) => (clearTimeout(timer), resolve({ models, share })) });
      channel.send({ t: 'models', id } satisfies ToSharer).catch(() => resolve(null));
    }).finally(() => this.pending.delete(id));
    if (!answer) return this.record.models;
    this.record = { ...this.record, models: answer.models, share: answer.share };
    await this.deps.save(this.record);
    return answer.models;
  }

  async *stream(request: ChatRequest): AsyncIterable<StreamEvent> {
    if (this.record.ended) {
      yield { type: 'finish', reason: 'error', error: { code: 'provider_auth', message: `This share has ended: ${this.record.ended}`, fix: 'settings/providers', retryable: false } };
      return;
    }
    let channel: ChannelPort;
    try {
      channel = await this.connect();
    } catch (e) {
      yield { type: 'finish', reason: 'error', error: { code: this.record.ended ? 'provider_auth' : 'provider_offline', message: e instanceof Error ? e.message : String(e), retryable: !this.record.ended } };
      return;
    }
    const id = randomUUID();
    const queue: StreamEvent[] = [];
    let wake: (() => void) | null = null;
    this.pending.set(id, { push: (event) => (queue.push(event), wake?.()) });
    const abort = () => {
      void channel.send({ t: 'cancel', id } satisfies ToSharer).catch(() => undefined);
      queue.push({ type: 'finish', reason: 'aborted' });
      wake?.();
    };
    request.signal.addEventListener('abort', abort, { once: true });
    try {
      const { signal: _signal, queue: _queue, ...wire } = request;
      const blobs: Record<string, string> = {};
      for (const sha of blobsOf(request.messages as Message[])) blobs[sha] = Buffer.from(await this.deps.readBlob(sha)).toString('base64');
      await channel.send({ t: 'chat', id, request: wire satisfies RequestOverWire, blobs } satisfies ToSharer);
      for (;;) {
        while (queue.length) {
          const event = queue.shift()!;
          yield event;
          if (event.type === 'finish') return;
        }
        await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
      }
    } catch (e) {
      yield { type: 'finish', reason: 'error', error: { code: 'provider_offline', message: e instanceof Error ? e.message : String(e), retryable: true } };
    } finally {
      request.signal.removeEventListener('abort', abort);
      this.pending.delete(id);
    }
  }

  close(): void {
    void this.channel?.then((c) => c.close()).catch(() => undefined);
    this.channel = null;
  }
}
