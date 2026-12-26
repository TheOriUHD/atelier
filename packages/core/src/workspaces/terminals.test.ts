import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DETACHED_TTL_MS, KEPT_OUTPUT_CHARS, TerminalManager, type CommandNews } from './terminals.ts';
import type { Workspace } from './workspace.ts';

/** A workspace whose runner has PTYs that print what the test says, and remembers which were closed. */
function fakeWorkspace() {
  const listeners = new Map<string, Set<(n: { ptyId: string; b64?: string; code?: number }) => void>>();
  const closed: string[] = [];
  /** What the shell is doing; null as an older runner, without the method. */
  const doing: { status: { known: boolean; busy: boolean; secret: boolean } | null } = { status: { known: true, busy: false, secret: false } };
  let next = 1;
  const runner = {
    call: vi.fn(async (method: string, params: { ptyId?: string }) => {
      if (method === 'pty.open') return { ptyId: `pty-${next++}`, shell: 'bash', pid: 1 };
      if (method === 'pty.status') {
        if (!doing.status) throw new Error('method not found');
        return doing.status;
      }
      if (method === 'pty.close') closed.push(params.ptyId!);
      return null;
    }),
    on: (event: string, fn: (n: never) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(fn as never);
      listeners.set(event, set);
      return () => void set.delete(fn as never);
    },
  };
  const emit = (event: string, n: { ptyId: string; b64?: string; code?: number }) => listeners.get(event)?.forEach((fn) => fn(n));
  return {
    ws: { root: '/w', runner } as unknown as Workspace,
    closed,
    doing,
    print: (ptyId: string, text: string) => emit('pty.data', { ptyId, b64: Buffer.from(text).toString('base64') }),
    exit: (ptyId: string, code: number) => emit('pty.exit', { ptyId, code }),
  };
}

type Conn = { name: string };
const a: Conn = { name: 'a' };
const b: Conn = { name: 'b' };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('TerminalManager', () => {
  const setup = () => {
    const seen: string[] = [];
    const events = { data: vi.fn((c: Conn, _id: string, d: string) => void seen.push(`${c.name}:${d}`)), exit: vi.fn() };
    return { ...fakeWorkspace(), seen, events, terminals: new TerminalManager<Conn>(events) };
  };

  it('sends output to the connection showing the terminal, and only lets it type', async () => {
    const { ws, terminals, print, seen } = setup();
    const id = await terminals.open(a, 'ada', ws, { cols: 80, rows: 24 });
    print('pty-1', 'hello ');
    expect(seen).toEqual(['a:hello ']);
    await expect(terminals.write(b, id, 'x')).rejects.toThrow('This terminal is closed.');
    await terminals.write(a, id, 'ls\n');
    expect(ws.runner.call).toHaveBeenCalledWith('pty.write', { ptyId: 'pty-1', data: 'ls\n' });
  });

  it('tells what it is doing only to the connection showing it, and null where the runner cannot tell', async () => {
    const { ws, terminals, doing } = setup();
    const id = await terminals.open(a, 'ada', ws, { cols: 80, rows: 24 });
    doing.status = { known: true, busy: true, secret: false };
    expect(await terminals.statusFor(a, id)).toEqual({ busy: true, secret: false });
    await expect(terminals.statusFor(b, id)).rejects.toThrow('This terminal is closed.');
    doing.status = null;
    expect(await terminals.statusFor(a, id)).toBeNull();
  });

  it('keeps running after its connection goes away and catches the next one up', async () => {
    const { ws, terminals, print, seen, closed } = setup();
    const id = await terminals.open(a, 'ada', ws, { cols: 80, rows: 24 });
    print('pty-1', 'before ');
    terminals.detachAll(a);
    print('pty-1', 'while away');
    expect(seen).toEqual(['a:before ']);
    await vi.advanceTimersByTimeAsync(DETACHED_TTL_MS - 1000);
    // The client saw 7 characters before it dropped.
    expect(terminals.attach(b, 'ada', id, 7)).toEqual({ data: 'while away', truncated: false });
    print('pty-1', '!');
    expect(seen).toEqual(['a:before ', 'b:!']);
    await vi.advanceTimersByTimeAsync(DETACHED_TTL_MS);
    expect(closed).toEqual([]);
    expect(terminals.attach(b, 'ada', id, 18)).toEqual({ data: '', truncated: false });
  });

  it('only lets the person who opened it attach it', async () => {
    const { ws, terminals } = setup();
    const id = await terminals.open(a, 'ada', ws, { cols: 80, rows: 24 });
    terminals.detachAll(a);
    expect(() => terminals.attach(b, 'bob', id, 0)).toThrow('This terminal is closed.');
  });

  it('says when more went by than it kept', async () => {
    const { ws, terminals, print } = setup();
    const id = await terminals.open(a, 'ada', ws, { cols: 80, rows: 24 });
    terminals.detachAll(a);
    print('pty-1', 'x'.repeat(KEPT_OUTPUT_CHARS + 10));
    const caught = terminals.attach(b, 'ada', id, 0);
    expect(caught.data).toHaveLength(KEPT_OUTPUT_CHARS);
    expect(caught.truncated).toBe(true);
  });

  it('closes a terminal nobody attaches in time', async () => {
    const { ws, terminals, closed } = setup();
    const id = await terminals.open(a, 'ada', ws, { cols: 80, rows: 24 });
    terminals.detachAll(a);
    await vi.advanceTimersByTimeAsync(DETACHED_TTL_MS);
    expect(closed).toEqual(['pty-1']);
    expect(() => terminals.attach(b, 'ada', id, 0)).toThrow('This terminal is closed.');
  });

  it('tells the connection showing it when the shell exits, and forgets it', async () => {
    const { ws, terminals, exit, events } = setup();
    const id = await terminals.open(a, 'ada', ws, { cols: 80, rows: 24 });
    exit('pty-1', 0);
    expect(events.exit).toHaveBeenCalledWith(a, id, 0);
    await expect(terminals.write(a, id, 'x')).rejects.toThrow('This terminal is closed.');
  });

  it('starts in the workspace root, or in a folder of it', async () => {
    const { ws, terminals } = setup();
    await terminals.open(a, 'ada', ws, { cols: 80, rows: 24 });
    await terminals.open(a, 'ada', ws, { cols: 100, rows: 30 }, 'src/lib');
    expect(ws.runner.call).toHaveBeenCalledWith('pty.open', { cwd: '/w', cols: 80, rows: 24 });
    expect(ws.runner.call).toHaveBeenCalledWith('pty.open', { cwd: 'src/lib', cols: 100, rows: 30 });
  });
});

