/**
 * The progress of a long task on a phone's lock screen. The phone starts showing it and says so here; from then on it is
 * told when something changes, also with the app closed. Nothing of what the chat says goes along: Apple would see it.
 */
import type { LiveProgressState, RunEvent, SessionStatus } from '@atelier/protocol';

/** Apple slows down an app that sends more; a change that matters (it waits, it is done) goes at once. */
const EVERY_MS = 15_000;
/** Apple ends these after eight hours. */
const KEPT_MS = 8 * 60 * 60_000;
const MAX_PER_CHAT = 10;

const DOING: Record<string, LiveProgressState['doing']> = {
  Bash: 'run', Read: 'read', Edit: 'edit', Write: 'edit', NotebookEdit: 'edit', Grep: 'search', Glob: 'search', WebSearch: 'web', WebFetch: 'web', Agent: 'agent',
  artifact: 'write', GenerateImage: 'draw', GenerateVideo: 'draw', GenerateAudio: 'draw',
};

export interface LivePhone {
  token: string;
  sandbox: boolean;
}

interface Followed {
  phones: Map<string, LivePhone & { until: number }>;
  state: LiveProgressState;
  sent: string;
  sentAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface LiveProgressDeps {
  send(phone: LivePhone, state: LiveProgressState, end: boolean): Promise<'sent' | 'gone' | 'failed'>;
  everyMs?: number;
}

export class LiveProgress {
  private readonly chats = new Map<string, Followed>();

  constructor(private readonly deps: LiveProgressDeps) {}

  /** Tells the phone how it stands and goes on telling it. False when it can't be told: it shouldn't show it then. */
  async follow(sessionId: string, phone: LivePhone, state: LiveProgressState): Promise<boolean> {
    // It ended while the phone was still asking.
    if (isOver(state)) return (await this.deps.send(phone, state, true)) === 'sent';
    let chat = this.chats.get(sessionId);
    if (!chat) this.chats.set(sessionId, (chat = { phones: new Map(), state, sent: JSON.stringify(state), sentAt: Date.now(), timer: null }));
    // One phone, one line for a chat: the newest.
    chat.phones.delete(phone.token);
    chat.phones.set(phone.token, { ...phone, until: Date.now() + KEPT_MS });
    for (const old of [...chat.phones.keys()].slice(0, -MAX_PER_CHAT)) chat.phones.delete(old);
    if ((await this.deps.send(phone, chat.state, false)) === 'sent') return true;
    this.drop(sessionId, chat, phone.token);
    return false;
  }

  event(sessionId: string, event: RunEvent): void {
    const chat = this.chats.get(sessionId);
    if (!chat) return;
    const next = after(chat.state, event);
    if (next === chat.state) return;
    const turned = next.phase !== chat.state.phase;
    chat.state = next;
    const over = isOver(next);
    if (over) this.chats.delete(sessionId);
    if (turned || over) return this.tell(sessionId, chat, over);
    chat.timer ??= setTimeout(() => this.tell(sessionId, chat, false), Math.max(0, chat.sentAt + (this.deps.everyMs ?? EVERY_MS) - Date.now()));
    chat.timer.unref?.();
  }

  dispose(): void {
    for (const chat of this.chats.values()) if (chat.timer) clearTimeout(chat.timer);
    this.chats.clear();
  }

  private tell(sessionId: string, chat: Followed, end: boolean): void {
    if (chat.timer) clearTimeout(chat.timer);
    chat.timer = null;
    const now = JSON.stringify(chat.state);
    if (now === chat.sent && !end) return;
    chat.sent = now;
    chat.sentAt = Date.now();
    for (const [token, phone] of chat.phones) {
      if (phone.until < Date.now()) chat.phones.delete(token);
      else
        void this.deps.send(phone, chat.state, end).then((result) => {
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
