/**
 * Scheduled work (ARCHITECTURE › Scheduled): reminders, tasks and watches, kept in the database, so they go on with every
 * window closed and after a restart. What came due while nothing ran (a restart, a computer asleep) goes once as soon as
 * something does, except a repeating task more than LATE_MS late, which waits for its next time. A run is claimed (its next
 * time stored) before it starts, so a crash can't send it twice.
 */
import { and, asc, eq, isNotNull, lte } from 'drizzle-orm';
import { SCHEDULED_MAX_PER_USER, SCHEDULED_MIN_INTERVAL_MINUTES, WATCH_MIN_INTERVAL_MINUTES, type DeviceNotice, type ScheduledDraft, type ScheduledItem, type When } from '@atelier/protocol';
import type { Db } from '../store/db.ts';
import { scheduledItems } from '../store/schema.ts';
import { newId } from '../util/ids.ts';
import { dateExists, isTimeZone, nextRun } from './when.ts';
import type { PhoneAbout } from '../personal/phone-push.ts';

const LATE_MS = 6 * 3_600_000;
/** How often the clock is looked at, at least: a timer set for tomorrow doesn't count the hours a computer slept. */
const LOOK_MS = 30_000;
const MAX_RUNNING = 3;
const MAX_FAILURES = 5;
const BODY_MAX = 240;
const HISTORY_MAX = 60;

type Row = typeof scheduledItems.$inferSelect;

export class ScheduleError extends Error {}

export interface ScheduledRun {
  /** The chat it ran in. */
  sessionId: string;
  outcome: 'done' | 'quiet' | 'failed';
  /** The reply, for the notification. */
  text: string;
  error?: string;
}

export interface ScheduledDeps {
  db: Db;
  /** Runs a task or watch in its chat (made when it has none, or it was deleted). */
  run(item: ScheduledItem, userId: string, began: (sessionId: string) => Promise<void>): Promise<ScheduledRun>;
  /** Puts a reminder's line into the chat it was asked for in. */
  remind(item: ScheduledItem, sessionId: string): Promise<void>;
  /** `reminder`: its id, which a phone may have rung for by itself. */
  notify(userId: string, notice: DeviceNotice, about: PhoneAbout, reminder?: string): Promise<void>;
  changed(userId: string): void;
  warn(message: string, error?: unknown): void;
  now?(): number;
  lookEveryMs?: number;
}

export class ScheduledService {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  /** Items running now, with the chat each runs in. */
  private running = new Map<string, { userId: string; title: string; sessionId: string | null; done: Promise<void> }>();
  private looking: Promise<void> | null = null;

  constructor(private readonly deps: ScheduledDeps) {}

  async start(): Promise<void> {
    await this.deps.db.update(scheduledItems).set({ lastResult: 'failed', lastError: 'Atelier restarted while it ran.' }).where(eq(scheduledItems.lastResult, 'running'));
    this.look();
  }

  async list(userId: string): Promise<ScheduledItem[]> {
    const rows = await this.deps.db.select().from(scheduledItems).where(eq(scheduledItems.userId, userId)).orderBy(asc(scheduledItems.createdAt)).all();
    const rank = { active: 0, paused: 1, done: 2 };
    return rows.map(view).sort((a, b) => rank[a.status] - rank[b.status] || (a.status === 'done' ? (b.lastAt ?? 0) - (a.lastAt ?? 0) : (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity)));
  }

  /** Whether scheduled work is running in this chat: what runs by itself may not schedule more. */
  runsIn(sessionId: string): boolean {
    return [...this.running.values()].some((r) => r.sessionId === sessionId);
  }

  async create(userId: string, draft: ScheduledDraft, timeZone: string, sessionId: string | null): Promise<ScheduledItem> {
    const active = (await this.list(userId)).filter((i) => i.status === 'active').length;
    if (active >= SCHEDULED_MAX_PER_USER) throw new ScheduleError(`There are already ${SCHEDULED_MAX_PER_USER} scheduled items, the most one person may have. Remove one first.`);
    const now = this.now();
    const due = this.first(draft.kind, draft.when, timeZone, now);
    // A watch looks at once, so its card has something to show and later looks something to compare with.
    const first = draft.kind === 'watch' && draft.when.type === 'interval' ? now : due;
    const row: Row = {
      id: newId(),
      userId,
      kind: draft.kind,
      title: draft.title,
      prompt: draft.prompt,
      when: draft.when,
      timeZone,
      status: 'active',
      // A task gets a chat of its own at its first run; a reminder comes back to where it was asked for.
      sessionId: draft.kind === 'reminder' ? sessionId : null,
      model: draft.model ?? null,
      notify: draft.notify ?? true,
      nextAt: first,
      lastAt: null,
      lastResult: null,
      lastError: null,
      runs: 0,
      failures: 0,
      live: null,
      createdAt: now,
    };
    await this.deps.db.insert(scheduledItems).values(row);
    this.touched(userId);
    return view(row);
  }

