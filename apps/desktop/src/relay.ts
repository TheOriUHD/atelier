/**
 * Server mode (ARCHITECTURE §21): relays JSON-RPC between renderer MessagePorts and the Atelier server's
 * WebSocket. The port carries structured-cloned messages, the socket JSON text frames.
 *
 * Each renderer port gets its own socket. Until it opens, the relay retries with backoff and holds the
 * renderer's messages. Once an open socket drops, the relay closes the port, and the renderer asks
 * for a new one; requests in flight fail instead of hanging. A socket that died unseen (sleep, another network) is found
 * by asking (protocol `Liveness`), and a window that greets the relay is told whether the server can be reached.
 */
import { DEVICE_HEADERS, APP, linkMessage, Liveness, reachSocket, type LinkMessage, type RpcMessage } from '@atelier/protocol';
import { backoff } from '@atelier/core/device';

export { backoff };

/** How long an attempt to connect may hang before a wake-up starts another. */
const STUCK_MS = 3_000;

type Port = Pick<Electron.MessagePortMain, 'on' | 'postMessage' | 'start' | 'close'>;
type OpenSocket = (url: string, headers: Record<string, string>) => WebSocket;

/** How this app introduces itself to a server, with the system it runs on. */
export const DESKTOP_USER_AGENT = `${APP.name} Desktop (${process.platform})`;

/** Node's WebSocket (undici) accepts request headers; the DOM typings don't know that. */
const NodeWebSocket = WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket;

/** What the relay tells whoever shows its state: a socket opened, or another attempt in a row failed. */
export interface RelayHooks {
  up(): void;
  failed(failures: number): void;
}

export function createRelay(serverUrl: string, openSocket: OpenSocket = (url, headers) => new NodeWebSocket(url, { headers }), hooks?: RelayHooks, deviceId?: string) {
  const socketUrl = `${serverUrl.replace(/^http/, 'ws')}/api/ws`;
  // Shared by all ports, so a server that accepts and then drops connections isn't hammered either.
  let failures = 0;
  /** What each link does when the computer woke or a window asks: try now, or see whether the socket still answers. */
  const looks = new Set<(woke: boolean) => void>();

  return {
    /** The computer woke: every link looks now instead of waiting for its next try. */
    wake(): void {
      for (const look of looks) look(true);
    },
    /** Connects one renderer port, signed in with the stored token when there is one. */
    link(port: Port, token?: string): void {
      // The server's device list names a client by its user agent ("Atelier Desktop on macOS").
      // The device id says which computer a message came from, so the server's computer use reaches that one.
      const headers: Record<string, string> = { 'User-Agent': DESKTOP_USER_AGENT, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(deviceId ? { [DEVICE_HEADERS.id]: deviceId } : {}) };
      const outbox: RpcMessage[] = [];
      let socket: WebSocket | null = null;
      let open = false;
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let startedAt = 0;
      /** The window follows the link's state; the browser extension's panel doesn't. */
      let told = false;
      let up = false;

      const say = (now: boolean) => {
        up = now;
        if (told && !done) port.postMessage({ link: up ? 'up' : 'down' } satisfies LinkMessage);
      };
      const post = (message: RpcMessage) => {
        live.sent(message);
        socket!.send(JSON.stringify(message));
      };
      const end = () => {
        done = true;
        clearTimeout(timer);
        live.stop();
        looks.delete(look);
        socket?.close();
      };
      const live = new Liveness({
        send: post,
        sending: () => socket?.bufferedAmount ?? 0,
        reach: (signal) => reachSocket(() => openSocket(socketUrl, headers), signal),
        // The window asks for a new link at once, and the server was just seen to answer.
        dead: () => {
          end();
          failures = 0;
          port.close();
        },
        silent: (on) => say(!on),
      });

      const connect = () => {
        timer = undefined;
        startedAt = Date.now();
        const ws = (socket = openSocket(socketUrl, headers));
        ws.onopen = () => {
          if (socket !== ws) return;
          open = true;
          failures = 0;
          hooks?.up();
          live.start();
          for (const message of outbox.splice(0)) post(message);
          say(true);
        };
        ws.onmessage = (event: MessageEvent) => {
          if (typeof event.data !== 'string') return;
          let message: RpcMessage;
          try {
            message = JSON.parse(event.data) as RpcMessage;
          } catch {
            return;
          }
          if (!live.heard(message)) port.postMessage(message);
        };
        ws.onclose = () => {
          if (done || socket !== ws) return;
          failures++;
          if (open) {
            end();
            port.close();
          } else {
            hooks?.failed(failures);
            timer = setTimeout(connect, backoff(failures));
          }
        };
      };
      const look = (woke: boolean) => {
        if (open) return live.ask(woke);
        // An attempt that just began goes on; one that hangs (its network is gone) makes room for another.
        if (!timer && Date.now() - startedAt < STUCK_MS) return;
        clearTimeout(timer);
        failures = 0;
        const stuck = socket;
        socket = null;
        stuck?.close();
        connect();
      };
      looks.add(look);

      port.on('message', ({ data }) => {
        const about = linkMessage(data);
        if (about) {
          if (about.link === 'hello') {
            told = true;
            say(up);
          } else if (about.link === 'check') look(about.woke);
        } else if (open) post(data as RpcMessage);
        else outbox.push(data as RpcMessage);
      });
      port.on('close', end);
      port.start();
      timer = setTimeout(connect, backoff(failures));
    },
  };
}
