/**
 * Signing the browser extension in to an Atelier server by itself (the extension's settings page, options.html): the
 * same flow as the terminal app's (`auth.terminalStart`, the server's /link page where the person, signed in there,
 * approves the code, then `auth.terminalPoll`), over a WebSocket from the extension's own page. The token is kept in the
 * extension's local storage; the worker (apps/browser-extension/src/server-link.ts) links the browser with it.
 */
import { contract, createRpcClient, RPC_SOCKET_PATH, WS_PROTOCOL, wsAuthProtocol, type AppContract, type RpcClient, type RpcMessage, type Transport } from '@atelier/protocol';
import { newId } from '../lib/new-id.ts';


/** What the worker keeps (apps/browser-extension/src/server-link.ts `ServerSignIn`, copied: this package doesn't import the extension). */
export interface ServerSignIn {
  url: string;
  token: string;
  deviceId: string;
  name: string;
  remote: boolean;
  user?: string;
}

export type ServerState =
  | { state: 'off' }
  | { state: 'connecting' }
  | { state: 'online' }
  | { state: 'offline'; problem: string }
  | { state: 'signedOut'; problem: string };

/** The desktop app on this computer, as it told the extension (BrowserHostInfo). */
export interface HostInfo {
  deviceId: string;
  computer: string;
  server: string | null;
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

const SYSTEMS: Record<string, string> = { mac: 'macOS', win: 'Windows', linux: 'Linux', cros: 'ChromeOS' };

/** "Chrome", "Brave", "Edge", "Firefox": the browser's own name. */
export function browserLabel(nav: { userAgent: string; userAgentData?: { brands: { brand: string }[] } }): string {
  if (/Firefox\//.test(nav.userAgent)) return 'Firefox';
  const brand = nav.userAgentData?.brands.find((b) => !/not.?a.?brand|chromium/i.test(b.brand))?.brand;
  if (brand) return brand.replace(/^(Google|Microsoft) /, '');
  return /Edg\//.test(nav.userAgent) ? 'Edge' : 'Chrome';
}

/** The name the account lists this browser under: "Chrome on Ada’s MacBook" when the app there said, else "Chrome on macOS". */
export function defaultDeviceName(browser: string, host: HostInfo | null, os: string | undefined): string {
  const where = host?.computer?.trim() || SYSTEMS[os ?? ''] || 'this computer';
  return `${browser} on ${where}`.slice(0, 120);
}

/** A JSON-RPC connection to the server's /api/ws from this extension page (signed in with `token` when given). */
export function serverRpc(origin: string, token?: { token: string; device: { id: string; name: string; platform: string } }): Promise<{ rpc: RpcClient<AppContract>; close(): void }> {
  const url = new URL(origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = RPC_SOCKET_PATH;
  const socket = new WebSocket(url.toString(), token ? [WS_PROTOCOL, wsAuthProtocol(token)] : [WS_PROTOCOL]);
  const handlers = new Set<(m: RpcMessage) => void>();
  const closers = new Set<() => void>();
  const transport: Transport = {
    send: (m) => socket.send(JSON.stringify(m)),
    onMessage: (h) => (handlers.add(h), () => void handlers.delete(h)),
    onClose: (h) => (closers.add(h), () => void closers.delete(h)),
  };
  socket.onmessage = (event) => {
    if (typeof event.data !== 'string') return;
    try {
      const message = JSON.parse(event.data) as RpcMessage;
      handlers.forEach((h) => h(message));
    } catch {
      // Not a message.
    }
  };
  socket.onclose = () => closers.forEach((h) => h());
  return new Promise((resolve, reject) => {
    socket.onopen = () => resolve({ rpc: createRpcClient(contract, transport), close: () => socket.close(1000) });
    socket.onerror = () => reject(new Error('Can’t reach that server.'));
  });
}

/** Whether the server lets the browser sign in by itself (`extensionProtocol` on /api/health), and its address to use. */
export async function checkServer(origin: string, fetcher: typeof fetch = fetch): Promise<{ url: string }> {
  let health: { app?: unknown; extensionProtocol?: unknown; url?: unknown };
  try {
    const response = await fetcher(`${origin}/api/health`, { credentials: 'omit' });
    health = (await response.json()) as typeof health;
  } catch {
    throw new Error('Can’t reach that server. Check the address, and that this computer can open it in the browser.');
  }
  if (health.app !== 'atelier') throw new Error('That address isn’t an Atelier server.');
  if (typeof health.extensionProtocol !== 'number') throw new Error('Update this Atelier server to sign in from the browser.');
  // A server found by its address on the network may name the address people use.
  const preferred = typeof health.url === 'string' ? serverOrigin(health.url) : null;
  return { url: preferred ?? origin };
}

export interface SignInSteps {
  /** The code to compare and the page to approve it on (opened in a tab). */
  onCode(code: string, verifyUrl: string): void;
  signal: AbortSignal;
  wait?: (ms: number) => Promise<void>;
}

/** Signs this browser in to the server at `origin`; resolves with what the worker keeps. */
export async function signInToServer(origin: string, name: string, platform: 'chrome-extension' | 'firefox-extension', steps: SignInSteps): Promise<ServerSignIn> {
  const wait = steps.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const { rpc, close } = await serverRpc(origin);
  try {
    const start = await rpc.call('auth.terminalStart', { deviceName: name, platform });
    steps.onCode(start.code, start.verifyUrlComplete);
    while (!steps.signal.aborted) {
      await wait(2_000);
      if (steps.signal.aborted) break;
      const polled = await rpc.call('auth.terminalPoll', { pollToken: start.pollToken });
      if (polled.state === 'approved') return { url: origin, token: polled.token, deviceId: newId(), name, remote: true, user: polled.user.name || polled.user.username };
      if (polled.state === 'denied') throw new Error('The sign-in was denied on the server.');
      if (polled.state === 'expired') throw new Error('The code expired. Sign in again.');
    }
    throw new Error('Stopped.');
  } finally {
    close();
  }
}

/** Signs the browser out on the server (its sign-in ends there too); the caller forgets it here whatever happens. */
export async function signOutOfServer(signIn: ServerSignIn, platform: 'chrome-extension' | 'firefox-extension'): Promise<void> {
  const { rpc, close } = await serverRpc(signIn.url, { token: signIn.token, device: { id: signIn.deviceId, name: signIn.name, platform } });
  try {
    await rpc.call('auth.logout', {});
  } finally {
    close();
  }
}
