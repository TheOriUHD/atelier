import { afterEach, describe, expect, it, vi } from 'vitest';

/** A stand-in for the browser's runtime port to the extension's worker. */
function fakeExtension() {
  const ports: { posted: unknown[]; message: (m: unknown) => void; disconnect: () => void }[] = [];
  (globalThis as { chrome?: unknown }).chrome = {
    runtime: {
      connect: () => {
        const port = { posted: [] as unknown[], message: (_m: unknown) => {}, disconnect: () => {} };
        ports.push(port);
        return {
          postMessage: (m: unknown) => void port.posted.push(m),
          onMessage: { addListener: (l: (m: unknown) => void) => void (port.message = l) },
          onDisconnect: { addListener: (l: () => void) => void (port.disconnect = l) },
        };
      },
    },
  };
  return ports;
}

afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
  vi.useRealTimers();
  vi.resetModules();
});

describe('the side panel’s connection through the extension', () => {
  it('waits for the app to open it, then sends what was queued, and hears its answers', async () => {
    const ports = fakeExtension();
    const { panelLink, panelTransport } = await import('./link.ts');
    const transport = panelTransport();
    const heard: unknown[] = [];
    const status: boolean[] = [];
    transport.onMessage((m) => heard.push(m));
    transport.onStatus((c) => status.push(c));
    transport.send({ jsonrpc: '2.0', id: 1, method: 'prefs.get', params: {} });
    expect(ports[0]!.posted).toEqual([]);
    expect(panelLink.state()).toEqual({ kind: 'connecting' });

    ports[0]!.message({ state: 'open' });
    expect(panelLink.state()).toEqual({ kind: 'open' });
    expect(ports[0]!.posted).toEqual([{ rpc: { jsonrpc: '2.0', id: 1, method: 'prefs.get', params: {} } }]);
    ports[0]!.message({ rpc: { jsonrpc: '2.0', id: 1, result: {} } });
    expect(heard).toEqual([{ jsonrpc: '2.0', id: 1, result: {} }]);

    // The app went away: calls wait again, and the panel says why.
    ports[0]!.message({ state: 'offline' });
    expect(panelLink.state()).toEqual({ kind: 'offline' });
    expect(status).toEqual([true, false]);
    ports[0]!.message({ state: 'closed', problem: 'Sign in to the Atelier app first.' });
    expect(panelLink.state()).toEqual({ kind: 'closed', problem: 'Sign in to the Atelier app first.' });

    // The panel's own requests to the worker go on the same port.
    panelLink.share(7, 's1', 'A chat');
    panelLink.showing(7);
    panelLink.reveal({ session: 's1' });
    expect(ports[0]!.posted.slice(-3)).toEqual([{ share: { tab: 7, session: 's1', title: 'A chat' } }, { showing: { tab: 7 } }, { reveal: { session: 's1' } }]);
  });

  it('says the app is too old when it never answers, and connects to a new worker when the old one stops', async () => {
    vi.useFakeTimers();
    const ports = fakeExtension();
    const { panelLink, panelTransport } = await import('./link.ts');
    const transport = panelTransport();
    const reconnects = vi.fn();
    transport.onReconnect(reconnects);
    vi.advanceTimersByTime(6_000);
    expect(panelLink.state()).toMatchObject({ kind: 'closed', problem: expect.stringContaining('update the Atelier app') });

    ports[0]!.message({ state: 'open' });
    ports[0]!.disconnect();
    expect(panelLink.state()).toEqual({ kind: 'connecting' });
    vi.advanceTimersByTime(500);
    expect(ports).toHaveLength(2);
    ports[1]!.message({ state: 'open' });
    expect(reconnects).toHaveBeenCalledOnce();
  });

  it('says to update the app when an app from before this panel refuses its calls', async () => {
    const ports = fakeExtension();
    const { panelLink, panelTransport } = await import('./link.ts');
    const transport = panelTransport();
    const heard: unknown[] = [];
    transport.onMessage((m) => heard.push(m));
    ports[0]!.message({ state: 'open' });
    // Today's app words its refusal differently: that one goes to the call, as any error.
    const today = { jsonrpc: '2.0', id: 1, error: { code: -32601, message: "settings.set: open Atelier itself to do this (the browser's side panel can't)." } };
    ports[0]!.message({ rpc: today });
    expect(heard).toEqual([today]);
    expect(panelLink.state()).toEqual({ kind: 'open' });
    // 0.10.16-beta.1's.
    ports[0]!.message({ rpc: { jsonrpc: '2.0', id: 2, error: { code: -32601, message: "models.list isn't available from the browser's side panel." } } });
    expect(panelLink.state()).toMatchObject({ kind: 'closed', problem: expect.stringContaining('update the Atelier app') });
    expect(heard).toHaveLength(1);
  });
});