describe('commands in a terminal beside a session', () => {
  const PLACE = { sessionId: 's1', key: 'k3f9' };
  const busy = { known: true, busy: true, secret: false };
  const idle = { known: true, busy: false, secret: false };
  const password = { known: true, busy: true, secret: true };
  const setup = async () => {
    const news: CommandNews[] = [];
    const fake = fakeWorkspace();
    const terminals = new TerminalManager<Conn>({ data: vi.fn(), exit: vi.fn(), news: (n) => void news.push(n) });
    const id = await terminals.open(a, 'ada', fake.ws, { cols: 80, rows: 24 }, undefined, PLACE);
    fake.print('pty-1', '$ ');
    return { ...fake, terminals, id, news };
  };
  const typed = (ws: Workspace) => vi.mocked(ws.runner.call).mock.calls.filter(([m]) => m === 'pty.write').map(([, p]) => (p as { data: string }).data);

  it('stops at a password prompt, and tells when the command ends after the person typed it', async () => {
    const { ws, terminals, id, doing, print, news } = await setup();
    expect(terminals.at(PLACE)).toBe(id);
    const first = terminals.run(id, 'sudo true', 'Deck', true);
    await vi.advanceTimersByTimeAsync(1);
    expect(typed(ws)).toEqual(['sudo true\r']);
    doing.status = password;
    print('pty-1', 'sudo true\r\nPassword:');
    await vi.advanceTimersByTimeAsync(1100);
    expect(await first).toMatchObject({ ...PLACE, state: 'password', output: 'sudo true\r\nPassword:', by: 'assistant' });
    // Mistyped: it asks again, which the person sees for themselves.
    print('pty-1', '\r\nSorry, try again.\r\nPassword:');
    await vi.advanceTimersByTimeAsync(1100);
    expect(news).toEqual([]);
    doing.status = idle;
    print('pty-1', '\r\ndone\r\n$ ');
    await vi.advanceTimersByTimeAsync(1100);
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({ state: 'finished', command: 'sudo true' });
    // What the person does there afterwards is theirs.
    print('pty-1', 'ls\r\n$ ');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(news).toHaveLength(1);
  });

  it('never types into a running program or a password prompt, nor where it can’t tell in a terminal that isn’t new', async () => {
    const { ws, terminals, id, doing } = await setup();
    doing.status = busy;
    await expect(terminals.run(id, 'ls', 'T', false)).rejects.toThrow('still running');
    doing.status = { known: true, busy: false, secret: true };
    await expect(terminals.run(id, 'ls', 'T', false)).rejects.toThrow('still running');
    doing.status = null;
    await expect(terminals.run(id, 'ls', 'T', false)).rejects.toThrow('can’t be told');
    expect(typed(ws)).toEqual([]);
  });

  it('tells of a server that is up, but not of every line it logs', async () => {
    const { terminals, id, doing, print, news } = await setup();
    await vi.advanceTimersByTimeAsync(5000);
    terminals.watch(a, id, 'npm run dev', 'Terminal');
    doing.status = busy;
    for (let i = 0; i < 6; i++) {
      print('pty-1', `line ${i}\r\n`);
      await vi.advanceTimersByTimeAsync(6000);
    }
    expect(news.map((n) => n.state)).toEqual(['running']);
    expect(() => terminals.watch(b, id, 'x', 'T')).toThrow('closed');
    await terminals.close(a, id);
    expect(news.map((n) => n.state)).toEqual(['running', 'closed']);
  });

  it('doesn’t take a shell that is still starting for a command that ended', async () => {
    const { terminals, id, doing, print, news } = await setup();
    terminals.watch(a, id, 'make', 'Terminal');
    await vi.advanceTimersByTimeAsync(2500);
    expect(news).toEqual([]);
    doing.status = busy;
    print('pty-1', 'make\r\n');
    await vi.advanceTimersByTimeAsync(3000);
    doing.status = idle;
    print('pty-1', 'built\r\n$ ');
    await vi.advanceTimersByTimeAsync(1100);
    expect(news.map((n) => n.state)).toEqual(['finished']);
  });
});
