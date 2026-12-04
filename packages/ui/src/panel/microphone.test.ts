import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  delete (globalThis as { chrome?: unknown }).chrome;
});

async function withState(state: PermissionState | Error) {
  const created: string[] = [];
  (globalThis as { chrome?: unknown }).chrome = {
    runtime: { getURL: (path: string) => `chrome-extension://x/${path}` },
    tabs: { create: async ({ url }: { url: string }) => void created.push(url) },
  };
  vi.stubGlobal('location', { protocol: 'chrome-extension:', origin: 'chrome-extension://x' });
  vi.stubGlobal('navigator', { permissions: { query: async () => (state instanceof Error ? Promise.reject(state) : { state }) } });
  const { panelMicrophoneReady } = await import('./microphone.ts');
  return { ready: await panelMicrophoneReady(), created };
}

describe('the microphone in the side panel', () => {
  it('dictates at once when the extension may use the microphone', async () => {
    expect(await withState('granted')).toEqual({ ready: true, created: [] });
  });
  it('opens the microphone page, where the browser asks, when it may not yet', async () => {
    expect(await withState('prompt')).toEqual({ ready: false, created: ['chrome-extension://x/microphone.html'] });
    expect(await withState('denied')).toEqual({ ready: false, created: ['chrome-extension://x/microphone.html'] });
  });
  it('lets the browser answer when it can’t say', async () => {
    expect(await withState(new TypeError('microphone'))).toEqual({ ready: true, created: [] });
  });
});
