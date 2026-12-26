/**
 * The Code view's terminals (ARCHITECTURE §6): real PTYs on the workspace's runner. A terminal belongs to the person who
 * opened it and shows on one connection at a time. When that connection goes away (a dropped socket, a reload) the
 * shell keeps running for a few minutes with its recent output kept, so the same person can attach it again and catch
 * up; otherwise it closes. Output is decoded as a UTF-8 stream so characters split across chunks survive.
 */
import { newId } from '../util/ids.ts';
import type { Workspace } from './workspace.ts';

/** How long a terminal without a connection waits to be attached again. */
export const DETACHED_TTL_MS = 5 * 60_000;
/** Output kept for catching up, in characters. */
export const KEPT_OUTPUT_CHARS = 256 * 1024;

/** How long a terminal is quiet before what runs in it is looked at. */
const LOOK_MS = 1000;
/** A new shell reads its settings first, and looks idle meanwhile: a command the person sent it by then hasn't run yet. */
const STARTING_MS = 4000;
/** And before a program that is still running counts as having said its piece. */
const SETTLED_MS = 5000;
/** How often a still running command is told about before its end: the assistant's own, and one the person started. */
const RUNNING_TOLD = { assistant: 3, person: 1 };

/** Where a terminal shows: beside a session, in the tab links name `terminal/<key>`. */
export interface TerminalPlace {
  sessionId: string;
  key: string;
}

/** `password`: it reads a line unseen. `running`: it went quiet but goes on (a server that is up, a question). */
export type CommandState = 'finished' | 'password' | 'running' | 'closed';

export interface CommandNews extends TerminalPlace {
  title: string;
  command: string;
  by: 'assistant' | 'person';
  state: CommandState;
  /** What the terminal printed since the command was sent, as the shell sent it. */
  output: string;
}

interface Watch {
  command: string;
  title: string;
  by: 'assistant' | 'person';
  /** Characters the terminal had printed when it was sent. */
  from: number;
  /** The last news of it, and where the output was then. */
  told: CommandState | null;
  toldAt: number;
  running: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** Who waits for the first news itself (the assistant's call); later news goes to `events.news`. */
  first: ((news: CommandNews) => void) | null;
}

interface Terminal<Owner> {
  ws: Workspace;
  ptyId: string;
  /** Who opened it; only they can attach it. */
  userId: string;
  /** The connection showing it; null while detached. */
  owner: Owner | null;
  /** Characters of output so far, and the newest of them. */
  written: number;
  kept: string;
  expiry: ReturnType<typeof setTimeout> | null;
  openedAt: number;
  place: TerminalPlace | null;
  watch: Watch | null;
  off: () => void;
}

export interface TerminalEvents<Owner> {
  data(owner: Owner, terminalId: string, data: string): void;
  exit(owner: Owner, terminalId: string, code: number | null): void;
  /** A watched command ended, asks for a password or went quiet. */
  news?(news: CommandNews): void;
}

export class TerminalManager<Owner> {
  private terminals = new Map<string, Terminal<Owner>>();

  constructor(
    private readonly events: TerminalEvents<Owner>,
    private readonly ttlMs = DETACHED_TTL_MS,
  ) {}

  /** `dir` is relative to the workspace root, which the runner resolves it against and keeps it inside of. */
  async open(owner: Owner, userId: string, ws: Workspace, size: { cols: number; rows: number }, dir?: string, place?: TerminalPlace): Promise<string> {
    const { ptyId } = await ws.runner.call('pty.open', { cwd: dir || ws.root, cols: size.cols, rows: size.rows });
    const id = newId();
    const decoder = new TextDecoder();
    const offData = ws.runner.on('pty.data', (n) => {
      if (n.ptyId !== ptyId) return;
      const t = this.terminals.get(id);
      if (!t) return;
      const data = decoder.decode(Buffer.from(n.b64, 'base64'), { stream: true });
      t.written += data.length;
      t.kept = (t.kept + data).slice(-KEPT_OUTPUT_CHARS);
      if (t.owner) this.events.data(t.owner, id, data);
      if (t.watch) this.lookSoon(id, t, t.watch, LOOK_MS);
    });
    const offExit = ws.runner.on('pty.exit', (n) => {
      if (n.ptyId !== ptyId) return;
      const owner = this.terminals.get(id)?.owner;
      this.release(id);
      if (owner) this.events.exit(owner, id, n.code);
    });
    this.terminals.set(id, { ws, ptyId, userId, owner, written: 0, kept: '', expiry: null, openedAt: Date.now(), place: place ?? null, watch: null, off: () => (offData(), offExit()) });
    return id;
  }

