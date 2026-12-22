/**
 * Notifications on iPhones and iPads with the app closed. Only the app's maker can hand messages to Apple's push service,
 * so they go through Atelier's relay (apps/push). What they say is sealed for the phone: the relay and Apple see the
 * phone's address, the number on the icon and that something happened, never what.
 */
import { createCipheriv, randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { PhoneNotice, PhoneRegistration } from '@atelier/protocol';
import type { Db } from '../store/db.ts';
import { phones } from '../store/schema.ts';

export const PUSH_RELAY = 'https://push.atelierhq.dev';
const MAX_PER_USER = 10;
/** Apple takes 4 KB in all; sealing and base64 add a third. */
const TEXT_MAX = 1_200;

export interface PhonePushDeps {
  db: Db;
  /** Null where it is turned off. */
  relayUrl(): string | null;
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** How many chats need the person: the number on the icon. */
  badge(userId: string): Promise<number>;
  warn(message: string, data?: Record<string, unknown>): void;
}

/** nonce + ciphertext + tag, as CryptoKit's `AES.GCM.SealedBox(combined:)` reads it. */
export function seal(key: string, notice: PhoneNotice): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), nonce);
  return Buffer.concat([nonce, cipher.update(JSON.stringify(notice), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export class PhonePush {
  constructor(private readonly deps: PhonePushDeps) {}

  async register(userId: string, authSessionId: string | null, phone: PhoneRegistration): Promise<void> {
    const row = { userId, authSessionId, key: phone.key, sandbox: phone.sandbox };
    await this.deps.db.insert(phones).values({ token: phone.token, ...row, createdAt: Date.now() }).onConflictDoUpdate({ target: phones.token, set: row });
    const mine = await this.of(userId);
    for (const old of mine.slice(MAX_PER_USER)) await this.drop(old.token);
  }

  async unregister(userId: string, token: string): Promise<void> {
    await this.deps.db.delete(phones).where(and(eq(phones.userId, userId), eq(phones.token, token)));
  }

  /** Returns how many phones took it. */
  async send(userId: string, notice: PhoneNotice): Promise<number> {
    const short = { ...notice, title: cut(notice.title, 120), body: cut(notice.body, TEXT_MAX) };
    return this.each(userId, (phone) => ({ kind: 'alert', sealed: seal(phone.key, short), ...(notice.sessionId ? { thread: notice.sessionId } : {}) }));
  }

  /** It was seen on another device: the notification leaves the phone, and the number is right again. */
  async clear(userId: string, sessionId: string): Promise<void> {
    await this.each(userId, () => ({ kind: 'clear', thread: sessionId }));
  }

  private async each(userId: string, message: (phone: typeof phones.$inferSelect) => object): Promise<number> {
    const relay = this.deps.relayUrl();
    const targets = relay ? await this.of(userId) : [];
    if (!relay || !targets.length) return 0;
    const badge = await this.deps.badge(userId);
    const sent = await Promise.all(
      targets.map(async (phone) => {
        try {
          const res = await this.deps.fetch(`${relay.replace(/\/$/, '')}/v1/push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: phone.token, sandbox: phone.sandbox, badge, ...message(phone) }),
            signal: AbortSignal.timeout(20_000),
          });
          await res.body?.cancel();
          // The app was removed, or its address changed.
          if (res.status === 410) await this.drop(phone.token);
          else if (!res.ok) this.deps.warn('the push relay refused a notification', { status: res.status });
          return res.ok;
        } catch (e) {
          this.deps.warn('a notification could not reach the push relay', { error: e instanceof Error ? e.message : String(e) });
          return false;
        }
      }),
    );
    return sent.filter(Boolean).length;
  }

  private of(userId: string) {
    return this.deps.db.select().from(phones).where(eq(phones.userId, userId)).orderBy(desc(phones.createdAt)).all();
  }

  private async drop(token: string): Promise<void> {
    await this.deps.db.delete(phones).where(eq(phones.token, token));
  }
}
