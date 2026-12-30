#!/usr/bin/env node
// A connection that can be cut, in front of live-server.mjs, for the UI tests of sending without a connection.
//   node apps/ios/scripts/cut-proxy.mjs [listen=17411] [to=17401] [control=17412]
// GET http://127.0.0.1:<control>/off cuts every connection and refuses new ones; /on lets them through again.
// /push?udid=…&session=…&title=… shows the app in that simulator a notification about a chat, as Apple would deliver it.
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';

const [listen = 17411, to = 17401, control = 17412] = process.argv.slice(2).map(Number);
const open = new Set();
let on = true;
net
  .createServer((client) => {
    if (!on) return client.destroy();
    const server = net.connect(to, '127.0.0.1');
    for (const socket of [client, server]) {
      open.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => (open.delete(socket), client.destroy(), server.destroy()));
    }
    client.pipe(server).pipe(client);
  })
  .listen(listen, '127.0.0.1');
http
  .createServer((req, res) => {
    const { pathname, searchParams: ask } = new URL(req.url, 'http://127.0.0.1');
    if (pathname === '/push') {
      const push = spawn('xcrun', ['simctl', 'push', ask.get('udid'), 'dev.atelierhq.mobile', '-'], { stdio: ['pipe', 'ignore', 'inherit'] });
      push.stdin.end(JSON.stringify({ aps: { alert: { title: ask.get('title') ?? 'Finished', body: 'Tap to open' }, sound: 'default', 'thread-id': ask.get('session') }, ...(ask.has('sealed') ? {} : { sessionId: ask.get('session') }) }));
      push.on('close', (code) => res.end(code === 0 ? 'pushed' : 'failed'));
      return;
    }
    on = req.url !== '/off';
    if (!on) for (const socket of open) socket.destroy();
    res.end(on ? 'on' : 'off');
  })
  .listen(control, '127.0.0.1', () => console.log(`127.0.0.1:${listen} → ${to}, control ${control}`));