  /**
   * Shows a terminal on `owner` from now on and returns the output after its first `since` characters (all that was kept
   * when more went by, with `truncated`).
   */
  attach(owner: Owner, userId: string, id: string, since: number): { data: string; truncated: boolean } {
    const t = this.terminals.get(id);
    if (!t || t.userId !== userId) throw new Error('This terminal is closed.');
    if (t.expiry) clearTimeout(t.expiry);
    t.expiry = null;
    t.owner = owner;
    const missed = Math.max(0, t.written - since);
    return { data: missed ? t.kept.slice(-missed) : '', truncated: missed > t.kept.length };
  }

  async write(owner: Owner, id: string, data: string): Promise<void> {
    const t = this.get(owner, id);
    await t.ws.runner.call('pty.write', { ptyId: t.ptyId, data });
  }

  /** The terminal in a session's tab; null when it is closed (or still starting). */
  at({ sessionId, key }: TerminalPlace): string | null {
    for (const [id, t] of this.terminals) if (t.place?.sessionId === sessionId && t.place.key === key) return id;
    return null;
  }

  /** The person runs `command` here: from now on its news is told. */
  watch(owner: Owner, id: string, command: string, title: string): void {
    this.follow(id, this.get(owner, id), { command, title, by: 'person' }, null);
  }

  /** What a terminal is doing, or null where that can't be told (an older runner, a shell it doesn't see into). */
  async status(id: string): Promise<{ busy: boolean; secret: boolean } | null> {
    const t = this.terminals.get(id);
    if (!t) return null;
    const status = await t.ws.runner.call('pty.status', { ptyId: t.ptyId }).catch(() => null);
    return status?.known ? status : null;
  }

  /** The same for the connection showing the terminal, and no other. */
  async statusFor(owner: Owner, id: string): Promise<{ busy: boolean; secret: boolean } | null> {
    this.get(owner, id);
    const status = await this.status(id);
    return status && { busy: status.busy, secret: status.secret };
  }

  /** Resolves once a new terminal's shell has started and waits at its prompt; false when it didn't in time. */
  async prompt(id: string, withinMs = 12_000): Promise<boolean> {
    const until = Date.now() + withinMs;
    let seen = -1;
    while (Date.now() < until) {
      const t = this.terminals.get(id);
      if (!t) return false;
      if (t.written && t.written === seen && !(await this.status(id))?.busy) return true;
      seen = t.written;
      await new Promise((r) => setTimeout(r, 400));
    }
    return false;
  }

