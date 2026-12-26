/** The session screen with a made-up backend: what the keys do across the message box, questions, lists and commands. */
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from 'ink';
import { afterEach, describe, expect, it } from 'vitest';
import { initialLiveState, type LiveSessionState } from '@atelier/client';
import type { PendingInteraction } from '@atelier/protocol';
import { CliConfig } from '../config.ts';
import type { Connected } from '../connection/connect.ts';
import { paths } from '../paths.ts';
import { Paint, palette } from '../style.ts';
import { App, type AppProps } from './app.tsx';
import type { AppExit } from './commands.ts';

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
/** Longer than a question waits for the typing to end. */
const quiet = () => wait(650);
const UP = '\x1b[A';
const DOWN = '\x1b[B';
const CTRL_C = '\x03';
const node = process.platform === 'win32' ? process.execPath : JSON.stringify(process.execPath);

const open: (() => void)[] = [];
afterEach(() => open.splice(0).forEach((close) => close()));

function start(over: Partial<AppProps> = {}, state: Partial<LiveSessionState> = {}, rows = 40) {
  const session = { id: 's1', title: 'Work', status: 'running', model: null, permissionMode: 'default', effort: null };
  const store = liveStore({ ...initialLiveState, status: 'ready', session: session as never, ...state });
  const calls: { method: string; input: never }[] = [];
  const answers: Record<string, unknown> = { 'slash.list': [], 'sessions.list': [{ id: 's9', title: 'An older one', workspaceId: 'w1', updatedAt: 1, status: 'idle' }], 'workspaces.list': [], 'chat.unqueue': { parts: [{ type: 'image', mime: 'image/png', blob: 'b1' }, { type: 'text', text: 'the waiting one' }] } };
  const conn = {
    mode: 'local',
    serverUrl: null,
    user: { name: 'Ada' },
    service: null,
    rpc: { call: (method: string, input: never) => (calls.push({ method, input }), Promise.resolve(answers[method] ?? {})), on: () => () => undefined },
    transport: { onStatus: () => () => undefined },
    live: { store: () => store, retain: () => undefined, release: () => undefined },
  } as unknown as Connected;
  let frame = '';
  const stdout = Object.assign(new EventEmitter(), { columns: 100, rows, isTTY: false, write: (f: string) => ((frame = f), true) });
  let data: string | null = null;
  const stdin = Object.assign(new EventEmitter(), { isTTY: true, setEncoding: () => undefined, setRawMode: () => undefined, resume: () => undefined, pause: () => undefined, ref: () => undefined, unref: () => undefined, read: () => [data, (data = null)][0] });
  const exits: AppExit[] = [];
  const dir = join(tmpdir(), `atelier-app-test-${process.pid}`);
  const ui = render(
    <App
      conn={conn}
      // Nothing of these tests is written: the history and settings would go below a file.
      paths={{ ...paths(), config: join(process.execPath, 'config.json'), history: join(process.execPath, 'history.jsonl') }}
      config={CliConfig.parse({ motion: false, notifications: false })}
      paint={new Paint(palette('dark', 0))}
      folder={{ id: 'w1', root: dir } as never}
      branch={null}
      models={[]}
      model={undefined}
      initialSessionId="s1"
      initialPrompt={null}
      onExit={(next) => exits.push(next)}
      {...over}
    />,
    { stdout: stdout as never, stdin: stdin as never, stderr: stdout as never, debug: true, exitOnCtrlC: false, patchConsole: false },
  );
  open.push(() => ui.unmount());
  return {
    calls,
    exits,
    store,
    frame: () => frame.replace(/\x1b\[2?7m/g, ''), // eslint-disable-line no-control-regex
    answered: () => calls.filter((c) => c.method === 'chat.respond').map((c) => (c.input as { answer: unknown }).answer),
    press: async (...inputs: string[]) => {
      for (const i of inputs) {
        data = i;
        stdin.emit('readable');
        await wait();
      }
    },
  };
}
/** A session's live state, as `conn.live.store` hands it out. */
function liveStore(first: LiveSessionState) {
  let state = first;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    setState: (change: Partial<LiveSessionState>) => {
      state = { ...state, ...change };
      listeners.forEach((fn) => fn());
    },
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  };
}
const until = async (check: () => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; !check() && Date.now() < end; ) await wait(25);
  expect(check()).toBe(true);
};

const asks = (input: unknown = { command: 'npm publish' }, toolName = 'Bash'): PendingInteraction => ({ kind: 'permission', id: 'p1', payload: { callId: 'c', toolName, input, reason: 'Ask mode asks.', suggestedRule: 'Bash(npm *)' } }) as never;

describe('a question that comes while the person types', () => {
  it('isn’t answered by the message’s keys, and the message is still there afterwards', async () => {
    const t = start();
    await wait();
    await t.press('fix the 4 tes');
    t.store.setState({ pending: asks() });
    await wait();
    await t.press('4', 't', 's', '\r');
    expect(t.frame()).toContain('Run this command?');
    expect(t.answered()).toEqual([]);
    await quiet();
    await t.press('\r');
    expect(t.answered()).toEqual([{ behavior: 'allow' }]);
    t.store.setState({ pending: null });
    await wait();
    expect(t.frame()).toContain('❯ fix the 4 tes');
  });

  it('keeps the message while the session list is open', async () => {
    const t = start();
    await wait();
    await t.press('half a message', '\x12');
    expect(t.frame()).toContain('Resume a session');
    await t.press('\x1b');
    await wait();
    expect(t.frame()).toContain('❯ half a message');
  });
});

