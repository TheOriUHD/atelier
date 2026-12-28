/**
 * A JSON-RPC transport over a WebSocket to an Atelier server's `/api/ws` that connects again on its own: 0, then 250 ms
 * doubling to 10 s between tries. Messages sent while it is down wait for the next socket. The app's own web transport
 * is the same idea; this one takes headers (a bearer token, a user agent), which only a non-browser WebSocket can send.
 * A connection that died unseen, in the computer's sleep say, is noticed and replaced (protocol `Liveness`).
 */
import { Liveness, onWake, reachSocket, type RpcMessage, type Transport } from '@atelier/protocol';

export interface ReconnectingTransport extends Transport {
  /** Fires after the connection is made again (not on the first connect). */
  onReconnect(handler: () => void): () => void;
  /** Fires with true when a socket opens and false when it drops. */
  onStatus(handler: (connected: boolean) => void): () => void;
  /** Ends it: no more tries. */
  close(): void;
}

/** A WebSocket constructor that takes request headers (Node's undici one does; the DOM's typings don't say so). */
export type HeaderWebSocket = new (url: string, init?: { headers?: Record<string, string> }) => WebSocket;

export interface WsTransportOptions {
  /** The server's address, `https://atelier.example.com`; the socket goes to its `/api/ws`. */
  serverUrl: string;
  /** Headers for each new socket: asked again every time, so a new token is used from the next try. */
  headers(): Record<string, string>;
  WebSocket?: HeaderWebSocket;
  /** Called after each failed try in a row (1, 2, …), and with 0 when a socket opens. */
  onFailures?(failures: number): void;
}

export const retryDelay = (failures: number) => (failures === 0 ? 0 : Math.min(10_000, 250 * 2 ** (failures - 1)));

export function wsTransport(options: WsTransportOptions): ReconnectingTransport {
  const Socket = options.WebSocket ?? (globalThis.WebSocket as unknown as HeaderWebSocket);
  const url = `${options.serverUrl.replace(/\/$/, '').replace(/^http/, 'ws')}/api/ws`;
  const messageHandlers = new Set<(m: RpcMessage) => void>();
  const closeHandlers = new Set<() => void>();
  const reconnectHandlers = new Set<() => void>();
  const statusHandlers = new Set<(c: boolean) => void>();
  const add = <T>(set: Set<T>, h: T) => (set.add(h), () => void set.delete(h));
  const queue: RpcMessage[] = [];
  let socket: WebSocket | null = null;
  let open = false;
  let connectedOnce = false;
  let failures = 0;
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const make = (): WebSocket => new Socket(url, { headers: options.headers() });
  const post = (m: RpcMessage) => {
    live.sent(m);
    socket!.send(JSON.stringify(m));
  };
  const live = new Liveness({
    send: post,
    sending: () => socket?.bufferedAmount ?? 0,
    reach: (signal) => reachSocket(make, signal),
    dead: () => {
      drop();
      connect();
    },
    silent: (on) => statusHandlers.forEach((fn) => fn(!on)),
  });

  /** An open socket is over: what waited for an answer fails, the rest waits for the next one. */
  const drop = () => {
    const last = socket;
    socket = null;
    open = false;
    live.stop();
    last?.close();
    closeHandlers.forEach((fn) => fn());
    statusHandlers.forEach((fn) => fn(false));
  };

  const connect = () => {
    clearTimeout(timer);
    timer = undefined;
    if (ended) return;
    const current = (socket = make());
    current.onopen = () => {
      if (socket !== current) return;
      open = true;
      failures = 0;
      options.onFailures?.(0);
      live.start();
      for (const m of queue.splice(0)) post(m);
      statusHandlers.forEach((fn) => fn(true));
      if (connectedOnce) reconnectHandlers.forEach((fn) => fn());
      connectedOnce = true;
    };
    current.onmessage = (e: { data: unknown }) => {
      if (typeof e.data !== 'string' || socket !== current) return;
      let m: RpcMessage;
      try {
        m = JSON.parse(e.data) as RpcMessage;
      } catch {
        return; // Not JSON: not ours.
      }
      if (!live.heard(m)) messageHandlers.forEach((fn) => fn(m));
    };
    current.onerror = () => {};
    current.onclose = () => {
      if (socket !== current) return;
      const was = open;
      if (was) drop();
      else {
        socket = null;
        options.onFailures?.(++failures);
      }
      if (!ended) timer = setTimeout(connect, retryDelay(was ? 0 : failures));
    };
  };
  connect();
  const unwatch = onWake(() => {
    if (open) return live.ask(true);
    if (!timer) return;
    failures = 0;
    connect();
  });

  return {
    send: (m) => (open && socket ? post(m) : void queue.push(m)),
    onMessage: (h) => add(messageHandlers, h),
    onClose: (h) => add(closeHandlers, h),
    onReconnect: (h) => add(reconnectHandlers, h),
    onStatus: (h) => add(statusHandlers, h),
    close: () => {
      ended = true;
      unwatch();
      live.stop();
      clearTimeout(timer);
      socket?.close();
    },
  };
}
