// Driving a real Firefox in the e2e specs (browser-panel-firefox, browser-server-firefox).

/**
 * Firefox's own remote protocol (Marionette, which geckodriver speaks): unlike WebDriver BiDi it may open the add-on's
 * pages in a tab. Messages are `<length>:<json>`; a command is [0, id, name, params], its answer [1, id, error, result].
 */
export async function marionette(port: number): Promise<(name: string, params: object) => Promise<Record<string, unknown>>> {
  const { connect } = await import('node:net');
  let socket: import('node:net').Socket | null = null;
  for (let i = 0; i < 150 && !socket; i++) {
    await new Promise((r) => setTimeout(r, 200));
    socket = await new Promise((done) => {
      const s = connect(port, '127.0.0.1');
      s.once('connect', () => done(s));
      s.once('error', () => done(null));
    });
  }
  if (!socket) throw new Error('Firefox did not open Marionette.');
  let buffer = Buffer.alloc(0);
  const waiting = new Map<number, { done: (v: Record<string, unknown>) => void; fail: (e: Error) => void }>();
  let greeted: () => void;
  const greeting = new Promise<void>((r) => (greeted = r));
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(':');
      if (colon < 0) return;
      const length = Number(buffer.subarray(0, colon).toString());
      if (buffer.length < colon + 1 + length) return;
      const message = JSON.parse(buffer.subarray(colon + 1, colon + 1 + length).toString()) as unknown;
      buffer = buffer.subarray(colon + 1 + length);
      if (!Array.isArray(message)) {
        greeted();
        continue;
      }
      const [, id, error, result] = message as [number, number, { error: string; message: string } | null, Record<string, unknown>];
      const entry = waiting.get(id);
      waiting.delete(id);
      if (error) entry?.fail(new Error(`${error.error}: ${error.message}`));
      else entry?.done(result ?? {});
    }
  });
  await greeting;
  let id = 0;
  return (name, params) =>
    new Promise((done, fail) => {
      const mine = ++id;
      waiting.set(mine, { done, fail });
      const body = Buffer.from(JSON.stringify([0, mine, name, params]));
      socket!.write(Buffer.concat([Buffer.from(`${body.length}:`), body]));
    });
}
