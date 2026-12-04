import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RpcMessage } from '@atelier/protocol';
import type { ReconnectingTransport } from '../lib/platform.ts';

const SHA = 'a'.repeat(64);

/** The panel's connection to the app, answering panel.blob with `answer`. */
function fakeTransport(answer: (sha: string) => { mime: string; dataBase64: string } | null) {
  const handlers = new Set<(m: RpcMessage) => void>();
  const sent: { id: string; method: string; params: { sha256: string } }[] = [];
  const transport: ReconnectingTransport = {
    send: (m) => {
      const call = m as unknown as { id: string; method: string; params: { sha256: string } };
      sent.push(call);
      const found = answer(call.params.sha256);
      queueMicrotask(() =>
        handlers.forEach((h) => h((found ? { jsonrpc: '2.0', id: call.id, result: found } : { jsonrpc: '2.0', id: call.id, error: { code: -32004, message: 'no' } }) as unknown as RpcMessage)),
      );
    },
    onMessage: (h) => (handlers.add(h), () => void handlers.delete(h)),
    onClose: () => () => {},
    onReconnect: () => () => {},
    onStatus: () => () => {},
  };
  return { transport, sent };
}

const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).reverse().forEach((stop) => stop());
  vi.resetModules();
  vi.restoreAllMocks();
});

async function load() {
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:test/1');
  return import('./blobs.ts');
}

describe('stored files in the side panel', () => {
  it('gives a stand-in address until a file is here, then its object URL', async () => {
    const { panelBlobUrl, standInSha, loadPanelBlob, startPanelBlobs } = await load();
    const { transport, sent } = fakeTransport(() => ({ mime: 'image/png', dataBase64: 'AQID' }));
    stops.push(startPanelBlobs(transport));
    const standIn = panelBlobUrl(SHA);
    expect(standInSha(standIn)).toBe(SHA);
    expect(standInSha('https://example.com/blob/' + SHA)).toBeNull();
    expect(await loadPanelBlob(SHA)).toBe('blob:test/1');
    expect(panelBlobUrl(SHA)).toBe('blob:test/1');
    // Once here, it isn't asked for again.
    await loadPanelBlob(SHA);
    expect(sent.filter((m) => m.method === 'panel.blob')).toHaveLength(1);
  });

  it('swaps a picture’s stand-in for a blank while it loads and for the file once it has', async () => {
    const { panelBlobUrl, startPanelBlobs } = await load();
    const { transport } = fakeTransport(() => ({ mime: 'image/png', dataBase64: 'AQID' }));
    stops.push(startPanelBlobs(transport));
    const img = document.createElement('img');
    img.setAttribute('src', panelBlobUrl(SHA));
    document.body.append(img);
    await vi.waitFor(() => expect(img.getAttribute('src')).toBe('blob:test/1'));
    img.remove();
  });

  it('leaves a missing file without an address, and fetch of a stand-in loads the file', async () => {
    const { panelBlobUrl, startPanelBlobs } = await load();
    const other = 'b'.repeat(64);
    const fetched: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL) => (fetched.push(String(input)), new Response('ok'));
    stops.push(() => void (globalThis.fetch = realFetch));
    const { transport } = fakeTransport((sha) => (sha === SHA ? { mime: 'image/png', dataBase64: 'AQID' } : null));
    stops.push(startPanelBlobs(transport));
    const video = document.createElement('video');
    video.setAttribute('src', panelBlobUrl(other));
    document.body.append(video);
    await vi.waitFor(() => expect(video.hasAttribute('src')).toBe(false));
    expect((await fetch(panelBlobUrl(other))).status).toBe(404);
    await fetch(panelBlobUrl(SHA));
    expect(fetched).toEqual(['blob:test/1']);
    video.remove();
  });
});
