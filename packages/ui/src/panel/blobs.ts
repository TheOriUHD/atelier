/**
 * Stored files (pictures, videos, sounds) in the browser extension's side panel. The app's window loads them from its
 * `atelier-blob:` scheme and the web app from /api/blobs; the panel can reach neither, so it asks the app for the bytes
 * (PANEL_BLOB_METHOD, answered by the desktop app itself) and shows them from an object URL.
 *
 * `blobUrl` must answer at once, so until a file is here the panel's blobUrl is a stand-in address (this page's origin +
 * /blob/<sha256>). Elements that get one are watched: the stand-in is swapped for a blank while the file loads (so no
 * picture fails and shows its error state) and for the file's object URL once it has. `fetch` of a stand-in loads the file
 * too. React leaves the swapped address alone: it sets an attribute again only when its own value changes.
 */
import { PANEL_BLOB_METHOD, type RpcMessage } from '@atelier/protocol';
import type { ReconnectingTransport } from '../lib/platform.ts';

const PREFIX = typeof location !== 'undefined' ? `${location.origin}/blob/` : 'about:blank#blob/';
/** A transparent pixel: a picture waiting for its file. */
const BLANK_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const ATTRIBUTES = ['src', 'href', 'poster'] as const;

const ready = new Map<string, string>();
const loading = new Map<string, Promise<string | null>>();
let transport: ReconnectingTransport | null = null;
let seq = 0;

/** The address the panel gives a stored file now: its object URL once loaded, else the stand-in. */
export function panelBlobUrl(sha256: string): string {
  return ready.get(sha256) ?? `${PREFIX}${sha256}`;
}

/** The stored file named by a stand-in address, if `url` is one. */
export function standInSha(url: string): string | null {
  if (!url.startsWith(PREFIX)) return null;
  const sha = url.slice(PREFIX.length);
  return /^[0-9a-f]{64}$/.test(sha) ? sha : null;
}

function base64Bytes(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Loads a stored file from the app: its object URL, or null when the app has none (or is too old to send it). */
export function loadPanelBlob(sha256: string): Promise<string | null> {
  const done = ready.get(sha256);
  if (done) return Promise.resolve(done);
  const pending = loading.get(sha256);
  if (pending) return pending;
  const t = transport;
  if (!t) return Promise.resolve(null);
  const id = `panel-blob-${++seq}`;
  const promise = new Promise<string | null>((resolve) => {
    const finish = (url: string | null) => {
      off();
      offClose();
      clearTimeout(timer);
      loading.delete(sha256);
      if (url) ready.set(sha256, url);
      resolve(url);
    };
    const off = t.onMessage((message) => {
      const m = message as { id?: unknown; result?: { mime?: string; dataBase64?: string }; error?: unknown };
      if (m.id !== id) return;
      if (!m.result?.dataBase64) return finish(null);
      finish(URL.createObjectURL(new Blob([base64Bytes(m.result.dataBase64)], { type: m.result.mime ?? 'application/octet-stream' })));
    });
    // The connection went: try again on the next look.
    const offClose = t.onClose?.(() => finish(null)) ?? (() => {});
    const timer = setTimeout(() => finish(null), 120_000);
    t.send({ jsonrpc: '2.0', id, method: PANEL_BLOB_METHOD, params: { sha256 } } as unknown as RpcMessage);
  });
  loading.set(sha256, promise);
  return promise;
}

function swap(element: Element): void {
  for (const name of ATTRIBUTES) {
    const value = element.getAttribute(name);
    const sha = value ? standInSha(value) : null;
    if (!sha) continue;
    const loaded = ready.get(sha);
    if (loaded) {
      element.setAttribute(name, loaded);
      continue;
    }
    // While it loads: a blank picture, or no address at all (a video or sound with none waits quietly).
    if (name === 'src' && element instanceof HTMLImageElement) element.setAttribute('src', BLANK_PICTURE);
    else if (name === 'href') element.setAttribute('href', '#');
    else element.removeAttribute(name);
    void loadPanelBlob(sha).then((url) => {
      // Only if nothing else was put there meanwhile.
      const now = element.getAttribute(name);
      if (url && (now === null || now === BLANK_PICTURE || now === '#')) element.setAttribute(name, url);
    });
  }
}

function swapAll(root: ParentNode): void {
  if (root instanceof Element) swap(root);
  root.querySelectorAll?.('[src],[href],[poster]').forEach(swap);
}

/**
 * Starts serving stored files in the panel: watches the page for stand-in addresses and lets `fetch` load them.
 * `connection` is the panel's connection to the app. Returns how to stop (tests).
 */
export function startPanelBlobs(connection: ReconnectingTransport): () => void {
  if (transport) return () => {};
  transport = connection;
  swapAll(document);
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === 'attributes') swap(change.target as Element);
      else change.addedNodes.forEach((node) => node instanceof Element && swapAll(node));
    }
  });
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: [...ATTRIBUTES] });
  const fetchNative = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const sha = standInSha(url);
    if (!sha) return fetchNative.call(globalThis, input, init);
    const loaded = await loadPanelBlob(sha);
    return loaded ? fetchNative.call(globalThis, loaded, init) : new Response('Not found', { status: 404 });
  };
  return () => {
    observer.disconnect();
    globalThis.fetch = fetchNative;
    transport = null;
  };
}
