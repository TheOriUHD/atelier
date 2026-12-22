/**
 * Tells the person's closed devices when a chat finished or needs them. It waits a moment first: whoever is looking at the
 * chat marks it seen, and then nothing is sent. Once it is seen or goes on, the notification is taken back.
 */
import { sessionDot, type SessionDot, type SessionSummary } from '@atelier/protocol';

const GRACE_MS = 5_000;

export interface AttentionDeps {
  tell(userId: string, session: SessionSummary, dot: 'waiting' | 'finished'): Promise<void>;
  takeBack(userId: string, sessionId: string): Promise<void>;
  /** The chat as this person sees it now. */
  now(userId: string, sessionId: string): Promise<SessionSummary | null>;
  /** It says itself how it went (scheduled work). */
  quiet(sessionId: string): boolean;
  warn(message: string, error: unknown): void;
  graceMs?: number;
}

export class Attention {
  private readonly dots = new Map<string, SessionDot | null>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly told = new Set<string>();

  constructor(private readonly deps: AttentionDeps) {}

  changed(userId: string, session: SessionSummary): void {
    const key = `${userId} ${session.id}`;
    const before = this.dots.get(key);
    const dot = sessionDot(session);
    if (before === dot) return;
    // Only what is going on is remembered, or every chat ever opened would stay here.
    if (dot === null) this.dots.delete(key);
    else this.dots.set(key, dot);
    this.stop(key);
    if (dot !== 'waiting' && dot !== 'finished') {
      if (this.told.delete(key)) this.quietly(this.deps.takeBack(userId, session.id));
      return;
    }
    // News comes out of work: a chat marked unread by hand, or one just loaded, isn't.
    if ((before !== 'running' && before !== 'waiting') || session.temporary || this.deps.quiet(session.id)) return;
    const timer = setTimeout(() => {
      this.timers.delete(key);
      this.quietly(
        this.deps.now(userId, session.id).then(async (now) => {
          if (!now || sessionDot(now) !== dot || now.archivedAt) return;
          this.told.add(key);
          await this.deps.tell(userId, now, dot);
        }),
      );
    }, this.deps.graceMs ?? GRACE_MS);
    timer.unref?.();
    this.timers.set(key, timer);
  }

  dispose(): void {
    for (const key of [...this.timers.keys()]) this.stop(key);
  }

  private stop(key: string): void {
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
  }

  private quietly(work: Promise<void>): void {
    work.catch((e: unknown) => this.deps.warn('a notification failed', e));
  }
}
