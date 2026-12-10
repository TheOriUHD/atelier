/** What a speech-to-text service looks like to a dictation (ARCHITECTURE §27), whichever way it hears. */
import { randomBytes } from 'node:crypto';

export interface DictationEngine {
  /** 16 kHz mono s16le PCM, in order. */
  write(pcm: Uint8Array): void;
  /** No more audio: resolves with everything said, once the service has heard the rest. */
  finish(): Promise<string>;
  /** Stops at once and keeps nothing. */
  abort(): void;
}

export interface EngineEvents {
  /** Everything heard so far; its end may still change. */
  onText(text: string): void;
  /** The service failed, and the dictation is over: said as the person reads it. */
  onError(message: string): void;
}

/** A WebSocket as an engine uses it: text frames only. */
export interface DictationSocket {
  send(text: string): void;
  close(): void;
}

export interface SocketHandlers {
  onMessage(text: string): void;
  /** Closed by either side; `reason` is the server's, when it gave one. */
  onClose(code: number, reason: string): void;
}

/** Opens a WebSocket with these headers (an API key), resolving once it is open. */
export type DictationConnect = (url: string, headers: Record<string, string>, handlers: SocketHandlers, signal: AbortSignal) => Promise<DictationSocket>;

/** Node's own WebSocket, which takes headers on the handshake (undici's `WebSocketInit`). */
export const connectWebSocket: DictationConnect = (url, headers, handlers, signal) =>
  new Promise((resolve, reject) => {
    // The init object is undici's, beyond the browser's (url, protocols): Node sends its headers with the handshake.
    const ws = new WebSocket(url, { headers } as unknown as string[]);
    let open = false;
    const onAbort = () => ws.close();
    signal.addEventListener('abort', onAbort, { once: true });
    // A handshake that never completes (a proxy that holds it) mustn't keep the window starting.
    const timer = setTimeout(() => {
      if (open) return;
      ws.close();
      reject(new Error(`${new URL(url).host} didn’t answer.`));
    }, 10_000);
    ws.onopen = () => {
      open = true;
      clearTimeout(timer);
      resolve({ send: (text) => ws.send(text), close: () => ws.close() });
    };
    ws.onmessage = ({ data }) => {
      if (typeof data === 'string') handlers.onMessage(data);
    };
    let refused = false;
    // A WebSocket that is turned away says nothing about why (a wrong key, an unpaid bill, a model that doesn't exist):
    // the same handshake once more as a plain request reads the service's answer.
    const refuse = () => {
      if (open || refused) return;
      refused = true;
      clearTimeout(timer);
      void whyRefused(url, headers).then((why) => reject(new Error(why ?? `The connection to ${new URL(url).host} was refused.`)));
    };
    ws.onerror = refuse;
    ws.onclose = ({ code, reason }) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (!open) refuse();
      else handlers.onClose(code, reason);
    };
  });

/** A turned-away handshake's answer in a sentence, or null when it can't be had (it connects, or nothing answers). */
export async function whyRefused(url: string, headers: Record<string, string>, timeoutMs = 5_000): Promise<string | null> {
  const target = new URL(url.replace(/^ws/, 'http'));
  const { request } = target.protocol === 'https:' ? await import('node:https') : await import('node:http');
  const answer = await new Promise<{ status: number; body: string } | null>((resolve) => {
    const req = request(target, {
      headers: { ...headers, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64') },
      timeout: timeoutMs,
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve(null);
    });
    req.on('response', (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        if (body.length < 4_000) body += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
  return answer ? refusalText(answer.status, answer.body) : null;
}

/** What a service's refusal of the handshake means, from its status and (JSON) body. */
export function refusalText(status: number, body: string): string {
  if (status === 401 || status === 403) return `The key was refused (${status}).`;
  if (status === 404) return 'There is no live transcription with that model (404). Choose another in Settings › General › Dictation.';
  if (status === 429) return 'Too many requests (429). Try again in a moment.';
  let detail = body.replace(/\s+/g, ' ').trim();
  try {
    const json = JSON.parse(body) as { error?: { message?: unknown } | string; detail?: unknown; message?: unknown };
    const message = typeof json.error === 'string' ? json.error : typeof json.error?.message === 'string' ? json.error.message : typeof json.message === 'string' ? json.message : typeof json.detail === 'string' ? json.detail : null;
    if (message) detail = message;
  } catch {
    // not JSON: the text as it came
  }
  return detail ? `${detail.slice(0, 200).replace(/[.\s]+$/, '')} (${status}).` : `The connection was turned away (${status}).`;
}

/** Spaces between two pieces of text, except between two pieces of a language written without them. */
export function joinText(a: string, b: string): string {
  const left = a.trimEnd();
  const right = b.trim();
  if (!left) return right;
  if (!right) return left;
  const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\u3000-\u303f\uff00-\uffef]/u;
  return unspaced.test(left.at(-1)!) && unspaced.test(right[0]!) ? left + right : `${left} ${right}`;
}
