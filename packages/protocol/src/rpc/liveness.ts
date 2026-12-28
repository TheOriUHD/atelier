/**
 * Notices a connection that died without saying so. After sleep, a change of network or a router's timeout a WebSocket
 * can stay "open" for minutes while nothing gets through, and the person's next click is what finds out. One cheap call
 * (every server answers `app.info`, signed in or not) is asked when the computer wakes, the window comes back and now and
 * then while it is quiet.
 *
 * A slow connection is not a dead one: silence alone never ends it. Only when a second connection to the same address
 * was answered first (or refused) while this one still said nothing is it given up. While an answer is awaited anyway,
 * which can be a large file on its way, it gets a minute, and as long as something of ours is still being taken it is alive.
 */
import type { RpcId, RpcMessage } from './jsonrpc.ts';

/** How long the cheap call may take before a second connection is tried. */
export const ANSWER_MS = 4_000;
/** The same while other answers are awaited: a large one holds up everything behind it. */
export const BUSY_ANSWER_MS = 60_000;
/** A second connection that isn't answered either: the person is told, and this one goes on waiting. */
export const REACH_MS = 6_000;
/** Quiet for this long: asked, so that a dead connection is found before someone clicks. */
export const QUIET_MS = 30_000;
/** Something was heard so recently that there is no need to ask. */
const FRESH_MS = 2_000;

export interface LivenessOptions {
  send(message: RpcMessage): void;
  /** Tries a second connection to the same address: resolves once it is answered or refused. */
  reach(signal: AbortSignal): Promise<void>;
  /** Given up: close it and connect again. */
  dead(): void;
  /** Neither connection answers (true), or this one was heard again (false). */
  silent(on: boolean): void;
  /** How much of what was sent still waits to go out (a socket's `bufferedAmount`). */
  sending?(): number;
  /** Whether to ask while it is quiet (not in a tab nobody sees). */
  watched?(): boolean;
}

export class Liveness {
  private awaited = new Set<RpcId>();
  private asked = 0;
  private heardAt = 0;
  private quiet: ReturnType<typeof setInterval> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Set while an answer to the cheap call is awaited. */
  private check: AbortController | null = null;
  private saidSilent = false;
  private started = false;

  constructor(private readonly options: LivenessOptions) {}

  /** The connection opened. */
  start(): void {
    this.stop();
    this.started = true;
    this.heardAt = Date.now();
    this.quiet = setInterval(() => {
      if (Date.now() - this.heardAt >= QUIET_MS && (this.options.watched?.() ?? true)) this.ask();
    }, QUIET_MS / 3);
    // Node's timers can stay out of the way of exiting.
    (this.quiet as { unref?: () => void }).unref?.();
  }

  /** The connection closed. */
  stop(): void {
    this.started = false;
    this.saidSilent = false;
    clearInterval(this.quiet);
    this.settle();
    this.awaited.clear();
  }

  sent(message: RpcMessage): void {
    if ('method' in message && 'id' in message) this.awaited.add(message.id);
  }

  /** Any message proves the connection. True: it was the cheap call's answer, which nobody else wants. */
  heard(message: RpcMessage): boolean {
    this.heardAt = Date.now();
    this.settle();
    if (this.saidSilent) {
      this.saidSilent = false;
      this.options.silent(false);
    }
    if ('method' in message || !('id' in message)) return false;
    this.awaited.delete(message.id);
    return typeof message.id === 'string' && message.id.startsWith('alive:');
  }

  /** Asks now, unless it was just heard. `woke`: the computer slept or changed networks, so what was awaited is likely lost. */
  ask(woke = false): void {
    if (!this.started || (!woke && Date.now() - this.heardAt < FRESH_MS)) return;
    // Asked before the sleep: that wait says nothing, begin again.
    if (this.check && !woke) return;
    this.settle();
    const check = (this.check = new AbortController());
    this.options.send({ jsonrpc: '2.0', id: `alive:${++this.asked}`, method: 'app.info', params: {} });
    const patience = !woke && this.awaited.size ? BUSY_ANSWER_MS : ANSWER_MS;
    let waiting = this.options.sending?.() ?? 0;
    const late = () => {
      // The question stands in line behind a file, and the line moves: a slow upload, not a dead connection.
      const now = this.options.sending?.() ?? 0;
      if (now < waiting) {
        waiting = now;
        this.timer = setTimeout(late, BUSY_ANSWER_MS);
        return;
      }
      this.timer = setTimeout(() => {
        this.saidSilent = true;
        this.options.silent(true);
      }, REACH_MS);
      void this.options.reach(check.signal).then(() => {
        if (this.check !== check) return;
        this.settle();
        this.options.dead();
      });
    };
    this.timer = setTimeout(late, patience);
  }

  private settle(): void {
    clearTimeout(this.timer);
    this.check?.abort();
    this.check = null;
  }
}

/** `reach` for WebSockets: resolves when the second socket opens or is refused, and puts it away either way. */
export function reachSocket(open: () => WebSocket, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const socket = open();
    const done = () => {
      signal.removeEventListener('abort', done);
      socket.onopen = socket.onclose = socket.onerror = null;
      socket.close();
      resolve();
    };
    socket.onopen = socket.onclose = done;
    socket.onerror = () => {};
    signal.addEventListener('abort', done);
  });
}

const TICK_MS = 5_000;
/** A tab in the background gets its timers once a minute: that is no sleep. */
const SLEPT_MS = 90_000;
/** Calls `woke` when the clock jumped: the computer slept. Timers stand still meanwhile, so nothing else tells. */
export function onWake(woke: () => void): () => void {
  let last = Date.now();
  const timer = setInterval(() => {
    const slept = Date.now() - last > SLEPT_MS;
    last = Date.now();
    if (slept) woke();
  }, TICK_MS);
  (timer as { unref?: () => void }).unref?.();
  return () => clearInterval(timer);
}

/**
 * What a desktop window and the relay to its server say to each other beside the calls, over the same port. The window
 * greets first, so whoever doesn't know these (an older one, the browser extension's panel) never gets them.
 */
export type LinkMessage =
  /** Window to relay: I follow the link's state. / Look now whether the server answers (`woke`: after sleep or a new network). */
  | { link: 'hello' }
  | { link: 'check'; woke: boolean }
  /** Relay to window: whether the server can be reached. */
  | { link: 'up' | 'down' };

export const linkMessage = (message: unknown): LinkMessage | null =>
  message && typeof message === 'object' && 'link' in message && !('jsonrpc' in message) ? (message as LinkMessage) : null;
