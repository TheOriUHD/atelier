import { describe, expect, it, vi } from 'vitest';
import type { PaneAnswer, PaneAsk } from '@atelier/protocol';
import { createPanesTool, sinceCommand, withTerminal, type PanesInput } from './panes.ts';

const ctx = { sessionId: 's', messageId: 'm', callId: 'c', signal: new AbortController().signal, emit: () => {} };
const run = async (input: PanesInput, answer: PaneAnswer) => {
  const asked: PaneAsk[] = [];
  const tool = createPanesTool({
    ask: async (_id, ask) => (asked.push(ask), answer),
    blobs: { put: async () => ({ sha256: 'abc' }) } as never,
  });
  const out = await tool.run(input, ctx as never);
  return { asked: asked[0], out, text: out.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n') };
};

describe('Panes', () => {
  it('lists what is open, each with the link a reply can use', async () => {
    const { text } = await run({ action: 'list' }, { ok: true, panes: [{ pane: 'terminal/k3f9', title: 'Dev [server]', front: true }, { pane: 'browser/b7qa', title: 'Garage', url: 'http://127.0.0.1:8765/', front: true }] });
    expect(text).toContain('- terminal/k3f9: Dev [server] (in front)\n  link: [Dev server](#pane/terminal/k3f9)');
    expect(text).toContain('- browser/b7qa: Garage · http://127.0.0.1:8765/ (in front)');
  });

  it('reads the terminal in front when none is named, and takes a link as a name', async () => {
    const answer: PaneAnswer = { ok: true, panes: [{ pane: 'terminal/k3f9', title: 'Terminal', front: true }], text: 'sudo: a password is required' };
    const first = await run({ action: 'read' }, answer);
    expect(first.asked).toEqual({ op: 'read', pane: 'terminal', lines: 200 });
    expect(first.text).toContain('sudo: a password is required');
    expect((await run({ action: 'read', pane: '#pane/terminal/k3f9', lines: 5000 }, answer)).asked).toEqual({ op: 'read', pane: 'terminal/k3f9', lines: 1000 });
  });

  it('opens a terminal, returns a picture of a page, and passes on why it couldn’t', async () => {
    const opened = await run({ action: 'open_terminal', title: 'Deck' }, { ok: true, panes: [{ pane: 'terminal/aaaa', title: 'Deck', front: true }] });
    expect(opened.asked).toEqual({ op: 'terminal', title: 'Deck' });
    expect(opened.text).toContain('[Deck](#pane/terminal/aaaa)');
    const shot = await run({ action: 'screenshot' }, { ok: true, panes: [{ pane: 'browser/b', title: 'G', front: true }], image: { dataBase64: 'AAAA', width: 800, height: 600 } });
    expect(shot.out.content[1]).toEqual({ type: 'image', mime: 'image/jpeg', blob: 'abc' });
    const failed = await run({ action: 'read' }, { ok: false, error: 'No Atelier window shows this conversation.' });
    expect(failed.out.isError).toBe(true);
  });
});

describe('Bash with `terminal`', () => {
  const setup = (state: 'finished' | 'password') => {
    const own = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'own shell' }] }));
    const ran: string[][] = [];
    const bash = { name: 'Bash', description: 'Runs.', inputSchema: { type: 'object', properties: { command: { type: 'string' } } }, readOnly: false, run: own };
    const tool = withTerminal(bash as never, async (session, command, terminal) => {
      ran.push([session, command, terminal]);
      return { pane: 'terminal/k3f9', title: 'Deck', state, text: 'Password:' };
    });
    const call = async (input: unknown) => (await tool.run(input as never, ctx as never)).content.map((c) => (c.type === 'text' ? c.text : '')).join('');
    return { own, ran, call };
  };

  it('runs in the terminal only when asked to, and says how to hand over a password prompt', async () => {
    const { own, ran, call } = setup('password');
    expect(await call({ command: 'ls' })).toBe('own shell');
    expect(own).toHaveBeenCalledOnce();
    const text = await call({ command: 'sudo true\n', terminal: 'Deck' });
    expect(ran).toEqual([['s', 'sudo true', 'Deck']]);
    expect(text).toContain('[Deck](#pane/terminal/k3f9)');
    expect(text).toContain('only the person can type');
  });

  it('refuses more than one line: the second would answer whatever the first one asks', async () => {
    const { ran, call } = setup('finished');
    expect(await call({ command: 'sudo true\nrm x', terminal: 'Deck' })).toContain('one line');
    expect(await call({ command: 'echo \x03', terminal: 'Deck' })).toContain('one line');
    expect(ran).toEqual([]);
  });
});

it('leaves out what a terminal showed before the command', () => {
  expect(sinceCommand('Welcome\n$ ls\na\n$ sudo ls\nPassword:', 'sudo ls')).toBe('$ sudo ls\nPassword:');
  expect(sinceCommand('cleared', 'sudo ls')).toBe('cleared');
});
