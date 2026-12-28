/**
 * The progress of a long task on a phone's lock screen. The phone starts showing it and says so here; from then on it is
 * told when something changes, also with the app closed. What Apple can read says nothing of the chat; the step and the task
 * go along sealed for the phone (phone-push.ts).
 */
import type { LiveProgressState, LiveProgressWords, PendingInteraction, RunEvent, SessionSnapshot, SessionStatus, Todo } from '@atelier/protocol';
import { pendingLine } from './pending-line.ts';
import { stepWords } from './step-words.ts';

/** Steps go together, with the priority Apple doesn't count; a change that matters (it waits, it is done) goes at once. */
const EVERY_MS = 8_000;
/** Apple ends these after eight hours. */
const KEPT_MS = 8 * 60 * 60_000;
const MAX_PER_CHAT = 10;

const DOING: Record<string, LiveProgressState['doing']> = {
  Bash: 'run', Read: 'read', Edit: 'edit', Write: 'edit', NotebookEdit: 'edit', Grep: 'search', Glob: 'search', WebSearch: 'web', WebFetch: 'web', Browser: 'web', Agent: 'agent',
  artifact: 'write', GenerateImage: 'draw', GenerateVideo: 'draw', GenerateAudio: 'draw',
};

export interface LivePhone {
  token: string;
  sandbox: boolean;
  /** What its words are sealed with; an older app sends none and gets none. */
  key?: string;
  /** The sign-in it asked with: when that ends, it is told nothing more. */
  signIn?: { id: string; userId: string };
}

interface Followed {
  phones: Map<string, LivePhone & { until: number }>;
  state: LiveProgressState;
  words: LiveProgressWords;
  sent: string;
  sentAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

/** How a chat stands: for everyone to see, and in words. */
export interface Standing {
  state: LiveProgressState;
  words: LiveProgressWords;
}

export interface LiveProgressDeps {
  send(phone: LivePhone, state: LiveProgressState, words: LiveProgressWords, end: boolean): Promise<'sent' | 'gone' | 'failed'>;
  everyMs?: number;
}

export class LiveProgress {
  private readonly chats = new Map<string, Followed>();

  constructor(private readonly deps: LiveProgressDeps) {}

  /** Tells the phone how it stands and goes on telling it. False when it can't be told: it shouldn't show it then. */
  async follow(sessionId: string, phone: LivePhone, { state, words }: Standing): Promise<boolean> {
    // It ended while the phone was still asking.
    if (isOver(state)) return (await this.deps.send(phone, state, words, true)) === 'sent';
    let chat = this.chats.get(sessionId);
    if (!chat) this.chats.set(sessionId, (chat = { phones: new Map(), state, words, sent: JSON.stringify([state, words]), sentAt: Date.now(), timer: null }));
    // One phone, one line for a chat: the newest.
    chat.phones.delete(phone.token);
    chat.phones.set(phone.token, { ...phone, until: Date.now() + KEPT_MS });
    for (const old of [...chat.phones.keys()].slice(0, -MAX_PER_CHAT)) chat.phones.delete(old);
    if ((await this.deps.send(phone, chat.state, chat.words, false)) === 'sent') return true;
    this.drop(sessionId, chat, phone.token);
    return false;
  }

  event(sessionId: string, event: RunEvent): void {
    const chat = this.chats.get(sessionId);
    if (!chat) return;
    const next = after(chat.state, event);
    const words = wordsAfter(chat.words, event);
    if (next === chat.state && words === chat.words) return;
    const turned = next.phase !== chat.state.phase;
    chat.state = next;
    chat.words = words;
    const over = isOver(next);
    if (over) this.chats.delete(sessionId);
    if (turned || over) return this.tell(sessionId, chat, over);
    chat.timer ??= setTimeout(() => this.tell(sessionId, chat, false), Math.max(0, chat.sentAt + (this.deps.everyMs ?? EVERY_MS) - Date.now()));
    chat.timer.unref?.();
  }

  /** Sign-ins that ended (signed out, revoked, account off): their phones hear no more of any chat. */
  signedOut(pick: (signInId: string, userId: string) => boolean): void {
    for (const [sessionId, chat] of [...this.chats]) for (const [token, { signIn }] of [...chat.phones]) if (signIn && pick(signIn.id, signIn.userId)) this.drop(sessionId, chat, token);
  }

  dispose(): void {
    for (const chat of this.chats.values()) if (chat.timer) clearTimeout(chat.timer);
    this.chats.clear();
  }

