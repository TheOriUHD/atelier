/** "Remind me about this chat": it is put away until then, and comes back needing the person. */
import { and, asc, eq, isNotNull, lte } from 'drizzle-orm';
import type { Db } from '../store/db.ts';
import { sessions } from '../store/schema.ts';

/** Timers don't run past a sleeping computer or a changed clock: look again at least this often. */
const LOOK_MS = 30_000;

export interface ChatRemindersDeps {
  db: Db;
  /** It is back: tell the person and their lists. */
  back(userId: string, sessionId: string, title: string): Promise<void>;
  warn(message: string, error: unknown): void;
  now?(): number;
}

export class ChatReminders {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private looking: Promise<void> = Promise.resolve();

  constructor(private readonly deps: ChatRemindersDeps) {}

  /** Null brings it back at once, with nothing to say. */
  async set(sessionId: string, at: number | null): Promise<void> {
    await this.deps.db.update(sessions).set({ remindAt: at, archivedAt: at === null ? null : this.now() }).where(eq(sessions.id, sessionId));
    await this.look();
  }

  look(): Promise<void> {
    this.looking = this.looking.then(() => this.lookNow()).catch((e: unknown) => {
      if (!this.closed) this.deps.warn('chat reminders could not be looked up', e);
    });
    return this.looking;
  }

  dispose(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private async lookNow(): Promise<void> {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    const now = this.now();
    const due = await this.deps.db.select().from(sessions).where(and(isNotNull(sessions.remindAt), lte(sessions.remindAt, now))).all();
    for (const row of due) {
      await this.deps.db.update(sessions)
        // On top of its list too.
        .set({ remindAt: null, archivedAt: null, finishedUnseenAt: now, finishedAsking: true, updatedAt: now }).where(eq(sessions.id, row.id));
      if (row.userId) await this.deps.back(row.userId, row.id, row.title).catch((e: unknown) => this.deps.warn('a chat came back without its reminder', e));
    }
    const next = await this.deps.db.select({ at: sessions.remindAt }).from(sessions).where(isNotNull(sessions.remindAt)).orderBy(asc(sessions.remindAt)).get();
    if (this.closed || !next) return;
    this.timer = setTimeout(() => void this.look(), Math.min(LOOK_MS, Math.max(250, next.at! - this.now())));
    this.timer.unref?.();
  }
}
