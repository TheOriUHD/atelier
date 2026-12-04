import { describe, expect, it, vi } from 'vitest';
import { createServerLink, extensionHello, retryDelay, serverOrigin, socketUrl, type ServerSignIn, type ServerState } from './server-link.ts';

class FakeSocket {
  readyState = 0;
  sent: unknown[] = [];
  closed: number | undefined;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {}
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code = 1000) {
    this.closed = code;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(frame: object) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  end(code: number) {
    this.readyState = 3;
    this.onclose?.({ code, reason: '' });
  }
}

const signIn: ServerSignIn = { url: 'https://atelier.example', token: 'tok', deviceId: '1f1c0a52-4a8e-4d7a-9f53-1d2a3b4c5d6e', name: 'Chrome on Laptop', remote: true };
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(call: (method: string, params: unknown) => Promise<unknown> = async () => ({ ok: true })) {
  const sockets: FakeSocket[] = [];
  const states: ServerState[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const keepAlive = vi.fn();
  const refused = vi.fn();
  const link = createServerLink({
    openSocket: (url, protocols) => {
      const socket = new FakeSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    hello: async () => extensionHello({ version: '0.5.0', os: 'darwin', installId: 'a1b2c3d4-0000-4000-8000-000000000001', firefox: false, remote: true }),
    call,
    keepAlive,
    onState: (s) => states.push(s),
    onRefused: refused,
    setTimeout: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimeout: () => {},
  });
  return { link, sockets, states, timers, keepAlive, refused };
}

describe('the extension’s own device link to a server', () => {
  it('signs in through the subprotocol list, says hello, answers pings and the browser calls', async () => {
    const call = vi.fn(async (method: string) => (method === 'tabs.list' ? { tabs: [] } : {}));
    const { link, sockets, states, keepAlive } = setup(call);
    link.use(signIn, false);
    const socket = sockets[0]!;
    expect(socket.url).toBe('wss://atelier.example/api/devices/link');
    expect(socket.protocols[0]).toBe('atelier');
    expect(socket.protocols[1]).toMatch(/^atelier\.auth\./);
    socket.open();
    await flush();
    expect(states.at(-1)).toEqual({ state: 'online' });
    expect(socket.sent[0]).toMatchObject({ t: 'hello', hello: { services: ['browser'], extension: { browser: 'chrome', remote: true } } });

    socket.receive({ t: 'ping' });
    expect(keepAlive).toHaveBeenCalled();
    expect(socket.sent).toContainEqual({ t: 'pong' });

    socket.receive({ t: 'req', id: 7, request: { op: 'browser', method: 'tabs.list', params: { session: 's' } } });
    await flush();
    expect(call).toHaveBeenCalledWith('tabs.list', { session: 's' });
    expect(socket.sent).toContainEqual({ t: 'res', id: 7, ok: true, value: { tabs: [] } });

    // Nothing but the browser is lent.
    socket.receive({ t: 'req', id: 8, request: { op: 'scratch.create', name: 'x' } });
    socket.receive({ t: 'open', channel: 'c1', root: '/' });
    await flush();
    expect(socket.sent).toContainEqual(expect.objectContaining({ t: 'res', id: 8, ok: false, code: 'unsupported' }));
    expect(socket.sent).toContainEqual(expect.objectContaining({ t: 'closed', channel: 'c1' }));
  });

  it('says a failed call’s reason back', async () => {
    const { link, sockets } = setup(async () => {
      throw new Error('Tab 3 isn’t one of Atelier’s tabs');
    });
    link.use(signIn, false);
    sockets[0]!.open();
    sockets[0]!.receive({ t: 'req', id: 1, request: { op: 'browser', method: 'page.read', params: { tab: 3 } } });
    await flush();
    expect(sockets[0]!.sent).toContainEqual({ t: 'res', id: 1, ok: false, code: 'failed', error: 'Tab 3 isn’t one of Atelier’s tabs' });
  });

  it('connects again after a drop, backing off, and forgets a sign-in the server refuses', () => {
    const { link, sockets, states, timers, refused } = setup();
    link.use(signIn, true);
    expect(sockets[0]!.protocols).toHaveLength(2);
    sockets[0]!.open();
    sockets[0]!.end(1006);
    expect(states.at(-1)).toMatchObject({ state: 'offline' });
    const retry = timers.at(-1)!;
    expect(retry.ms).toBe(1_000);
    retry.fn();
    expect(sockets).toHaveLength(2);
    sockets[1]!.end(4401);
    expect(refused).toHaveBeenCalled();
    expect(states.at(-1)).toMatchObject({ state: 'signedOut' });
    link.nudge();
    expect(sockets).toHaveLength(2);
  });

  it('closes when signed out and reconnects with a new sign-in', () => {
    const { link, sockets, states } = setup();
    link.use(signIn, false);
    sockets[0]!.open();
    link.use(signIn, false);
    expect(sockets).toHaveLength(1);
    link.use({ ...signIn, token: 'new' }, false);
    expect(sockets[0]!.closed).toBe(1000);
    expect(sockets).toHaveLength(2);
    link.use(null, false);
    expect(sockets[1]!.closed).toBe(1000);
    expect(states.at(-1)).toEqual({ state: 'off' });
  });
});

describe('addresses', () => {
  it('takes a server as typed', () => {
    expect(serverOrigin('atelier.home')).toBe('https://atelier.home');
    expect(serverOrigin(' http://10.0.0.5:7340/x ')).toBe('http://10.0.0.5:7340');
    expect(serverOrigin('ftp://a')).toBeNull();
    expect(serverOrigin('https://user:pw@a')).toBeNull();
    expect(serverOrigin('')).toBeNull();
  });

  it('makes the socket addresses', () => {
    expect(socketUrl('http://10.0.0.5:7340', '/api/ws')).toBe('ws://10.0.0.5:7340/api/ws');
    expect(socketUrl('https://a.example', '/api/devices/link')).toBe('wss://a.example/api/devices/link');
  });

  it('backs off from a second to a minute', () => {
    expect([1, 2, 3, 7, 20].map(retryDelay)).toEqual([1_000, 2_000, 4_000, 60_000, 60_000]);
  });
});
