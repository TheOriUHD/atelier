import type { SessionStatus, SessionSummary } from './domain.ts';

/**
 * What a session's dot says, the same in every app's lists and on the Chat and Code tabs: it needs the person
 * (yellow), an error stopped it (red), it works (grey), or a turn finished while they were elsewhere (blue). The iPhone app has the same rule in
 * Swift (`Conversation.dot` in apps/ios/Sources/Home.swift): change both together.
 */
export type SessionDot = 'waiting' | 'failed' | 'running' | 'finished';

export const SESSION_DOT_LABELS: Record<SessionDot, string> = { waiting: 'Needs your attention', failed: 'Stopped by an error', running: 'Running', finished: 'Finished' };

/**
 * Co-op: someone knocking on the host's session wants the host, as a question does; a question that is someone else's
 * to answer is the session still working, not one for this person.
 */
function statusForPerson(session: Pick<SessionSummary, 'status' | 'coop'>): SessionStatus {
  if (session.coop?.role === 'host' && session.coop.knocking?.length) return 'waiting';
  if (session.status === 'waiting' && session.coop?.waitingOnYou === false) return 'running';
  return session.status;
}

/**
 * A finished turn that ended on a question waits for the person too. A session an error stopped says so until it was
 * opened, and also while it is open (`seen`), as nothing goes on there by itself. Null for a session with nothing to say.
 */
export function sessionDot(session: Pick<SessionSummary, 'status' | 'coop' | 'finishedUnseen' | 'finishedAsking'>, seen = false): SessionDot | null {
  const status = statusForPerson(session);
  if (status === 'waiting' || status === 'running') return status;
  if (session.finishedUnseen && session.finishedAsking && !seen) return 'waiting';
  if (status === 'error' && (session.finishedUnseen || seen)) return 'failed';
  return session.finishedUnseen && !seen ? 'finished' : null;
}

/** A finished or failed chat is news on the tabs for an hour: then its dot in the list may be far down, and what works now goes first. */
const NEWS_MS = 60 * 60_000;

/** The most urgent dot a list shows: what the Chat and Code tabs say about each other's sessions. */
export function urgentDot(sessions: readonly SessionSummary[], now = Date.now()): SessionDot | null {
  const having = (dot: SessionDot) => sessions.filter((s) => sessionDot(s) === dot);
  if (having('waiting').length) return 'waiting';
  const ended = (['failed', 'finished'] as const).map((dot) => ({ dot, sessions: having(dot) })).filter((e) => e.sessions.length > 0);
  const news = ended.find((e) => e.sessions.some((s) => s.updatedAt >= now - NEWS_MS));
  if (news) return news.dot;
  return having('running').length ? 'running' : (ended[0]?.dot ?? null);
}

/**
 * Where "next chat that needs you" goes: the ones waiting for the person first, then the ones an error stopped, then the
 * finished ones, the longest waiting first. What is on screen (`current`) doesn’t count.
 */
export function nextSession(sessions: readonly SessionSummary[], current: readonly string[] = []): SessionSummary | null {
  const rank = { waiting: 0, failed: 1, finished: 2 };
  return (
    sessions
      .map((session) => ({ session, dot: sessionDot(session) }))
      .filter((s): s is { session: SessionSummary; dot: keyof typeof rank } => s.dot !== null && s.dot !== 'running' && !current.includes(s.session.id))
      .sort((a, b) => rank[a.dot] - rank[b.dot] || a.session.updatedAt - b.session.updatedAt)[0]?.session ?? null
  );
}

/** How many need the person: the number on the app's icon. */
export const needingYou = (sessions: readonly SessionSummary[]): number => sessions.filter((s) => sessionDot(s) === 'waiting').length;
