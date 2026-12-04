// The extension signed in to an Atelier server by itself (docs/design/extension-server-link.md): its device link, the
// same WebSocket a desktop app keeps, lending only this browser. The server's sessions (written from any of the person's
// devices) call the browser over it; the worker answers each call as it answers the desktop app's.
//
// A browser's WebSocket can't send headers: the token and the device go in the subprotocol list (ws-auth.ts). The worker
// stays alive while the link is up because every ping the server sends is answered with an extension API call (Firefox
// would otherwise suspend its background page after 30 seconds, socket or not: see the design's spike).

import { DEVICE_LINK_PATH, DEVICE_LINK_PING_MS, RPC_SOCKET_PATH, WS_PROTOCOL, wsAuthProtocol } from '../../../packages/protocol/src/ws-auth.ts';

/** Which connection a call came from: the desktop app on this computer, or the server this browser signed in to. */
export type Source = 'app' | 'server';

/** The browser's own sign-in to a server, kept in the extension's local storage (extension pages and its worker only). */
export interface ServerSignIn {
  /** The server's origin, `https://atelier.home`. */
  url: string;
  token: string;
  /** This browser as a device of the account (a uuid made at sign-in). */
  deviceId: string;
  /** "Chrome on Ada’s MacBook": how the account lists it. */
  name: string;
  /** Sessions written on the person's other devices may use this browser (on unless turned off in the settings). */
  remote: boolean;
  /** Whose account, for the settings page. */
  user?: string;
}

/** How the link stands, for the settings page and the panel. */
export type ServerState =
  | { state: 'off' }
  | { state: 'connecting' }
  | { state: 'online' }
  | { state: 'offline'; problem: string }
  | { state: 'signedOut'; problem: string };

/** The parts of a device link `hello` the extension says (protocol/device-link.ts `DeviceHello`). */
export interface ExtensionHello {
  protocol: 2;
  app: string;
  services: ['browser'];
  lending: { scratch: false; ssh: []; connectors: []; http: []; chatgptChat: false; home: false };
  home: '';
  sep: '/';
  os: string;
  arch: '';
  extension: { installId: string; browser: 'chrome' | 'firefox'; hostDeviceId?: string; remote: boolean };
}

export function extensionHello(input: { version: string; os: string; installId: string; firefox: boolean; hostDeviceId?: string | undefined; remote: boolean }): ExtensionHello {
  return {
    protocol: 2,
    app: input.version,
    services: ['browser'],
    lending: { scratch: false, ssh: [], connectors: [], http: [], chatgptChat: false, home: false },
    home: '',
    sep: '/',
    os: input.os,
    arch: '',
    extension: { installId: input.installId, browser: input.firefox ? 'firefox' : 'chrome', ...(input.hostDeviceId ? { hostDeviceId: input.hostDeviceId } : {}), remote: input.remote },
  };
}

