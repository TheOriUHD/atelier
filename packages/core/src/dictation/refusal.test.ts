import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { connectWebSocket, refusalText, whyRefused } from './engine.ts';

describe('a refused live transcription', () => {
  it('says what the service said instead of "refused"', () => {
    const billing = JSON.stringify({ object: 'error', message: 'Please resolve your last payment failure to restore access.', type: 'billing_payment_failure', raw_status_code: 402 });
    expect(refusalText(402, billing)).toBe('Please resolve your last payment failure to restore access (402).');
    expect(refusalText(401, '')).toBe('The key was refused (401).');
    expect(refusalText(429, '')).toContain('Try again');
    expect(refusalText(500, '')).toBe('The connection was turned away (500).');
  });

  it('reads the reason by repeating the handshake, with the same key', async () => {
    let auth: string | undefined;
    const server = createServer((req, res) => {
      auth = req.headers.authorization;
      res.writeHead(402, { 'content-type': 'application/json' }).end(JSON.stringify({ message: 'Please resolve your last payment failure to restore access.' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/v1/audio/transcriptions/realtime?model=m`;
    try {
      expect(await whyRefused(url, { Authorization: 'Bearer k' })).toBe('Please resolve your last payment failure to restore access (402).');
      expect(auth).toBe('Bearer k');
      await expect(connectWebSocket(url, { Authorization: 'Bearer k' }, { onMessage() {}, onClose() {} }, new AbortController().signal)).rejects.toThrow('payment failure');
    } finally {
      server.close();
    }
  });

  it('keeps the plain message when nothing answers', async () => {
    expect(await whyRefused('ws://127.0.0.1:1/x', {}, 1_000)).toBeNull();
  });
});
