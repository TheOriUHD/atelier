/**
 * The message box (ARCHITECTURE §25): multi-line text with a cursor, between two rules like Claude Code's. Enter sends;
 * Shift+Enter, Alt+Enter, Ctrl+J or a `\` before Enter make a new line. `/` opens the commands, `@` finds a file here,
 * `!` runs a shell command. ↑/↓ go through what was sent before (from the first or last line). A long paste becomes a
 * chip ("[Pasted text #1 +120 lines]") that is put back in full when sent; a pasted path to an image attaches it.
 */
import { posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box, Text, useInput, usePaste } from 'ink';
import { useEffect, useRef, useState } from 'react';
import type { Paint } from '../style.ts';
import * as ed from './editor.ts';
import { withCursor } from './inputs.tsx';

export interface SlashItem {
  name: string;
  description: string;
  argumentHint?: string;
}

export type ComposerKey = 'escape' | 'shift-tab' | 'ctrl-c' | 'ctrl-d' | 'ctrl-o' | 'ctrl-t' | 'ctrl-l' | 'ctrl-g' | 'ctrl-v' | 'ctrl-r' | 'down-empty' | 'ctrl-b' | 'ctrl-u';

export interface ComposerProps {
  paint: Paint;
  columns: number;
  /** Off while a question or a list has its place: nothing is drawn, and what is typed stays for afterwards. */
  active: boolean;
  placeholder: string;
  commands: SlashItem[];
  findFiles(query: string): Promise<string[]>;
  history: readonly string[];
  suggestion: string | null;
  attachments: string[];
  onSubmit(text: string, how: 'send' | 'join'): void;
  /** False when it can't run now: the text stays. */
  onShell(command: string): boolean;
  /** `text`: what is typed, long pastes in full. */
  onKey(key: ComposerKey, empty: boolean, text: string): void;
  /** ↑ on an empty box while a sent message waits: takes it back. */
  onTakeBack?: (() => void) | undefined;
  /** False when there is no such picture. */
  onAttachPath(path: string): boolean;
  /**
   * Text the app puts in, a new object each time: before what is typed (a queued message taken back), or in its place
   * (`replace`: the editor's result).
   */
  inject?: { text: string; replace?: boolean } | null;
}

const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i;

/** Fuzzy enough: a prefix first, then the letters in order. */
export function filterSlash(items: readonly SlashItem[], query: string): SlashItem[] {
  const q = query.toLowerCase();
  const prefix = items.filter((i) => i.name.toLowerCase().startsWith(q));
  const loose = items.filter((i) => !prefix.includes(i) && (i.name.toLowerCase().includes(q) || isSubsequence(q, i.name.toLowerCase())));
  return [...prefix, ...loose];
}
const isSubsequence = (q: string, s: string) => {
  let i = 0;
  for (const ch of s) if (ch === q[i]) i++;
  return i === q.length;
};

/** The `@word` at the cursor, if any: where it starts and what is typed so far. */
export function mentionAt(text: string, cursor: number): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, cursor));
  return m ? { start: cursor - m[2]!.length - 1, query: m[2]! } : null;
}