/** `https://atelier.home/x` → `wss://atelier.home/api/devices/link` (or `/api/ws`). */
export function socketUrl(server: string, path: typeof DEVICE_LINK_PATH | typeof RPC_SOCKET_PATH): string {
  const url = new URL(server);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = path;
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** The subprotocol list that signs a socket in as this browser. */
export function signedProtocols(signIn: Pick<ServerSignIn, 'token' | 'deviceId' | 'name'>, firefox: boolean): string[] {
  return [WS_PROTOCOL, wsAuthProtocol({ token: signIn.token, device: { id: signIn.deviceId, name: signIn.name, platform: firefox ? 'firefox-extension' : 'chrome-extension' } })];
}

/** A server's address as typed ("atelier.home", "http://10.0.0.5:7340/") → its origin, or null when it can't be one. */
export function serverOrigin(typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** How long to wait before connecting again after `failures` failed tries: 1 s doubling to a minute. */
export const retryDelay = (failures: number) => Math.min(60_000, 1_000 * 2 ** Math.max(0, failures - 1));

interface LinkSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface ServerLinkOptions {
  openSocket(url: string, protocols: string[]): LinkSocket;
  hello(): Promise<ExtensionHello>;
  /** One browser call from a server session. */
  call(method: string, params: unknown): Promise<unknown>;
  /** Called on every ping: an extension API call, which keeps the worker from being suspended. */
  keepAlive(): void;
  onState(state: ServerState): void;
  /** The server turned the sign-in down (removed, signed out, expired): forget the token. */
  onRefused(): void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (timer: unknown) => void;
}

/** The device link to the server: connects, answers, and connects again (backing off) until closed. */
export function createServerLink(o: ServerLinkOptions) {
  const later = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.clearTimeout ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let signIn: ServerSignIn | null = null;
  let firefox = false;
  let socket: LinkSocket | null = null;
  let retry: unknown;
  let watchdog: unknown;
  let failures = 0;

  const send = (frame: object) => {
    if (socket?.readyState === 1) socket.send(JSON.stringify(frame));
  };
  /** No ping for two and a half rounds: the link is dead even if the socket hasn't noticed (sleep, a new network). */
  const watch = (current: LinkSocket) => {
    cancel(watchdog);
    watchdog = later(() => {
      if (socket !== current) return;
      current.close();
      gone(current, 'The server stopped answering.');
    }, DEVICE_LINK_PING_MS * 2.5);
  };
  const gone = (current: LinkSocket, problem: string) => {
    if (socket !== current) return;
    socket = null;
    cancel(watchdog);
    if (!signIn) return o.onState({ state: 'off' });
    o.onState({ state: 'offline', problem });
    cancel(retry);
    retry = later(connect, retryDelay(++failures));
  };
  const answer = async (id: number, request: { op?: unknown; method?: unknown; params?: unknown }) => {
    if (request.op !== 'browser' || typeof request.method !== 'string') return send({ t: 'res', id, ok: false, code: 'unsupported', error: 'This is a browser: it lends nothing else.' });
    try {
      send({ t: 'res', id, ok: true, value: await o.call(request.method, request.params) });
    } catch (error) {
      send({ t: 'res', id, ok: false, code: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 2000) });
    }
  };
  const receive = (text: string) => {
    let frame: { t?: unknown; id?: unknown; request?: unknown; channel?: unknown };
    try {
      frame = JSON.parse(text) as typeof frame;
    } catch {
      return;
    }
    if (frame.t === 'ping') {
      o.keepAlive();
      return send({ t: 'pong' });
    }
    if (frame.t === 'req' && typeof frame.id === 'number' && frame.request && typeof frame.request === 'object') return void answer(frame.id, frame.request as never);
    // A runner or another service: a browser lends none.
    if ((frame.t === 'open' || frame.t === 'start') && typeof frame.channel === 'string') send({ t: 'closed', channel: frame.channel, reason: 'This is a browser: it lends nothing else.' });
  };
  function connect(): void {
    cancel(retry);
    if (!signIn || socket) return;
    o.onState({ state: 'connecting' });
    let current: LinkSocket;
    try {
      current = o.openSocket(socketUrl(signIn.url, DEVICE_LINK_PATH), signedProtocols(signIn, firefox));
    } catch (error) {
      o.onState({ state: 'offline', problem: error instanceof Error ? error.message : String(error) });
      retry = later(connect, retryDelay(++failures));
      return;
    }
    socket = current;
    current.onopen = () => {
      if (socket !== current) return;
      failures = 0;
      o.onState({ state: 'online' });
      watch(current);
      void o.hello().then((hello) => socket === current && send({ t: 'hello', hello }), () => undefined);
    };
    current.onmessage = (event) => {
      if (socket !== current) return;
      watch(current);
      if (typeof event.data === 'string') receive(event.data);
    };
    current.onclose = (event) => {
      if (socket !== current) return;
      // 4401: the server doesn't take this sign-in any more. It is forgotten; the person signs in again.
      if (event.code === 4401) {
        socket = null;
        cancel(watchdog);
        signIn = null;
        o.onRefused();
        return o.onState({ state: 'signedOut', problem: 'This browser was signed out of the server (removed from the account, or the sign-in ended). Sign in again to use it from there.' });
      }
      gone(current, 'Can’t reach the server right now; trying again.');
    };
    current.onerror = () => undefined;
  }

  return {
    /** Connects with this sign-in (or keeps the link it has, if it is the same one); null closes the link. */
    use(next: ServerSignIn | null, isFirefox: boolean): void {
      firefox = isFirefox;
      const same = !!next && !!signIn && next.url === signIn.url && next.token === signIn.token && next.deviceId === signIn.deviceId && next.name === signIn.name;
      if (same) {
        signIn = next;
        if (!socket) connect();
        return;
      }
      signIn = next;
      const old = socket;
      socket = null;
      cancel(watchdog);
      cancel(retry);
      old?.close(1000, 'Signed in again.');
      failures = 0;
      if (next) connect();
      else o.onState({ state: 'off' });
    },
    /** What this browser says about itself changed (the "other devices" switch, the computer it sits on): said again. */
    sayHello(): void {
      if (!socket || socket.readyState !== 1) return;
      const current = socket;
      void o.hello().then((hello) => socket === current && send({ t: 'hello', hello }), () => undefined);
    },
    /** The alarm's minute: a link that should be up and isn't tries now. */
    nudge(): void {
      if (signIn && !socket) connect();
    },
    online: () => socket?.readyState === 1,
  };
}

export type ServerLink = ReturnType<typeof createServerLink>;
