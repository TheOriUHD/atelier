/**
 * Signing a browser's WebSocket in (no zod here: the browser extension's worker imports this file alone). A browser's
 * WebSocket can't send headers, so the browser extension signs its sockets (the device link and the side panel's RPC)
 * in through the subprotocol list instead: `[WS_PROTOCOL, wsAuthProtocol(auth)]`. The server answers with WS_PROTOCOL,
 * never echoing the token. Only the base64url alphabet goes in it, which a subprotocol name allows.
 */

export const DEVICE_LINK_PATH = '/api/devices/link';
/** The RPC socket a window (or the extension's side panel) uses. */
export const RPC_SOCKET_PATH = '/api/ws';

/**
 * The server pings the device this often and the device answers. Each end drops a link that stays quiet for
 * two pings: the device connects again, and the server shows its workspaces as unavailable meanwhile.
 */
export const DEVICE_LINK_PING_MS = 10_000;

export const WS_PROTOCOL = 'atelier';
export const WS_AUTH_PREFIX = 'atelier.auth.';

export interface WsAuthFields {
  token: string;
  device?: { id: string; name: string; platform: string };
}

const base64url = (text: string) => {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export function wsAuthProtocol(auth: WsAuthFields): string {
  return WS_AUTH_PREFIX + base64url(JSON.stringify(auth));
}

/** The JSON in a `Sec-WebSocket-Protocol` request header's sign-in entry, unchecked; undefined when there is none. */
export function wsAuthJson(header: string | undefined | null): unknown {
  const entry = (header ?? '')
    .split(',')
    .map((p) => p.trim())
    .find((p) => p.startsWith(WS_AUTH_PREFIX));
  if (!entry || entry.length > 2048) return undefined;
  try {
    const data = entry.slice(WS_AUTH_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))));
  } catch {
    return undefined;
  }
}

/** An extension's own page or worker: `chrome-extension://<id>` or `moz-extension://<uuid>`. */
export const isExtensionOrigin = (origin: string | undefined | null): boolean => /^(chrome|moz)-extension:\/\/[a-z0-9-]{1,64}$/i.test(origin ?? '');