  async update(userId: string, id: string, patch: Partial<ScheduledDraft> & { paused?: boolean }, timeZone?: string): Promise<ScheduledItem> {
    const row = await this.own(userId, id);
    const { paused, ...fields } = patch;
    const next = { ...row, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) } as Row;
    if (patch.when && timeZone) next.timeZone = timeZone;
    if (paused !== undefined) next.status = paused ? 'paused' : 'active';
    else if (patch.when && next.status === 'done') next.status = 'active';
    if (next.status === 'active' && (patch.when || row.status !== 'active' || patch.kind)) {
      next.nextAt = this.first(next.kind, next.when as When, next.timeZone, this.now());
      next.failures = 0;
    }
    if (next.status !== 'active') next.nextAt = null;
    const { id: _id, userId: _user, ...set } = next;
    await this.deps.db.update(scheduledItems).set(set).where(eq(scheduledItems.id, id));
    this.touched(userId);
    return view(next);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.own(userId, id);
    await this.deps.db.delete(scheduledItems).where(eq(scheduledItems.id, id));
    this.touched(userId);
  }

  /** Runs it now, besides its times. */
  async runNow(userId: string, id: string): Promise<void> {
    const row = await this.own(userId, id);
    if (this.running.has(id)) throw new ScheduleError('It is running already.');
    this.fire(row);
  }

  /** What the watch running in this chat sees now, for its card; `finished`: there is nothing left to watch. */
  async report(sessionId: string, seen: { value: string; note?: string; finished?: boolean }): Promise<void> {
    const [id] = [...this.running].find(([, r]) => r.sessionId === sessionId) ?? [];
    const row = id ? await this.deps.db.select().from(scheduledItems).where(eq(scheduledItems.id, id)).get() : undefined;
    if (!row) throw new ScheduleError('Only a scheduled run can report a value.');
    const at = this.now();
    const before = row.live?.history ?? [];
    const history = before.at(-1)?.value === seen.value ? before : [...before, { at, value: seen.value }].slice(-HISTORY_MAX);
    const live = { value: seen.value, ...(seen.note ? { note: seen.note } : {}), at, history };
    await this.deps.db.update(scheduledItems).set({ live, ...(seen.finished ? { status: 'done' as const, nextAt: null } : {}) }).where(eq(scheduledItems.id, row.id));
    this.deps.changed(row.userId);
  }

  /** The chat a run works in began to wait for the person (a permission, a question). */
  waiting(sessionId: string): void {
    for (const r of this.running.values())
      if (r.sessionId === sessionId) void this.deps.notify(r.userId, { id: newId(), title: r.title, body: 'It needs an answer from you to go on.', sessionId, mode: 'chat' }, 'question').catch(() => undefined);
  }

  dispose(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** Settles once nothing that is due is left to start and what runs has ended (tests). */
  async idle(): Promise<void> {
    await this.looking;
    await Promise.all([...this.running.values()].map((r) => r.done));
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private async own(userId: string, id: string): Promise<Row> {
    const row = await this.deps.db.select().from(scheduledItems).where(and(eq(scheduledItems.id, id), eq(scheduledItems.userId, userId))).get();
    if (!row) throw new ScheduleError('There is no such scheduled item.');
    return row;
  }

  private first(kind: Row['kind'], when: When, timeZone: string, now: number): number {
    if (!isTimeZone(timeZone)) throw new ScheduleError(`Unknown time zone ${timeZone}.`);
    if (when.type === 'once' && !dateExists(when.date)) throw new ScheduleError(`There is no ${when.date}.`);
    const least = kind === 'reminder' ? 1 : kind === 'watch' ? WATCH_MIN_INTERVAL_MINUTES : SCHEDULED_MIN_INTERVAL_MINUTES;
    if (when.type === 'interval' && when.minutes < least) throw new ScheduleError(`The shortest interval is ${least} minutes.`);
    const at = nextRun(when, timeZone, now);
    if (at === null) throw new ScheduleError('That time has already passed.');
    return at;
  }

  private touched(userId: string): void {
    this.deps.changed(userId);
    this.look();
  }

  /** Starts what is due and sets the timer for what comes next. */
  look(): void {
    if (this.closed) return;
    this.looking = (this.looking ?? Promise.resolve()).then(() => this.lookNow()).catch((e: unknown) => {
      if (!this.closed) this.deps.warn('scheduled work could not be looked up', e);
    });
  }

  private async lookNow(): Promise<void> {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    const now = this.now();
    const due = await this.deps.db.select().from(scheduledItems).where(and(eq(scheduledItems.status, 'active'), isNotNull(scheduledItems.nextAt), lte(scheduledItems.nextAt, now))).orderBy(asc(scheduledItems.nextAt)).all();
    for (const row of due) {
      const next = nextRun(row.when as When, row.timeZone, now, row.nextAt!);
      const skip = this.running.has(row.id) || (row.kind !== 'reminder' && next !== null && now - row.nextAt! > LATE_MS);
      if (!skip && row.kind !== 'reminder' && [...this.running.values()].length >= MAX_RUNNING) continue;
      await this.deps.db.update(scheduledItems).set({ nextAt: next }).where(eq(scheduledItems.id, row.id));
      if (skip) this.deps.changed(row.userId);
      else this.fire({ ...row, nextAt: next });
    }
    if (this.closed) return;
    const soonest = await this.deps.db.select({ at: scheduledItems.nextAt }).from(scheduledItems).where(and(eq(scheduledItems.status, 'active'), isNotNull(scheduledItems.nextAt))).orderBy(asc(scheduledItems.nextAt)).get();
    const every = this.deps.lookEveryMs ?? LOOK_MS;
    if (this.closed || !soonest) return;
    this.timer = setTimeout(() => this.look(), Math.min(every, Math.max(250, soonest.at! - this.now())));
    this.timer.unref?.();
  }

  private fire(row: Row): void {
    const entry = { userId: row.userId, title: row.title, sessionId: null as string | null, done: Promise.resolve() };
    this.running.set(row.id, entry);
    entry.done = this.go(row, entry)
      .catch((e: unknown) => this.deps.warn('scheduled work failed', e))
      .finally(() => {
        this.running.delete(row.id);
        if (this.closed) return;
        this.deps.changed(row.userId);
        this.look();
      });
  }

  private async go(row: Row, entry: { sessionId: string | null }): Promise<void> {
    const item = { ...view(row), runs: row.runs + 1 };
    const at = this.now();
    const save = (set: Partial<Row>) => this.deps.db.update(scheduledItems).set(set).where(eq(scheduledItems.id, row.id));
    // With no next time it was the last: done, whatever comes of it.
    const over = row.status === 'active' && row.nextAt === null ? ({ status: 'done' } as const) : {};
    if (row.kind === 'reminder') {
      await save({ runs: item.runs, lastAt: at, lastResult: 'done', lastError: null, ...over });
      if (row.sessionId) await this.deps.remind(item, row.sessionId).catch((e: unknown) => this.deps.warn('a reminder could not be put into its chat', e));
      await this.deps.notify(row.userId, { id: newId(), title: row.title, body: row.prompt === row.title ? '' : short(row.prompt), sessionId: row.sessionId, mode: row.sessionId ? 'chat' : null }, 'reminder', row.id);
      return;
    }
    await save({ runs: item.runs, lastAt: at, lastResult: 'running', lastError: null });
    this.deps.changed(row.userId);
    let result: ScheduledRun;
    try {
      result = await this.deps.run(item, row.userId, async (sessionId) => {
        entry.sessionId = sessionId;
        await save({ sessionId });
      });
    } catch (e) {
      result = { sessionId: entry.sessionId ?? '', outcome: 'failed', text: '', error: e instanceof Error ? e.message : String(e) };
    }
    // Shutting down: the start of the next process says what became of it.
    if (this.closed) return;
    const failures = result.outcome === 'failed' ? row.failures + 1 : 0;
    const paused = failures >= MAX_FAILURES && !('status' in over);
    await save({ lastResult: result.outcome, lastError: result.error ?? null, failures, ...over, ...(paused ? { status: 'paused' as const, nextAt: null } : {}) });
    if (result.outcome === 'quiet' || (!row.notify && !paused)) return;
    // One failed look of a watch isn't news; it looks again soon.
    if (row.kind === 'watch' && result.outcome === 'failed' && !paused) return;
    const body = paused ? `Paused after ${failures} failed runs in a row. ${result.error ?? ''}` : result.outcome === 'failed' ? `It didn’t work: ${result.error ?? 'unknown error'}` : short(result.text);
    await this.deps.notify(row.userId, { id: newId(), title: row.title, body: body.trim(), sessionId: result.sessionId || null, mode: result.sessionId ? 'chat' : null }, 'finished');
  }
}

function view(row: Row): ScheduledItem {
  const { userId: _user, failures: _failures, when, ...rest } = row;
  return { ...rest, when: when as When };
}

/** The start of a reply as one plain line. */
export function short(markdown: string): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|[-*+>]|\d+\.)\s+/gm, '')
    .replace(/[*_`~|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > BODY_MAX ? `${plain.slice(0, BODY_MAX - 1).replace(/\s+\S*$/, '')}…` : plain;
}
