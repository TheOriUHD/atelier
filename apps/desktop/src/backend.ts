/**
 * Backend entry for the Electron utility process. Runs the same createBackend() as the web server;
 * secrets are encrypted by main's safeStorage, renderer connections arrive as MessagePorts.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { parseByteRange, type ControllerEvent, type RpcMessage, type Transport } from '@atelier/protocol';
import { createBackend, hostRunnerBinary, type Cipher } from '@atelier/core';
import type { BackendToMain, MainToBackend } from './bridge.ts';
import { localConfigDir, localDataDir } from './data-dir.ts';
import { DESKTOP_USER_AGENT } from './relay.ts';
import { createWebFetch } from './web-fetch.ts';

const parentPort = process.parentPort;
const send = (m: BackendToMain) => parentPort.postMessage(m);

let nextId = 1;
const pending = new Map<number, { resolve: (v: string) => void; reject: (e: Error) => void }>();
const request = (op: 'encrypt' | 'decrypt', value: string) =>
  new Promise<string>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ kind: 'req', id, op, value });
  });
/** Computer use goes through main, which owns the helper and decides what each session may do. */
const askComputer = (sessionId: string, method: string, params: unknown) =>
  new Promise<string>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ kind: 'req', id, op: 'computer', sessionId, method, params });
  }).then((json) => JSON.parse(json) as unknown);
const computerEvents = new Set<(sessionId: string, event: ControllerEvent) => void>();

const cipher: Cipher = {
  encrypt: (plaintext) => request('encrypt', plaintext).then((b64) => `ss1:${b64}`),
  decrypt: (ciphertext) => {
    if (!ciphertext.startsWith('ss1:')) return Promise.reject(new Error('Unknown secret format'));
    return request('decrypt', ciphertext.slice(4));
  },
};

const runnerDir = process.env.ATELIER_RUNNER_DIR;
// Without a runner build for this machine, local folders can't be opened (Code and Work need one).
const hasRunner = runnerDir !== undefined && existsSync(hostRunnerBinary(runnerDir));
if (!hasRunner) console.error(`No runner build in ${runnerDir ?? '(unset)'}; run \`pnpm runner:build\` to use local folders.`);
// Chromium's network stack for search engines' result pages (utility processes may use `net`; the bundle keeps
// `electron` external, so it is loaded the way the process itself does).
const { net } = createRequire(import.meta.url)('electron') as typeof import('electron');
const backend = await createBackend({
  chatgptChat: { request: (operation, value = '') => new Promise<string>((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); send({ kind: 'req', id, op: 'chatgptChat', operation, value }); }) },
  webFetch: createWebFetch(net),
  surface: 'desktop',
  configDir: localConfigDir(),
  dataDir: localDataDir(),
  cipher,
  ...(hasRunner ? { runnerDir } : {}),
  // Settings › Connection › Share on your network serves the same web app build the windows load (main.ts UI_DIR).
  share: { uiDir: existsSync(join(import.meta.dirname, 'ui', 'index.html')) ? join(import.meta.dirname, 'ui') : null },
  // Main keeps the folders "Show in Finder" and "Open in" may open: the backend's own, however they were added.
  folderTrusted: (root) => send({ kind: 'trusted', root }),
  // Guests work on this computer while a co-op room is open: main keeps it awake (keep-awake.ts).
  coopAwake: (sessionIds) => send({ kind: 'coop-awake', sessionIds }),
  // Atelier for Chrome: main holds the extension's connection (browser/bridge.ts).
  browser: {
    call: async (method, params) =>
      new Promise<string>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        send({ kind: 'req', id, op: 'browser', method, params });
      }).then((json) => JSON.parse(json) as never),
  },
  computer: {
    available: async () => (await askComputer('', 'available', {})) === true,
    call: async (sessionId, method, params) => (await askComputer(sessionId, method, params)) as never,
    onEvent: (handler) => void computerEvents.add(handler),
    name: () => hostname().replace(/\.local$/, ''),
  },
  env: process.env,
  logger: {
    info: (message, data) => console.log(message, data ?? ''),
    error: (message, error) => console.error(message, error instanceof Error ? error.message : error),
  },
});

/**
 * The bytes a blob request needs: all of the file, or only the part its `Range` header names, because a player asks for a
 * video in pieces and the whole file (up to 512 MB) shouldn't cross to the window for each. `main.ts` answers with the same header.
 */
/** The built-in backend has one person and checks nobody's access to a blob. */
const LOCAL_PERSON = '';

async function readBlob(sha256: string, range: string | undefined): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string; size: number } | undefined> {
  const source = await backend.blobSource(LOCAL_PERSON, sha256);
  if (!source) return undefined;
  const wanted = parseByteRange(range, source.size);
  if (wanted === 'unsatisfiable') return { bytes: new Uint8Array(), mime: source.mime, size: source.size };
  if (wanted) return { bytes: (await source.slice(wanted.start, wanted.end)) as Uint8Array<ArrayBuffer>, mime: source.mime, size: source.size };
  const whole = await backend.readBlob(sha256);
  return whole && { bytes: whole.bytes, mime: whole.mime, size: whole.bytes.byteLength };
}

parentPort.on('message', (event: { data: MainToBackend; ports: Electron.MessagePortMain[] }) => {
  const m = event.data;
  if (m.kind === 'res') {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.ok) p?.resolve(m.value);
    else p?.reject(new Error(m.error));
  } else if (m.kind === 'connect') {
    const port = event.ports[0];
    if (!port) return;
    const handlers = new Set<(msg: RpcMessage) => void>();
    const closeHandlers = new Set<() => void>();
    const transport: Transport = {
      send: (msg) => port.postMessage(msg),
      onMessage: (h) => (handlers.add(h), () => handlers.delete(h)),
      onClose: (h) => (closeHandlers.add(h), () => closeHandlers.delete(h)),
    };
    const disconnect = backend.connect(transport, { ...(m.token ? { token: m.token } : {}), client: { clientKind: 'desktop', userAgent: DESKTOP_USER_AGENT } });
    port.on('message', (e) => {
      for (const h of handlers) h(e.data as RpcMessage);
    });
    port.on('close', () => {
      for (const h of closeHandlers) h();
      disconnect();
    });
    port.start();
  } else if (m.kind === 'blob') {
    void readBlob(m.sha256, m.range).then(
      (blob) => send(blob ? { kind: 'blob', id: m.id, found: true, bytes: blob.bytes, mime: blob.mime, size: blob.size } : { kind: 'blob', id: m.id, found: false }),
      () => send({ kind: 'blob', id: m.id, found: false }),
    );
  } else if (m.kind === 'computerEvent') {
    for (const handler of computerEvents) handler(m.sessionId, m.event);
  } else if (m.kind === 'removeScreenLock') {
    void backend.removeScreenLock().catch((e: unknown) => console.error('Removing the screen lock failed:', e instanceof Error ? e.message : e));
  } else if (m.kind === 'shutdown') {
    void backend.dispose({ exiting: true }).then(() => process.exit(0));
  }
});

send({ kind: 'ready' });