describe('Ctrl+C away from the message box', () => {
  it('says how to leave a question, and leaves with the second press', async () => {
    const t = start({}, { pending: asks() });
    await quiet();
    await t.press(CTRL_C);
    expect(t.frame()).toContain('Press Ctrl+C again to leave');
    expect(t.exits).toEqual([]);
    expect(t.answered()).toEqual([]);
    await t.press(CTRL_C);
    expect(t.exits).toEqual([{ kind: 'quit', keepRunning: true }]);
  });

  it('takes two presses of Ctrl+D as well', async () => {
    const t = start({}, { pending: asks() });
    await quiet();
    await t.press('\x04');
    expect(t.frame()).toContain('Press Ctrl+D again to leave');
    expect(t.exits).toEqual([]);
    await t.press('\x04');
    expect(t.exits).toHaveLength(1);
  });

  it('closes a list', async () => {
    const t = start();
    await wait();
    await t.press('\x12');
    expect(t.frame()).toContain('Resume a session');
    await t.press(CTRL_C);
    expect(t.frame()).not.toContain('Resume a session');
    expect(t.exits).toEqual([]);
  });
});

describe('a question taller than the window, in the fullscreen view', () => {
  it('shows the answers, and Page Down the rest of the plan', async () => {
    const plan = Array.from({ length: 40 }, (_, i) => `- step ${i + 1}`).join('\n');
    const t = start({ fullscreen: true }, { pending: asks({ plan }, 'ExitPlanMode') }, 24);
    await until(() => t.frame().includes('Page Down'));
    for (const seen of ['Here is the plan', 'step 1', 'Yes, and work in Auto', 'No, keep planning', '⏵⏵ Ask']) expect(t.frame()).toContain(seen);
    expect(t.frame()).not.toContain('step 40');
    expect(t.frame().split('\n').length).toBeLessThanOrEqual(24);
    for (let i = 0; i < 8; i++) await t.press('\x1b[6~');
    expect(t.frame()).toContain('step 40');
    expect(t.frame()).toContain('Yes, and work in Auto');
  });

  it('keeps a long edit, its reason and the answers apart', async () => {
    const t = start({ fullscreen: true }, { pending: asks({ file_path: '/a.ts', old_string: 'x', new_string: Array.from({ length: 28 }, (_, i) => `line ${i}`).join('\n') }, 'Edit') }, 24);
    await until(() => t.frame().includes('Page Down'));
    for (const seen of ['line 0', 'Ask mode asks.', '1. Yes', 'No, and tell Atelier']) expect(t.frame()).toContain(seen);
  });
});

describe('waiting messages, pictures and the session list', () => {
  const waiting = [{ id: 'o1', parts: [{ type: 'text', text: 'the waiting one' }] }] as never;

  it('↑ leaves a message being written alone, and takes a waiting one back with its picture', async () => {
    const t = start({}, { outbox: waiting });
    await wait();
    await t.press('one', '\n', 'two', UP);
    expect(t.calls.some((c) => c.method === 'chat.unqueue')).toBe(false);
    await t.press(CTRL_C, UP);
    await until(() => t.frame().includes('❯ the waiting one'));
    expect(t.calls.filter((c) => c.method === 'chat.unqueue')).toHaveLength(1);
    expect(t.frame()).toContain('[image]');
    // Ctrl+U clears the line, then the picture.
    await t.press('\x15', '\x15');
    expect(t.frame()).not.toContain('[image]');
  });

  it('starts with the session list for atelier -r', async () => {
    const t = start({ initialSessionId: null, pick: true });
    await until(() => t.frame().includes('An older one'));
    expect(t.frame()).toContain('Resume a session');
  });

  it('keeps the cursor of /config on its row when a setting changes or a reply runs', async () => {
    const t = start();
    await wait();
    await t.press('/config', '\r', DOWN, DOWN);
    expect(t.frame()).toContain('› Updates: automatic');
    t.store.setState({ todos: [] });
    await wait(1200);
    expect(t.frame()).toContain('› Updates: automatic');
  });
});

describe('the editor', () => {
  it('starts with what was typed, and an editor that gives up changes nothing', async () => {
    // Adds a word to the file it is given, as a person would; `false` stands for :cq.
    const add = `${node} -e "require('fs').appendFileSync(process.argv[1],'and more')"`;
    const t = start({ config: CliConfig.parse({ motion: false, notifications: false, editor: add }) });
    await wait();
    await t.press('typed ', '\x07');
    await until(() => t.frame().includes('❯ typed and more'));
    const failing = start({ config: CliConfig.parse({ motion: false, notifications: false, editor: `${node} -e "process.exit(1)"` }) });
    await wait();
    await failing.press('typed', '\x07');
    await wait(800);
    expect(failing.frame()).toContain('❯ typed');
  });
});

describe('a command run with !', () => {
  it('shows its output as it comes, lets the person type on, and stops with Esc', async () => {
    const t = start();
    await wait();
    await t.press(`!${node} -e "console.log('up '+(40+2));setInterval(()=>{},1000)"`, '\r');
    await until(() => t.frame().includes('up 42'));
    expect(t.frame()).toContain('esc stops it');
    await t.press('next message');
    expect(t.frame()).toContain('❯ next message');
    await t.press('\x1b');
    await until(() => t.frame().includes('Stopped'));
    expect(t.frame()).not.toContain('esc stops it');
    // Esc was for the command, not the reply that runs too.
    expect(t.calls.some((c) => c.method === 'chat.stop')).toBe(false);
  });

  it('stops with Ctrl+C on an empty box, and that press doesn’t count for leaving', async () => {
    const t = start();
    await wait();
    await t.press(`!${node} -e "setInterval(()=>{},1000)"`, '\r');
    await until(() => t.frame().includes('esc stops it'));
    await t.press(CTRL_C);
    await until(() => t.frame().includes('Stopped'));
    await t.press(CTRL_C);
    expect(t.exits).toEqual([]);
  });
});
