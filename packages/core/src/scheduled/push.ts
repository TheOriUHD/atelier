/** Notifications to people's browsers with the page closed (web-push.ts): who gets them, and the server's own key. */
import { and, eq } from 'drizzle-orm';
import type { DeviceNotice } from '@atelier/protocol';
import { PUSH_KEY_SECRET, type SecretStore } from '../secrets/secret-store.ts';
import type { Db } from '../store/db.ts';
import { pushSubscriptions } from '../store/schema.ts';
import { resolvePublicHost, type Lookup, type PinnedInit } from '../tools/address-guard.ts';
import { createVapidKeys, PUSH_MAX_BYTES, pushRequest, type PushTarget, type VapidKeys } from './web-push.ts';

/** Browsers one person has notified, at most: the oldest gives way. */
const MAX_PER_USER = 20;

export interface PushDeps {
  db: Db;
  secrets: Pick<SecretStore, 'get' | 'set'>;
  fetch(url: string, init: PinnedInit): Promise<Response>;
  lookup?: Lookup;
  warn(message: string, data?: Record<string, unknown>): void;
}

export class PushService {
  private keys: Promise<VapidKeys> | null = null;

  constructor(private readonly deps: PushDeps) {}

  async publicKey(): Promise<string> {
    return (await this.vapid()).publicKey;
  }

  async subscribe(userId: string, authSessionId: string | null, target: PushTarget): Promise<void> {
    // The server will send requests there: only to a public HTTPS address.
    const url = URL.parse(target.endpoint);
    if (!url || url.protocol !== 'https:' || url.username || url.password) throw new Error('A push address must be a public https address.');
    await resolvePublicHost(url.hostname, false, this.deps.lookup);
    const key = Buffer.from(target.p256dh, 'base64url');
    if (key.length !== 65 || key[0] !== 4 || Buffer.from(target.auth, 'base64url').length !== 16) throw new Error('The browser’s push keys are not valid.');
    const row = { userId, authSessionId, p256dh: target.p256dh, auth: target.auth };
    await this.deps.db
      .insert(pushSubscriptions)
      .values({ endpoint: target.endpoint, ...row, createdAt: Date.now() })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: row });
    const mine = (await this.of(userId)).sort((a, b) => b.createdAt - a.createdAt);
    for (const old of mine.slice(MAX_PER_USER)) await this.drop(old.endpoint);
  }

  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await this.deps.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  /** Sends to every browser of the person; returns how many took it. One that is gone for good is forgotten. */
  async send(userId: string, notice: DeviceNotice): Promise<number> {
    const targets = await this.of(userId);
    if (!targets.length) return 0;
    const keys = await this.vapid();
    let payload = notice;
    while (Buffer.byteLength(JSON.stringify(payload)) > PUSH_MAX_BYTES && payload.body) payload = { ...payload, body: `${payload.body.slice(0, Math.floor(payload.body.length / 2))}…` };
    const sent = await Promise.all(
      targets.map(async (target) => {
        try {
          const pin = await resolvePublicHost(new URL(target.endpoint).hostname, false, this.deps.lookup);
          const res = await this.deps.fetch(target.endpoint, { ...pushRequest(target, payload, keys), redirect: 'manual', pin, signal: AbortSignal.timeout(20_000) });
          await res.body?.cancel();
          if (res.status === 404 || res.status === 410) await this.drop(target.endpoint);
          else if (!res.ok) this.deps.warn('a push service refused a notification', { service: new URL(target.endpoint).host, status: res.status });
          return res.ok;
        } catch (e) {
          this.deps.warn('a notification could not be pushed', { service: new URL(target.endpoint).host, error: e instanceof Error ? e.message : String(e) });
          return false;
        }
      }),
    );
    return sent.filter(Boolean).length;
  }

  private of(userId: string) {
    return this.deps.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).all();
  }

  private async drop(endpoint: string): Promise<void> {
    await this.deps.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  }

  private vapid(): Promise<VapidKeys> {
    this.keys ??= (async () => {
      const stored = await this.deps.secrets.get(PUSH_KEY_SECRET);
      if (stored) return JSON.parse(stored) as VapidKeys;
      const made = createVapidKeys();
      await this.deps.secrets.set({ id: PUSH_KEY_SECRET, label: 'Push notifications', kind: 'api_key', value: JSON.stringify(made) });
      return made;
    })();
    this.keys.catch(() => (this.keys = null));
    return this.keys;
  }
}
