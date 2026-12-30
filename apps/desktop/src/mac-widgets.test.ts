import { mkdtemp, rm, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MacWidgets } from './mac-widgets.ts';

let dir: string;
let widgets: MacWidgets;
let signedIn = true;
let posted: { id: number; method: string; params: unknown }[];
let deliver: (message: unknown) => void;
let lose: () => void;
let opened = 0;
const reload = vi.fn();

// Sockets don't exist as files on Windows, and only a Mac has these widgets.
const there = it.skipIf(process.platform === 'win32');

const ask = (method: string, params?: unknown) =>
  new Promise<unknown>((resolve, reject) => {
    let text = '';
    const socket = connect(join(dir, 'app.sock'), () => socket.write(`${JSON.stringify({ method, params })}\n`));
    socket.on('data', (d) => (text += String(d)));
    socket.on('end', () => resolve(JSON.parse(text)));
    socket.on('error', reject);
  });

beforeEach(async () => {
  dir = await mkdtemp('/tmp/aw-');
  signedIn = true;
  posted = [];
  reload.mockClear();
  widgets = new MacWidgets({
    group: 'g',
    helper: '',
    signedIn: () => signedIn,
    account: () => (signedIn ? 'ada' : null),
    log: () => {},
    run: async (args) => (args.length ? dir : (reload(), '')),
    open: (to, ended) => {
      deliver = to;
      lose = ended;
      opened += 1;
      return {
        post: (m) => {
          const message = m as (typeof posted)[number];
          posted.push(message);
          deliver({ jsonrpc: '2.0', id: message.id, result: [{ id: 'w', title: 'W', updatedAt: 1, version: 1 }] });
        },
        close: () => {},
      };
    },
  });
  if (process.platform !== 'win32') await widgets.start();
  await vi.waitFor(async () => process.platform === 'win32' || expect((await stat(join(dir, 'app.sock'))).mode & 0o777).toBe(0o600));
});
afterEach(async () => {
  widgets.stop();
  await rm(dir, { recursive: true, force: true });
});

there('passes on what widgets need and nothing else', async () => {
  expect(await ask('widgets.list', {})).toEqual({ result: [{ id: 'w', title: 'W', updatedAt: 1, version: 1 }] });
  expect(await ask('sessions.list', {})).toEqual({ error: 'Widgets can not ask for that.' });
  expect(await ask('signedIn')).toEqual({ result: true });
  expect(await ask('account')).toEqual({ result: 'ada' });
  signedIn = false;
  expect(await ask('signedIn')).toEqual({ result: false });
  expect(await ask('account')).toEqual({ result: null });
  expect(posted.map((p) => p.method)).toEqual(['widgets.list']);
});

there('draws them again once for several changes', async () => {
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  for (let i = 0; i < 5; i++) deliver({ jsonrpc: '2.0', method: 'widgets.changed', params: {} });
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  await new Promise((r) => setTimeout(r, 600));
  expect(reload).toHaveBeenCalledTimes(2);
});

there('links up again after the connection was lost, and redraws', async () => {
  await vi.waitFor(() => expect(reload).toHaveBeenCalled());
  reload.mockClear();
  const before = opened;
  lose();
  await vi.waitFor(() => expect(opened).toBe(before + 1), { timeout: 8000 });
  await vi.waitFor(() => expect(reload).toHaveBeenCalled());
  signedIn = false;
  lose();
  await new Promise((r) => setTimeout(r, 5500));
  expect(opened).toBe(before + 1);
}, 20_000);
