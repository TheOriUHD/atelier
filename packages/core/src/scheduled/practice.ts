/**
 * Practice: quiz questions that come back. One answered wrong returns the next day; each right answer in a row makes the
 * gap longer, and after the last gap it is learned and goes. The person is told once a day, in the daytime, that some
 * are due.
 */
import { and, asc, count, eq, lte, min } from 'drizzle-orm';
import type { DeviceNotice, PracticeCard, PracticeDraft } from '@atelier/protocol';
import type { Db } from '../store/db.ts';
import { practiceCards, users } from '../store/schema.ts';
import { newId } from '../util/ids.ts';
import type { PhoneAbout } from '../personal/phone-push.ts';

const DAY_MS = 86_400_000;
/** Days until it comes back, by how often in a row it was right. */
const GAPS = [1, 3, 7, 16, 35, 80];
const DUE_MAX = 20;
const MAX_PER_USER = 1000;
const LOOK_MS = 15 * 60_000;
/** A card due "tomorrow" is due in the morning, whatever the hour it was answered. */
const EARLY_MS = 8 * 3_600_000;

export interface PracticeDeps {
  db: Db;
  notify(userId: string, notice: DeviceNotice, about: PhoneAbout): Promise<void>;
  changed(userId: string): void;
  warn(message: string, error?: unknown): void;
  now?(): number;
}

type Row = typeof practiceCards.$inferSelect;

export class PracticeService {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: PracticeDeps) {}

  start(): void {
    const look = () => void this.look().catch((e: unknown) => this.timer && this.deps.warn('practice could not be looked up', e));
    this.timer = setInterval(look, LOOK_MS);
    this.timer.unref?.();
    look();
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async list(userId: string): Promise<{ due: PracticeCard[]; total: number; nextAt: number | null }> {
    const { db } = this.deps;
    const mine = eq(practiceCards.userId, userId);
    const due = await db.select().from(practiceCards).where(and(mine, lte(practiceCards.dueAt, this.now()))).orderBy(asc(practiceCards.dueAt)).limit(DUE_MAX).all();
    const all = await db.select({ total: count(), nextAt: min(practiceCards.dueAt) }).from(practiceCards).where(mine).get();
    return { due: due.map(view), total: all?.total ?? 0, nextAt: all?.nextAt ?? null };
  }

  /** Adds questions; one that is there already starts over. */
  async add(userId: string, cards: PracticeDraft[]): Promise<number> {
    const { db } = this.deps;
    const dueAt = this.now() + GAPS[0]! * DAY_MS - EARLY_MS;
    const have = await db.select({ id: practiceCards.id, question: practiceCards.question }).from(practiceCards).where(eq(practiceCards.userId, userId)).all();
    let room = MAX_PER_USER - have.length;
    let added = 0;
    for (const card of cards) {
      if (card.answer >= card.options.length) continue;
      const old = have.find((h) => h.question === card.question);
      if (old) await db.update(practiceCards).set({ streak: 0, dueAt, toldAt: null }).where(eq(practiceCards.id, old.id));
      else if (room-- > 0) await db.insert(practiceCards).values({ id: newId(), userId, topic: card.topic ?? null, question: card.question, options: card.options, answer: card.answer, why: card.why ?? null, streak: 0, dueAt });
      else continue;
      added += 1;
    }
    this.deps.changed(userId);
    return added;
  }

  async answer(userId: string, id: string, right: boolean): Promise<void> {
    const { db } = this.deps;
    const at = and(eq(practiceCards.id, id), eq(practiceCards.userId, userId));
    const row = await db.select().from(practiceCards).where(at).get();
    if (!row) return;
    const streak = right ? row.streak + 1 : 0;
    const gap = GAPS[streak];
    if (gap === undefined) await db.delete(practiceCards).where(at);
    else await db.update(practiceCards).set({ streak, dueAt: this.now() + gap * DAY_MS - EARLY_MS, toldAt: null }).where(at);
    this.deps.changed(userId);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.deps.db.delete(practiceCards).where(and(eq(practiceCards.id, id), eq(practiceCards.userId, userId)));
    this.deps.changed(userId);
  }

  /** Tells each person with due questions, once a day and not at night. */
  async look(): Promise<void> {
    const now = this.now();
    const rows = await this.deps.db.select({ card: practiceCards, timeZone: users.timeZone }).from(practiceCards).innerJoin(users, eq(users.id, practiceCards.userId)).where(lte(practiceCards.dueAt, now)).all();
    for (const [userId, cards] of Map.groupBy(rows, (r) => r.card.userId)) {
      const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: cards[0]!.timeZone ?? undefined, hour: 'numeric', hourCycle: 'h23' }).format(now));
      if (hour < 9 || hour >= 21 || cards.some((c) => c.card.toldAt && now - c.card.toldAt < 20 * 3_600_000)) continue;
      await this.deps.db.update(practiceCards).set({ toldAt: now }).where(and(eq(practiceCards.userId, userId), lte(practiceCards.dueAt, now)));
      const n = cards.length;
      await this.deps.notify(userId, { id: newId(), title: n === 1 ? 'A question to practise' : `${n} questions to practise`, body: cards[0]!.card.question, sessionId: null, mode: null }, 'reminder');
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}

function view({ userId: _user, toldAt: _told, topic, why, ...rest }: Row): PracticeCard {
  return { ...rest, ...(topic ? { topic } : {}), ...(why ? { why } : {}) };
}