/** The picture a pasted or dropped path means, if there is one: quoted, with escaped spaces, from the home folder. */
export function imagePath(pasted: string, o: { platform: NodeJS.Platform; home: string; isFile(path: string): boolean }): string | null {
  const windows = o.platform === 'win32';
  const typed = pasted.trim();
  if (!typed || typed.includes('\n')) return null;
  const quoted = /^(['"])(.*)\1$/.exec(typed)?.[2];
  const found: string[] = [quoted ?? typed];
  // A shell's escapes ("photo\ \(1\).png"); on Windows a backslash stands between folders.
  if (quoted === undefined && !windows) found.push(typed.replace(/\\(.)/g, '$1'));
  if (typed.startsWith('file://')) {
    try {
      found.push(fileURLToPath(typed, { windows }));
    } catch {
      // Not a file's address here.
    }
  }
  const paths = found.map((p) => (/^~[\\/]/.test(p) ? (windows ? win32 : posix).join(o.home, p.slice(2)) : p));
  return paths.find((p) => IMAGE.test(p) && o.isFile(p)) ?? null;
}

/** Whether a command runs without its argument: every part of the hint is in brackets of its own ("[name]"). */
const optional = (hint: string) => /^(\[[^\]<]*\]\s*)+$/.test(hint);

/** The box as the last key left it. */
interface Typed {
  s: ed.EditorState;
  /** Where in what was sent before ↑ stands; null while the person writes something of their own. */
  historyAt: number | null;
  /** What was typed before the first ↑. */
  draft: string;
  menuIndex: number;
}

export function Composer(props: ComposerProps) {
  const { paint, columns, active } = props;
  const [typed, setTyped] = useState<Typed>(() => ({ s: ed.emptyEditor(), historyAt: null, draft: '', menuIndex: 0 }));
  // Several keys can come in one read (ssh, a busy moment): each builds on what the last one left, not on what is drawn.
  const latest = useRef(typed);
  const put = (change: Partial<Typed>) => {
    latest.current = { ...latest.current, ...change };
    setTyped(latest.current);
  };
  /** Moves in the text; `edit` changes it, and what ↑ brought back is then the person's own. */
  const move = (s: ed.EditorState) => put({ s });
  const edit = (s: ed.EditorState) => put({ s, historyAt: null, menuIndex: 0 });
  const [files, setFiles] = useState<string[]>([]);
  const pastes = useRef(new Map<number, string>());
  const nextPaste = useRef(1);
  const lastQuery = useRef<string | null>(null);

  // Text put in from outside, once per new object.
  const { inject } = props;
  const injected = useRef(inject);
  useEffect(() => {
    if (!inject || inject === injected.current) return;
    injected.current = inject;
    const { s } = latest.current;
    edit(ed.replace(s, inject.replace || !s.text ? inject.text : `${inject.text}\n${s.text}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `edit` works on the ref: any draw's will do
  }, [inject]);

  /** The menu for what is typed: commands after `/`, files after `@`. None while going through what was sent before. */
  const menuFor = ({ s, historyAt }: Typed) => {
    const query = historyAt === null && s.cursor === s.text.length && /^\/[^\s]*$/.test(s.text) ? s.text.slice(1) : null;
    return {
      query,
      slash: query === null ? [] : filterSlash(props.commands, query).slice(0, 8),
      mention: historyAt === null && query === null ? mentionAt(s.text, s.cursor) : null,
    };
  };
  const { s } = typed;
  const { slash, mention } = menuFor(typed);

  useEffect(() => {
    if (!mention) return void (lastQuery.current = null);
    if (lastQuery.current === mention.query) return;
    lastQuery.current = mention.query;
    const q = mention.query;
    const timer = setTimeout(() => {
      props
        .findFiles(q)
        .then((found) => {
          if (lastQuery.current !== q) return;
          setFiles(found.slice(0, 8));
          put({ menuIndex: 0 });
        })
        .catch(() => setFiles([]));
    }, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mention?.query]);

  const menu: { label: string; hint: string }[] = slash.length
    ? slash.map((c) => ({ label: `/${c.name}`, hint: c.argumentHint ? `${c.argumentHint}  ${c.description}` : c.description }))
    : mention
      ? files.map((f) => ({ label: f, hint: '' }))
      : [];

  const expand = (text: string) => text.replace(/\[Pasted text #(\d+) \+\d+ lines?\]/g, (all, n: string) => pastes.current.get(Number(n)) ?? all);

  const submit = (how: 'send' | 'join') => {
    const text = expand(latest.current.s.text).trim();
    if (!text && !props.attachments.length) return;
    if (text.startsWith('!') && text.length > 1) {
      if (!props.onShell(text.slice(1).trim())) return;
    } else props.onSubmit(text, how);
    edit(ed.emptyEditor());
    pastes.current.clear();
  };

  usePaste(
    (text) => {
      const clean = text.replace(/\r\n?/g, '\n');
      if (props.onAttachPath(clean)) return;
      const now = latest.current.s;
      const lines = clean.split('\n').length;
      if (clean.length > 800 || lines > 12) {
        const n = nextPaste.current++;
        pastes.current.set(n, clean);
        edit(ed.insert(now, `[Pasted text #${n} +${lines} ${lines === 1 ? 'line' : 'lines'}]`));
      } else edit(ed.insert(now, clean));
    },
    { isActive: active },
  );

  const enter = (newLine: boolean) => {
    const now = latest.current.s;
    const m = menuFor(latest.current);
    if (m.slash.length) {
      const pick = m.slash[Math.min(latest.current.menuIndex, m.slash.length - 1)]!;
      // A command picked from the menu runs at once, unless it takes arguments: typed in full, only one it can't do without.
      if (pick.argumentHint && !(pick.name === m.query && optional(pick.argumentHint))) return edit(ed.replace(now, `/${pick.name} `));
      edit(ed.emptyEditor());
      return props.onSubmit(`/${pick.name}`, 'send');
    }
    if (m.mention && files.length) return pickFile(now, m.mention.start);
    if (newLine) return edit(ed.insert(now, '\n'));
    if (now.text[now.cursor - 1] === '\\' && now.cursor === now.text.length) return edit(ed.insert(ed.backspace(now), '\n'));
    submit('send');
  };
  const pickFile = (now: ed.EditorState, start: number) => {
    const file = files[Math.min(latest.current.menuIndex, files.length - 1)]!;
    edit(ed.insert({ ...now, text: now.text.slice(0, start) + now.text.slice(now.cursor), cursor: start }, `@${file} `));
  };

  useInput(
    (input, key) => {
      // Focus reports (`ESC [ I` / `ESC [ O`) are the app's business, not text.
      if (input === '[I' || input === '[O') return;
      const { s, historyAt, menuIndex } = latest.current;
      const empty = s.text.length === 0;
      const m = menuFor(latest.current);
      const rows = m.slash.length || (m.mention ? files.length : 0);
      const tell = (name: ComposerKey) => props.onKey(name, empty, expand(s.text));
      if (rows) {
        if (key.upArrow) return put({ menuIndex: (menuIndex - 1 + rows) % rows });
        if (key.downArrow) return put({ menuIndex: (menuIndex + 1) % rows });
        if (key.tab && m.slash.length) return edit(ed.replace(s, `/${m.slash[Math.min(menuIndex, rows - 1)]!.name} `));
        if (key.tab) return pickFile(s, m.mention!.start);
        if (key.escape) return edit(ed.insert(s, ' '));
      }
      if (key.return) return enter(key.shift || key.meta);
      if (key.ctrl && input === 'j') return edit(ed.insert(s, '\n'));
      if (key.ctrl && input === 's') return submit('join');
      if (key.tab && key.shift) return tell('shift-tab');
      if (key.tab) {
        if (empty && props.suggestion) return edit(ed.replace(s, props.suggestion));
        return;
      }
      if (key.escape) return tell('escape');
      if (key.ctrl && input === 'c') {
        if (!empty) return edit(ed.emptyEditor());
        return tell('ctrl-c');
      }
      if (key.ctrl && input === 'd') return empty ? tell('ctrl-d') : edit(ed.del(s));
      if (key.ctrl && 'otlgvrb'.includes(input) && input) return tell(`ctrl-${input}` as ComposerKey);
      if (key.ctrl && input === 'z') return edit(ed.undo(s));
      if (key.ctrl && input === '_') return edit(ed.undo(s));
      if (key.upArrow) {
        if (empty && props.onTakeBack) return props.onTakeBack();
        const moved = ed.up(s);
        if (moved) return move(moved);
        if (!props.history.length) return;
        const at = historyAt === null ? props.history.length - 1 : Math.max(0, historyAt - 1);
        return put({ s: ed.replace(s, props.history[at]!), historyAt: at, ...(historyAt === null ? { draft: s.text } : {}) });
      }
      if (key.downArrow) {
        const moved = ed.down(s);
        if (moved) return move(moved);
        if (historyAt === null) return empty ? tell('down-empty') : undefined;
        const at = historyAt + 1;
        if (at >= props.history.length) return edit(ed.replace(s, latest.current.draft));
        return put({ s: ed.replace(s, props.history[at]!), historyAt: at });
      }
      if (key.backspace || (key.ctrl && input === 'h')) return edit(key.meta ? ed.killWordBack(s) : ed.backspace(s));
      if (key.delete) return edit(ed.del(s));
      if (key.leftArrow) return move(key.ctrl || key.meta ? ed.wordLeft(s) : ed.left(s));
      if (key.rightArrow) {
        if (empty && props.suggestion) return edit(ed.replace(s, props.suggestion));
        return move(key.ctrl || key.meta ? ed.wordRight(s) : ed.right(s));
      }
      if (key.home || (key.ctrl && input === 'a')) return move(ed.home(s));
      if (key.end || (key.ctrl && input === 'e')) return move(ed.end(s));
      if (key.ctrl && input === 'u') return empty ? tell('ctrl-u') : edit(ed.killToStart(s));
      if (key.ctrl && input === 'k') return edit(ed.killToEnd(s));
      if (key.ctrl && input === 'w') return edit(ed.killWordBack(s));
      if (key.ctrl && input === 'y') return edit(ed.yank(s));
      if (key.meta && input === 'b') return move(ed.wordLeft(s));
      if (key.meta && input === 'f') return move(ed.wordRight(s));
      if (key.ctrl || key.meta || !input) return;
      // The last letters and Enter in one read: the letters, then Enter. An Enter between lines is a paste from a
      // console that doesn't mark pastes: it stays in the box, or the first line would be sent alone.
      const text = input.replace(/\r+$/, '');
      const lines = text.replace(/\r\n?/g, '\n');
      if (text) edit(ed.insert(s, lines));
      if (text !== input && !lines.includes('\n')) enter(false);
    },
    { isActive: active },
  );

  if (!active) return null;
  const shell = s.text.startsWith('!');
  const rule = paint.fg(shell ? 'warn' : 'faint', '─'.repeat(Math.max(10, columns)));
  const prompt = shell ? paint.fg('warn', '! ') : paint.fg('accent', '❯ ');
  const placeholder = props.suggestion ? paint.fg('faint', `${props.suggestion}  (tab)`) : paint.fg('faint', props.placeholder);
  const body = s.text ? withCursor(s.text, s.cursor, paint, active) : `${withCursor('', 0, paint, active)}${placeholder}`;
  return (
    <Box flexDirection="column">
      {props.attachments.length > 0 && <Text>{paint.fg('muted', `  ${props.attachments.map((a) => `[${a}]`).join(' ')}${s.text ? '' : '  ctrl+u clears'}`)}</Text>}
      <Text>{rule}</Text>
      <Box flexDirection="row">
        <Box width={2} flexShrink={0}>
          <Text>{prompt}</Text>
        </Box>
        <Box flexDirection="column" flexGrow={1}>
          <Text>{body}</Text>
        </Box>
      </Box>
      <Text>{rule}</Text>
      {menu.length > 0 && (
        <Box flexDirection="column">
          {menu.map((m, i) => {
            const on = i === Math.min(typed.menuIndex, menu.length - 1);
            return <Text key={m.label}>{`${on ? paint.fg('accent', '› ') : '  '}${on ? paint.bold(m.label) : paint.fg('secondary', m.label)}${m.hint ? paint.fg('muted', `  ${m.hint}`) : ''}`}</Text>;
          })}
        </Box>
      )}
    </Box>
  );
}
