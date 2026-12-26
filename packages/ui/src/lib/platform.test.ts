import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RpcMessage } from '@atelier/protocol';
import { desktopTransport, webSocketTransport } from './platform.ts';

/** Delivers a backend port the way the preload does. */
function deliver(port: MessagePort) {
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'atelier:backend-port' }, source: window, ports: [port as unknown as globalThis.MessagePort] }));
}

/** Closes the backend's end and waits until the renderer's end has seen it. */
function drop(channel: MessageChannel) {
  const closed = new Promise((resolve) => channel.port1.once('close', resolve));
  channel.port2.close();
  return closed;
}

/** A transport lasts as long as its page: between tests its listeners go. */
const listening: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target) as (type: string, listener: EventListener) => void;
    vi.spyOn(target, 'addEventListener').mockImplementation(((type: string, listener: EventListener) => {
      add(type, listener);
      listening.push(() => target.removeEventListener(type, listener));
    }) as never);
  }
});
afterEach(() => {
  for (const off of listening.splice(0)) off();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('desktopTransport', () => {
  it('asks for a new port with backoff when its port closes, and reports the reconnect', async () => {
    const connect = vi.fn();
    const transport = desktopTransport({ connect });
    const events: string[] = [];
    transport.onStatus((up) => events.push(up ? 'up' : 'down'));
    transport.onClose!(() => events.push('close'));
    transport.onReconnect(() => events.push('reconnect'));
    expect(connect).toHaveBeenCalledTimes(1);

    const first = new MessageChannel();
    deliver(first.port1);
    await drop(first);
    expect(events).toEqual(['up', 'close', 'down']);
    expect(connect).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(250);
    expect(connect).toHaveBeenCalledTimes(2);

    // Messages sent while disconnected wait for the next port.
    const call: RpcMessage = { jsonrpc: '2.0', id: 1, method: 'app.info' };
    transport.send(call);
    const second = new MessageChannel();
    const received = new Promise((resolve) => second.port2.on('message', (m: object) => 'jsonrpc' in m && resolve(m)));
    deliver(second.port1);
    expect(events).toEqual(['up', 'close', 'down', 'up', 'reconnect']);
    expect(await received).toEqual(call);

    // A port that dies before the backend answered on it doubles the wait.
    await drop(second);
    vi.advanceTimersByTime(250);
    expect(connect).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(250);
    expect(connect).toHaveBeenCalledTimes(3);
  });
});

describe('desktopTransport in server mode', () => {
  it('passes on whether the relay reaches the server, and asks it to look when the window is back', async () => {
    const transport = desktopTransport({ connect: vi.fn() });
    const events: string[] = [];
    const calls: unknown[] = [];
    transport.onStatus((up) => events.push(up ? 'up' : 'down'));
    transport.onMessage((m) => calls.push(m));
    const channel = new MessageChannel();
    const heard: unknown[] = [];
    channel.port2.on('message', (m) => heard.push(m));
    deliver(channel.port1);
    channel.port2.postMessage({ link: 'down' });
    await vi.waitFor(() => expect(events).toEqual(['up', 'down']));
    channel.port2.postMessage({ link: 'up' });
    await vi.waitFor(() => expect(events).toEqual(['up', 'down', 'up']));
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(heard).toEqual([{ link: 'hello' }, { link: 'check', woke: true }]));
    expect(calls).toEqual([]);
    channel.port1.close();
  });
});

describe('webSocketTransport', () => {
  class FakeSocket {
    static all: FakeSocket[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    sent: { id?: unknown; method?: string }[] = [];
    closed = false;
    constructor() {
      FakeSocket.all.push(this);
    }
    send(text: string) {
      this.sent.push(JSON.parse(text) as { method: string });
    }
    close() {
      this.closed = true;
    }
  }
  const start = () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const transport = webSocketTransport();
    const events: string[] = [];
    transport.onStatus((up) => events.push(up ? 'up' : 'down'));
    transport.onClose!(() => events.push('close'));
    transport.onReconnect(() => events.push('reconnect'));
    return { transport, events, sockets: FakeSocket.all };
  };
  afterEach(() => vi.unstubAllGlobals());

  it('connects at once when the network is back, instead of waiting out the backoff', () => {
    const { events, sockets } = start();
    for (let i = 0; i < 6; i++) {
      sockets.at(-1)!.onclose!();
      vi.advanceTimersByTime(10_000);
    }
    sockets.at(-1)!.onclose!();
    const tried = sockets.length;
    window.dispatchEvent(new Event('online'));
    expect(sockets).toHaveLength(tried + 1);
    sockets.at(-1)!.onopen!();
    expect(events.at(-1)).toBe('up');
  });

  it('replaces a socket that died unseen before a click finds out; calls made meanwhile go to the new one', async () => {
    const { transport, events, sockets } = start();
    sockets[0]!.onopen!();
    window.dispatchEvent(new Event('online'));
    expect(sockets[0]!.sent.map((m) => m.method)).toEqual(['app.info']);
    vi.advanceTimersByTime(4_000);
    sockets[1]!.onopen!();
    await Promise.resolve();
    expect(events).toEqual(['up', 'close', 'down']);
    transport.send({ jsonrpc: '2.0', id: 7, method: 'sessions.list' });
    sockets[2]!.onopen!();
    expect(sockets[2]!.sent.map((m) => m.id)).toEqual([7]);
    expect(events).toEqual(['up', 'close', 'down', 'up', 'reconnect']);
    // What the old socket still does concerns nobody.
    sockets[0]!.onclose?.();
    expect(events).toHaveLength(5);
  });

  it('keeps a slow socket that answers', () => {
    const { events, sockets } = start();
    sockets[0]!.onopen!();
    window.dispatchEvent(new Event('online'));
    vi.advanceTimersByTime(4_500);
    sockets[0]!.onmessage!({ data: JSON.stringify({ jsonrpc: '2.0', id: sockets[0]!.sent[0]!.id, result: {} }) });
    vi.advanceTimersByTime(20_000);
    expect(events).toEqual(['up']);
    expect(sockets[0]!.closed).toBe(false);
  });
});