  private tell(sessionId: string, chat: Followed, end: boolean): void {
    if (chat.timer) clearTimeout(chat.timer);
    chat.timer = null;
    const now = JSON.stringify([chat.state, chat.words]);
    if (now === chat.sent && !end) return;
    chat.sent = now;
    chat.sentAt = Date.now();
    for (const [token, phone] of chat.phones) {
      if (phone.until < Date.now()) chat.phones.delete(token);
      else
        void this.deps.send(phone, chat.state, chat.words, end).then((result) => {
          if (result === 'gone') this.drop(sessionId, chat, token);
        });
    }
  }

  private drop(sessionId: string, chat: Followed, token: string): void {
    chat.phones.delete(token);
    if (chat.phones.size || this.chats.get(sessionId) !== chat) return;
    if (chat.timer) clearTimeout(chat.timer);
    this.chats.delete(sessionId);
  }
}

/** How a chat stands, in the lock screen's words. */
export const phaseOf = (status: SessionStatus): LiveProgressState['phase'] => (status === 'running' ? 'working' : status === 'waiting' ? 'waiting' : status === 'idle' ? 'done' : 'failed');
const isOver = (state: LiveProgressState): boolean => state.phase === 'done' || state.phase === 'failed';

function after(state: LiveProgressState, event: RunEvent): LiveProgressState {
  switch (event.type) {
    case 'status': {
      const phase = phaseOf(event.status);
      return phase === state.phase ? state : { ...state, phase, ...(phase === 'done' || phase === 'failed' ? { doing: null } : {}) };
    }
    case 'todos': {
      const done = event.todos.filter((t) => t.status === 'completed').length;
      return done === state.done && event.todos.length === state.total ? state : { ...state, done, total: event.todos.length };
    }
    case 'part': {
      const doing = event.part.type === 'tool_call' ? (DOING[event.part.name] ?? 'work') : event.part.type === 'text' ? 'write' : event.part.type === 'thinking' ? 'think' : state.doing;
      return doing === state.doing ? state : { ...state, doing };
    }
    case 'delta': {
      const doing = event.kind === 'text' ? 'write' : event.kind === 'thinking' ? 'think' : state.doing;
      return doing === state.doing ? state : { ...state, doing };
    }
    default:
      return state;
  }
}

/** How a chat stands right now, for a phone that starts to follow it in the middle of its work. */
export function standing(snapshot: Pick<SessionSnapshot, 'session' | 'messages' | 'todos' | 'pending'>): Standing {
  const { todos } = snapshot;
  let state: LiveProgressState = { phase: phaseOf(snapshot.session.status), done: todos.filter((t) => t.status === 'completed').length, total: todos.length, doing: null };
  if (isOver(state)) return { state, words: { step: null, task: null } };
  let words: LiveProgressWords = { step: null, task: taskOf(todos) };
  // Its last message with something in it: a new one starts empty.
  const last = snapshot.messages.findLast((m) => m.role === 'assistant' && m.parts.length > 0);
  for (const [index, part] of (last?.parts ?? []).entries()) {
    const event = { type: 'part', messageId: last!.id, index, part } as const;
    state = after(state, event);
    words = wordsAfter(words, event);
  }
  if (state.phase === 'waiting' && snapshot.pending) words = { ...words, step: asked(snapshot.pending) };
  return { state, words };
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const asked = (pending: PendingInteraction): string => oneLine(pendingLine(pending));

/** Several can be under way at once, in any order: the first of them. */
function taskOf(todos: readonly Todo[]): string | null {
  const now = todos.find((t) => t.status === 'in_progress');
  return now ? oneLine(now.activeForm || now.content) || null : null;
}

function wordsAfter(words: LiveProgressWords, event: RunEvent): LiveProgressWords {
  const step = (next: string | null): LiveProgressWords => (next === words.step ? words : { ...words, step: next });
  switch (event.type) {
    case 'todos': {
      const task = taskOf(event.todos);
      return task === words.task ? words : { ...words, task };
    }
    // Thinking leaves the last step standing: it is still about that. An answer being written is a step of its own.
    case 'part':
      if (event.part.type === 'text') return step(null);
      // The list has its own line. Input that isn't there yet has no words, and the step before stays until it has.
      if (event.part.type !== 'tool_call' || event.part.name === 'TodoWrite') return words;
      return step(stepWords(event.part.name, event.part.input) ?? (Object.keys(event.part.input ?? {}).length ? null : words.step));
    case 'delta':
      return event.kind === 'text' ? step(null) : words;
    case 'pending':
      return step(event.pending && asked(event.pending));
    case 'status':
      return event.status === 'running' || event.status === 'waiting' ? words : { step: null, task: null };
    default:
      return words;
  }
}