  /**
   * Runs the assistant's one-line `command` in a terminal whose shell waits at its prompt, and resolves with the first
   * news of it; what comes later goes to `events.news`. It never types into a running program: what is sent there would
   * be an answer to it, or a password. Someone else's command that is being watched there is let go.
   */
  async run(id: string, command: string, title: string, fresh: boolean): Promise<CommandNews> {
    const t = this.terminals.get(id);
    if (!t?.place) throw new Error('This terminal is closed.');
    const status = await this.status(id);
    if (status ? status.busy || status.secret : !fresh)
      throw new Error(status ? 'Something is still running in this terminal, so nothing was typed there. Run it in a new one: give a title instead of a name.' : 'It can’t be told whether this terminal is free, so nothing was typed there. Run it in a new one: give a title instead of a name.');
    return new Promise((resolve, reject) => {
      this.follow(id, t, { command, title, by: 'assistant' }, resolve);
      t.ws.runner.call('pty.write', { ptyId: t.ptyId, data: `${command}\r` }).catch((e: unknown) => {
        this.unwatch(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      });
    });
  }

  private follow(id: string, t: Terminal<Owner>, of: Pick<Watch, 'command' | 'title' | 'by'>, first: Watch['first']): void {
    if (!t.place) return;
    this.unwatch(t);
    t.watch = { ...of, from: t.written, told: null, toldAt: t.written, running: 0, timer: null, first };
    this.lookSoon(id, t, t.watch, LOOK_MS);
  }

  private unwatch(t: Terminal<Owner>): void {
    if (t.watch?.timer) clearTimeout(t.watch.timer);
    // A call still waiting for its first news isn't left hanging.
    if (t.watch?.first) t.watch.first(this.newsOf(t, t.watch, 'running'));
    t.watch = null;
  }

  private newsOf(t: Terminal<Owner>, w: Watch, state: CommandState): CommandNews {
    const since = t.written - w.from;
    return { ...t.place!, title: w.title, command: w.command, by: w.by, state, output: since ? t.kept.slice(-since) : '' };
  }

  private lookSoon(id: string, t: Terminal<Owner>, w: Watch, ms: number): void {
    if (w.timer) clearTimeout(w.timer);
    w.timer = setTimeout(() => void this.look(id, t, w, ms === LOOK_MS), ms);
    w.timer.unref?.();
  }

  /** The terminal went quiet: whether its command ended, asks for a password, or goes on. */
  private async look(id: string, t: Terminal<Owner>, w: Watch, again: boolean): Promise<void> {
    const at = t.written;
    const status = await this.status(id);
    // Something was printed, or another command run, while asking.
    if (t.watch !== w || t.written !== at) return;
    if (status?.secret) return this.tell(t, w, 'password');
    if (status && !status.busy && w.by === 'person' && Date.now() - t.openedAt < STARTING_MS) return this.lookSoon(id, t, w, LOOK_MS);
    if (status && !status.busy) return this.tell(t, w, 'finished');
    if (again) return this.lookSoon(id, t, w, SETTLED_MS - LOOK_MS);
    this.tell(t, w, 'running');
  }

  private tell(t: Terminal<Owner>, w: Watch, state: CommandState): void {
    const first = w.first;
    const over = state === 'finished' || state === 'closed';
    if (!first && !over) {
      // Told already, with nothing new since; a password asked again; or often enough.
      if (t.written === w.toldAt || (state === 'password' && (w.told === 'password' || w.by === 'person'))) return;
      if (state === 'running' && ++w.running > RUNNING_TOLD[w.by]) return;
    }
    const news = this.newsOf(t, w, state);
    w.first = null;
    w.told = state;
    w.toldAt = t.written;
    if (over) this.unwatch(t);
    if (first) first(news);
    else this.events.news?.(news);
  }

  async resize(owner: Owner, id: string, cols: number, rows: number): Promise<void> {
    const t = this.get(owner, id);
    await t.ws.runner.call('pty.resize', { ptyId: t.ptyId, cols, rows });
  }

  async close(owner: Owner, id: string): Promise<void> {
    const t = this.get(owner, id);
    await this.shut(id, t);
  }

  /** The connection went away: its terminals wait a while to be attached again, then close. */
  detachAll(owner: Owner): void {
    for (const [id, t] of this.terminals) {
      if (t.owner !== owner) continue;
      t.owner = null;
      t.expiry = setTimeout(() => void this.shut(id, t), this.ttlMs);
      t.expiry.unref?.();
    }
  }

  /** Closes every terminal (the backend is stopping). */
  async closeAll(): Promise<void> {
    await Promise.all([...this.terminals].map(([id, t]) => this.shut(id, t)));
  }

  private get(owner: Owner, id: string): Terminal<Owner> {
    const t = this.terminals.get(id);
    if (!t || t.owner !== owner) throw new Error('This terminal is closed.');
    return t;
  }

  private async shut(id: string, t: Terminal<Owner>): Promise<void> {
    this.release(id);
    await t.ws.runner.call('pty.close', { ptyId: t.ptyId }).catch(() => undefined);
  }

  private release(id: string): void {
    const t = this.terminals.get(id);
    if (!t) return;
    if (t.expiry) clearTimeout(t.expiry);
    if (t.watch) this.tell(t, t.watch, 'closed');
    t.off();
    this.terminals.delete(id);
  }
}
