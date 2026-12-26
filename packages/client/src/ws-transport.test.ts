import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { wsTransport, type HeaderWebSocket } from './ws-transport.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('replaces a connection that died in the computer’s sleep, before a call finds out', async () => {
  const sockets: { onopen(): void; sent: { id: unknown; method: string }[]; closed: boolean }[] = [];
  class FakeSocket {
    onopen = () => {};
    sent: { id: unknown; method: string }[] = [];
    closed = false;
    constructor() {
      sockets.push(this);
    }
    send(text: string) {
      this.sent.push(JSON.parse(text) as { id: unknown; method: string });
    }
    close() {
      this.closed = true;
    }
  }
  const transport = wsTransport({ serverUrl: 'https://atelier.example.com', headers: () => ({}), WebSocket: FakeSocket as unknown as HeaderWebSocket });
  const events: string[] = [];
  transport.onClose!(() => events.push('close'));
  transport.onReconnect(() => events.push('reconnect'));
  sockets[0]!.onopen();

  vi.setSystemTime(Date.now() + 3_600_000);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(sockets[0]!.sent.map((m) => m.method)).toEqual(['app.info']);
  await vi.advanceTimersByTimeAsync(4_000);
  sockets[1]!.onopen();
  await vi.advanceTimersByTimeAsync(0);
  expect(events).toEqual(['close']);
  transport.send({ jsonrpc: '2.0', id: 1, method: 'sessions.list' });
  sockets[2]!.onopen();
  expect(sockets[2]!.sent.map((m) => m.id)).toEqual([1]);
  expect(events).toEqual(['close', 'reconnect']);
  expect(sockets[0]!.closed).toBe(true);
  transport.close();
});
