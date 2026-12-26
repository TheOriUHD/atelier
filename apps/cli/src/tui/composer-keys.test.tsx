import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';
import { Paint, palette } from '../style.ts';
import { COMMANDS } from './commands.ts';
import { Composer, imagePath, type ComposerKey, type ComposerProps } from './composer.tsx';

const paint = new Paint(palette('dark', 0));
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const UP = '\x1b[A';
const DOWN = '\x1b[B';

function box(over: Partial<ComposerProps> = {}) {
  const sent: string[] = [];
  const keys: ComposerKey[] = [];
  const props: ComposerProps = {
    paint,
    columns: 80,
    active: true,
    placeholder: 'Ask',
    commands: COMMANDS.filter((c) => !c.hidden),
    findFiles: () => Promise.resolve([]),
    history: [],
    suggestion: null,
    attachments: [],
    onSubmit: (text) => sent.push(text),
    onShell: () => true,
    onKey: (key) => keys.push(key),
    onAttachPath: () => false,
    ...over,
  };
  const ui = render(<Composer {...props} />);
  const line = () => ui.lastFrame()!.split('\n').find((l) => l.startsWith('❯') || l.startsWith('!'))!.replace(/\x1b\[2?7m/g, '').trimEnd(); // eslint-disable-line no-control-regex
  const press = async (...inputs: string[]) => {
    for (const i of inputs) {
      ui.stdin.write(i);
      await wait();
    }
  };
  return { ui, sent, keys, line, press, redraw: (more: Partial<ComposerProps>) => ui.rerender(<Composer {...props} {...more} />) };
}

describe('the message box and what was sent before', () => {
  it('goes past a command to the messages before it, and back down to the draft', async () => {
    const b = box({ history: ['first message', '/help', 'last message'] });
    await wait();
    await b.press('half a thou', UP);
    expect(b.line()).toBe('❯ last message');
    await b.press(UP);
    expect(b.line()).toBe('❯ /help');
    await b.press(UP);
    expect(b.line()).toBe('❯ first message');
    await b.press(DOWN, DOWN, DOWN);
    expect(b.line()).toBe('❯ half a thou');
  });

  it('runs a command brought back with Enter, and opens the menu again once it is edited', async () => {
    const b = box({ history: ['/help'] });
    await wait();
    await b.press(UP, '\r');
    expect(b.sent).toEqual(['/help']);
    await b.press(UP, '\x7f');
    expect(b.ui.lastFrame()).toContain('› /help');
  });

  it('takes back a waiting message only from an empty box, also when ↑ is held', async () => {
    let taken = 0;
    const b = box({ history: ['sent before'], onTakeBack: () => taken++ });
    await wait();
    await b.press('two', '\x1b\r', 'lines', UP);
    expect(taken).toBe(0);
    expect(b.ui.lastFrame()).toContain('lines');
    const empty = box({ history: ['sent before'], onTakeBack: () => taken++ });
    await wait();
    await empty.press(UP);
    expect(taken).toBe(1);
    expect(empty.line()).toContain('Ask');
  });

  it('puts a message taken back before what was typed meanwhile', async () => {
    const b = box();
    await wait();
    await b.press('new words');
    b.redraw({ inject: { text: 'taken back' } });
    await wait();
    expect(b.ui.lastFrame()).toMatch(/taken back\s+new words/);
  });
});

describe('Enter in the command menu', () => {
  it('runs a command typed in full whose argument may be left out, and asks for one that is needed', async () => {
    const b = box();
    await wait();
    await b.press('/model', '\r');
    expect(b.sent).toEqual(['/model']);
    await b.press('/btw', '\r');
    expect(b.sent).toEqual(['/model']);
    expect(b.line()).toBe('❯ /btw');
  });
});

describe('the message box under fast typing', () => {
  it('sends when the last letters and Enter come in one read', async () => {
    const b = box();
    await wait();
    await b.press('hello\r');
    expect(b.sent).toEqual(['hello']);
    await b.press('/help\r');
    expect(b.sent).toEqual(['hello', '/help']);
  });

  it('counts every key of one read', async () => {
    const b = box({ history: ['one', 'two', 'three'] });
    await wait();
    await b.press('abcdef', '\x7f\x7f\x7f', 'x\x1b[Dy');
    expect(b.line()).toBe('❯ abcyx');
    await b.press('\x03', `${UP}${UP}`);
    expect(b.line()).toBe('❯ two');
  });

  it('keeps several lines that come at once without a paste mark (an old Windows console) instead of sending the first', async () => {
    const b = box();
    await wait();
    await b.press('line one\rline two\r');
    expect(b.sent).toEqual([]);
    expect(b.ui.lastFrame()).toMatch(/line one\s+line two/);
  });
});

describe('pictures', () => {
  const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;

  it('Ctrl+U on an empty box takes them away; with text it clears the line', async () => {
    const b = box({ attachments: ['a.png'] });
    await wait();
    expect(b.ui.lastFrame()).toContain('ctrl+u clears');
    await b.press('text');
    expect(b.ui.lastFrame()).not.toContain('ctrl+u clears');
    await b.press('\x15');
    expect(b.keys).toEqual([]);
    await b.press('\x15');
    expect(b.keys).toEqual(['ctrl-u']);
  });

  it('keeps pasted words that only end like a picture', async () => {
    const b = box();
    await wait();
    await b.press(paste('look at https://x.dev/logo.png'));
    expect(b.line()).toBe('❯ look at https://x.dev/logo.png');
  });

  it('finds the file of a pasted or dropped path', () => {
    const on = (...files: string[]) => (p: string) => files.includes(p);
    const mac = { platform: 'darwin' as const, home: '/Users/ada' };
    expect(imagePath('/p/photo\\ \\(1\\).png ', { ...mac, isFile: on('/p/photo (1).png') })).toBe('/p/photo (1).png');
    expect(imagePath("'/p/a b.png'", { ...mac, isFile: on('/p/a b.png') })).toBe('/p/a b.png');
    expect(imagePath('~/Desktop/a.png', { ...mac, isFile: on('/Users/ada/Desktop/a.png') })).toBe('/Users/ada/Desktop/a.png');
    expect(imagePath('file:///p/a%20b.png', { ...mac, isFile: on('/p/a b.png') })).toBe('/p/a b.png');
    expect(imagePath('/p/missing.png', { ...mac, isFile: on() })).toBeNull();
    expect(imagePath('/p/notes.txt', { ...mac, isFile: on('/p/notes.txt') })).toBeNull();
    const win = { platform: 'win32' as const, home: 'C:\\Users\\ada' };
    expect(imagePath('"C:\\My Pictures\\(1).png"', { ...win, isFile: on('C:\\My Pictures\\(1).png') })).toBe('C:\\My Pictures\\(1).png');
    expect(imagePath('C:\\p\\new\\ a.png', { ...win, isFile: on('C:\\p\\new\\ a.png') })).toBe('C:\\p\\new\\ a.png');
    expect(imagePath('~\\a.png', { ...win, isFile: on('C:\\Users\\ada\\a.png') })).toBe('C:\\Users\\ada\\a.png');
  });
});
