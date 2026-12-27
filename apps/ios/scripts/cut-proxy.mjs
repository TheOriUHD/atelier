#!/usr/bin/env node
// A connection that can be cut, in front of live-server.mjs, for the UI tests of sending without a connection.
//   node apps/ios/scripts/cut-proxy.mjs [listen=17411] [to=17401] [control=17412]
// GET http://127.0.0.1:<control>/off cuts every connection and refuses new ones; /on lets them through again.
import http from 'node:http';
import net from 'node:net';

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
    on = req.url !== '/off';
    if (!on) for (const socket of open) socket.destroy();
    res.end(on ? 'on' : 'off');
  })
  .listen(control, '127.0.0.1', () => console.log(`127.0.0.1:${listen} → ${to}, control ${control}`));
