/**
 * Notifications on iPhones and iPads with the app closed. Only the app's maker can hand messages to Apple's push service,
 * so they go through Atelier's relay (deploy/push). What they say is sealed for the phone: the relay and Apple see the
 * phone's address, the number on the icon and which kind of news it is, never what it says.
 */
import { createCipheriv, randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { LiveProgressState, LiveProgressWords, PhoneNotice, PhoneRegistration } from '@atelier/protocol';
import type { Db } from '../store/db.ts';
import { phones } from '../store/schema.ts';

export const PUSH_RELAY = 'https://push.atelierhq.dev';
const MAX_PER_USER = 10;
/** In bytes: Apple takes 4 KB in all, and sealing and base64 add a third. A phone shows a few lines. */
const TITLE_MAX = 200;
const BODY_MAX = 1_000;
/** Two lines on a lock screen. */
const STEP_MAX = 240;

/** The one thing said openly (deploy/push/src/index.js): it picks the words a phone shows when it can't open the sealed ones. */
export type PhoneAbout = 'permission' | 'question' | 'finished' | 'reminder';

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
export function seal(key: string, words: PhoneNotice | LiveProgressWords): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), nonce);
  return Buffer.concat([nonce, cipher.update(JSON.stringify(words), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

/** `text` in at most `max` bytes, never through the middle of a letter. */
export function cut(text: string, max: number): string {
  if (Buffer.byteLength(text) <= max) return text;
  let out = '';
  let size = 3;
  for (const letter of text) {
    size += Buffer.byteLength(letter);
    if (size > max) break;
    out += letter;
  }
  return `${out}…`;
}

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
  async send(userId: string, notice: PhoneNotice, about?: PhoneAbout): Promise<number> {
    const short = { ...notice, title: cut(notice.title, TITLE_MAX), body: cut(notice.body, BODY_MAX) };
    return this.each(userId, (phone) => ({ kind: 'alert', sealed: seal(phone.key, short), ...(notice.sessionId ? { thread: notice.sessionId } : {}), ...(about ? { about } : {}) }));
  }

  /** It was seen on another device: the notification leaves the phone, and the number is right again. */
  async clear(userId: string, sessionId: string): Promise<void> {
    await this.each(userId, () => ({ kind: 'clear', thread: sessionId }));
  }

  /** The lock screen's progress; `gone` when that phone doesn't show it any more. */
  async progress(phone: { token: string; sandbox: boolean; key?: string }, state: LiveProgressState, words: LiveProgressWords, end: boolean): Promise<'sent' | 'gone' | 'failed'> {
    const relay = this.deps.relayUrl();
    if (!relay) return 'gone';
    const short = { step: words.step && cut(words.step, STEP_MAX), task: words.task && cut(words.task, STEP_MAX) };
    const sealed = phone.key && (short.step || short.task) ? seal(phone.key, short) : null;
    return this.post(relay, { token: phone.token, sandbox: phone.sandbox, kind: 'activity', state, ...(sealed ? { sealed } : {}), ...(end ? { end } : {}) });
  }

  private async each(userId: string, message: (phone: typeof phones.$inferSelect) => object): Promise<number> {
    const relay = this.deps.relayUrl();
    const targets = relay ? await this.of(userId) : [];
    if (!relay || !targets.length) return 0;
    const badge = await this.deps.badge(userId);
    const sent = await Promise.all(
      targets.map(async (phone) => {
        const result = await this.post(relay, { token: phone.token, sandbox: phone.sandbox, badge, ...message(phone) });
        // The app was removed, or its address changed.
        if (result === 'gone') await this.drop(phone.token);
        return result === 'sent';
      }),
    );
    return sent.filter(Boolean).length;
  }

  private async post(relay: string, message: object): Promise<'sent' | 'gone' | 'failed'> {
    try {
      const res = await this.deps.fetch(`${relay.replace(/\/$/, '')}/v1/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(20_000),
      });
      await res.body?.cancel();
      if (res.ok) return 'sent';
      if (res.status === 410) return 'gone';
      this.deps.warn('the push relay refused a notification', { status: res.status });
    } catch (e) {
      this.deps.warn('a notification could not reach the push relay', { error: e instanceof Error ? e.message : String(e) });
    }
    return 'failed';
  }

  private of(userId: string) {
    return this.deps.db.select().from(phones).where(eq(phones.userId, userId)).orderBy(desc(phones.createdAt)).all();
  }

  private async drop(token: string): Promise<void> {
    await this.deps.db.delete(phones).where(eq(phones.token, token));
  }
}
