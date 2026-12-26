/**
 * The terminal app's session screen (ARCHITECTURE §25), laid out like Claude Code's: the header with Pip, the transcript
 * (printed into the scrollback as it finishes), what is still going on (streaming text, running steps, the status
 * line), then the prompt the run waits on or the message box, and the footer. Everything goes through the backend's
 * RPC contract and the live sessions the app uses.
 */
import { readFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { statSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import { Box, Static, Text, useAnimation, useApp, useInput, useWindowSize } from 'ink';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { initialLiveState, liveContext, liveStatus, type LiveSessionState } from '@atelier/client';
import { effortChoices, shownEffort, UPDATING_ERROR_CODE, type Effort, type ModelInfo, type Part, type PermissionMode, type WorkspaceSummary } from '@atelier/protocol';
import { drawPip, PIP_HELLO } from '../art/mascot.ts';
import { PipBox } from './pip.tsx';
import { TIPS } from '../art/words.ts';
import { dotWords } from '../session-dot.ts';
import { updateConfig, type CliConfig } from '../config.ts';
import type { Connected } from '../connection/connect.ts';
import { describe, errorCode } from '../connection/connect.ts';
import type { CliPaths } from '../paths.ts';
import { VERSION } from '../runtime.ts';
import type { Paint } from '../style.ts';
import { clipboardImage, MOUSE_OFF, MOUSE_ON, notify, setTitle } from '../term.ts';
import { COMMANDS, findCommand, type AppExit, type CommandContext, type Overlay } from './commands.ts';
import { Composer, imagePath, type ComposerKey, type SlashItem } from './composer.tsx';
import { Footer } from './footer.tsx';
import { LiveHeader, StillHeader, type HeaderInfo } from './header.tsx';
import { appendHistory, readHistory } from './history.ts';
import { ListPicker, when, type PickItem } from './pickers.tsx';
import { PendingPrompt } from './prompts.tsx';
import type { Mouse } from './mouse.ts';
import { buildRows, finalCount, type LocalRow, type Row } from './rows.ts';
import { Clickable, Scroller } from './scroller.tsx';
import { clearScreen } from './screen.ts';
import { EFFORT_WORDS, MODE_CYCLE, MODE_WORDS } from './session.ts';
import { shownLines, startShell, type ShellRun } from './shell.ts';
import { StatusLine } from './status.tsx';
import { RowView, shortPath, TextRow, ThinkingRow, ToolRow, todoLines, type TranscriptView, type ViewContext } from './views.tsx';

export interface AppProps {
  conn: Connected;
  paths: CliPaths;
  config: CliConfig;
  paint: Paint;
  folder: WorkspaceSummary;
  branch: string | null;
  models: ModelInfo[];
  model: ModelInfo | undefined;
  initialSessionId: string | null;
  initialPrompt: string | null;
  /** Start with the list of sessions to pick from (`-r`). */
  pick?: boolean;
  /** Start in this mode (`--mode`). */
  mode?: PermissionMode | undefined;
  /** A newer version is out (said under the tip). */
  notice?: Promise<string | null>;
  /** The fullscreen view: the conversation scrolls in the window, the message box stays at the bottom. */
  fullscreen?: boolean;
  /** The mouse (the wheel scrolls, a click opens a step or a thought), in the fullscreen view. */
  mouse?: Mouse | null;
  onExit(next: AppExit): void;
}

type StaticItem = { key: string; kind: 'header' } | { key: string; kind: 'row'; row: Row };

/** A session's live state from the shared live sessions, held while shown. */
function useLive(conn: Connected, sessionId: string | null): LiveSessionState {
  const store = useMemo(() => (sessionId ? conn.live.store(sessionId) : null), [conn, sessionId]);
  useEffect(() => {
    if (!sessionId) return;
    conn.live.retain(sessionId);
    return () => conn.live.release(sessionId);
  }, [conn, sessionId]);
  const subscribe = useCallback((fn: () => void) => (store ? store.subscribe(fn) : () => undefined), [store]);
  return useSyncExternalStore(subscribe, () => (store ? store.getState() : initialLiveState));
}

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const textOf = (parts: Part[]) => parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');

export function App(props: AppProps) {
  const { conn, paint, folder, paths } = props;
  const { exit, suspendTerminal } = useApp();
  const { columns, rows: screenRows } = useWindowSize();
  const fullscreen = !!props.fullscreen;
  const [config, setConfig] = useState(props.config);
  /** Sent messages so far: the fullscreen view goes back to the bottom with each. */
  const [sent, setSent] = useState(0);
  const [sessionId, setSessionId] = useState<string | null>(props.initialSessionId);
  const state = useLive(conn, sessionId);
  const [local, setLocal] = useState<LocalRow[]>([]);
  const [epoch, setEpoch] = useState(0);
  const [started, setStarted] = useState(!!props.initialSessionId);
  const [overlay, setOverlay] = useState<Overlay | null>(props.pick ? { kind: 'resume' } : null);
  const [view, setView] = useState<TranscriptView>(config.transcriptView);
  /** Rows a click opened in the fullscreen view (a thought, a whole diff, all of a command's output). */
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => setOpened((o) => (o.has(key) ? new Set([...o].filter((k) => k !== key)) : new Set([...o, key]))), []);
  const [showTodos, setShowTodos] = useState(true);
  const [attachments, setAttachments] = useState<{ name: string; part: Part }[]>([]);
  const [inject, setInject] = useState<{ text: string; replace?: boolean } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [slash, setSlash] = useState<SlashItem[]>([]);
  const [models, setModels] = useState(props.models);
  const [chosen, setChosen] = useState<{ model?: ModelInfo | undefined; effort?: Effort | null; mode?: PermissionMode | undefined }>({ model: props.model, effort: (config.effort as Effort | undefined) ?? null, mode: props.mode ?? config.permissionMode });
  const [now, setNow] = useState(() => Date.now());
  const [link, setLink] = useState<'online' | 'connecting' | 'signed_out' | 'off' | undefined>(undefined);
  const [connected, setConnected] = useState(true);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [pip, setPip] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // Under the tip before the first message; in the conversation after (a download can end mid-session).
  const startedRef = useRef(started);
  useEffect(() => {
    startedRef.current = started;
  }, [started]);
  useEffect(() => {
    void props.notice?.then((n) => {
      if (!n) return;
      if (startedRef.current) setLocal((l) => [...l, { key: `local:notice:${Date.now()}`, lines: [paint.fg('accentSoft', n)], at: Date.now() }]);
      else setNotice(n);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the start's own check
  }, [props.notice]);
  const ctrlC = useRef(0);
  const escAt = useRef(0);
  const printed = useRef<string[]>([]);
  const ranSince = useRef<number | null>(null);
  const creating = useRef<Promise<string> | null>(null);
  const shellOutput = useRef<string[]>([]);
  /** The `!` command that runs now, and what of its output is shown. */
  const [shell, setShell] = useState<{ command: string; lines: string[] } | null>(null);
  const shellRun = useRef<ShellRun | null>(null);
  // Leaving ends it: nothing would show or stop it any more.
  useEffect(() => () => shellRun.current?.stop(true), []);
  /** A question whose text scrolls has the wheel; the conversation behind it stays where it is. */
  const [tallQuestion, setTallQuestion] = useState(false);
  const takingBack = useRef(false);

  const session = state.session;
  const modelRef = session?.model ?? chosen.model?.ref;
  const model = models.find((m) => m.ref === modelRef) ?? chosen.model;
  const mode: PermissionMode = session?.permissionMode ?? chosen.mode ?? 'auto';
  const effort = shownEffort(session?.effort ?? chosen.effort ?? null, model, 'code');
  const running = session?.status === 'running' || session?.status === 'waiting';
  const ctx: ViewContext = { paint, columns, root: folder.root, view, reveal: fullscreen && props.mouse ? 'click' : 'keys' };

  /** A call that failed, said in the conversation (a call in flight when the service restarts, a session gone elsewhere). */
  const fail = (e: unknown) => setLocal((l) => [...l, { key: `local:fail:${Date.now()}:${l.length}`, lines: [paint.fg('bad', describe(e))], at: Date.now() }]);
  const print = useCallback((lines: string | string[]) => {
    const list = Array.isArray(lines) ? lines : [lines];
    setLocal((l) => [...l, { key: `local:${Date.now()}:${l.length}`, lines: list, at: Date.now() }]);
    setStarted(true);
  }, []);

  // Slash commands from the backend, history, and things that change under us.
  useEffect(() => {
    const load = () =>
      void conn.rpc
        .call('slash.list', { workspaceId: folder.id })
        .then((list) => setSlash(list.map((c) => ({ name: c.name, description: c.description, ...(c.argumentHint ? { argumentHint: c.argumentHint } : {}) }))))
        .catch(() => undefined);
    load();
    void readHistory(paths.history, folder.root).then(setHistory);
    const offs = [
      conn.rpc.on('extensions.changed', load),
      conn.rpc.on('models.changed', () => void conn.rpc.call('models.list', {}).then(setModels).catch(() => undefined)),
      conn.transport.onStatus((up) => setConnected(up)),
    ];
    return () => offs.forEach((off) => off());
  }, [conn, folder, paths]);

  // Server mode: how the device link stands (the background service says).
  useEffect(() => {
    const service = conn.service;
    if (!service || conn.mode !== 'server') return;
    const off = service.onFrame((f) => f.t === 'status' && setLink(f.status.link));
    const ask = () => service.send({ t: 'status' });
    ask();
    const timer = setInterval(ask, 5000);
    return () => (off(), clearInterval(timer));
  }, [conn]);

  // A clock while a reply runs (elapsed time); notifications when one ends after a while.
  useEffect(() => {
    if (running) {
      ranSince.current ??= Date.now();
      const timer = setInterval(() => setNow(Date.now()), 1000);
      return () => clearInterval(timer);
    }
    if (ranSince.current && Date.now() - ranSince.current > 8000 && config.notifications) notify('Atelier', state.pending ? 'Needs you' : `Done: ${session?.title || 'your session'}`);
    ranSince.current = null;
  }, [running, config.notifications, session?.title, state.pending]);

  useEffect(() => {
    if (state.pending && config.notifications) notify('Atelier', 'Waiting for your answer');
  }, [state.pending, config.notifications]);

  useEffect(() => {
    setTitle(`${running ? '◎ ' : ''}${session?.title || 'Atelier'} · ${basename(folder.root)}`);
  }, [running, session?.title, folder.root]);

  // Tells the backend the person saw this session, so the "finished" dot leaves the other apps too: on opening it, and
  // with the first key after a reply ended (a terminal left alone isn't being read).
  const openedId = useRef<string | null>(null);
  const endedUnseen = useRef(false);
  const turnState = session?.id === sessionId ? session?.status : undefined;
  const markSeen = (id: string) => void conn.rpc.call('sessions.markSeen', { id }).catch(() => undefined);
  useEffect(() => {
    if (!sessionId || !turnState) return;
    const opening = openedId.current !== sessionId;
    openedId.current = sessionId;
    endedUnseen.current = !opening && turnState !== 'running';
    if (opening && turnState !== 'running') markSeen(sessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- markSeen only needs the connection, which never changes
  }, [sessionId, turnState]);
  useInput(() => {
    if (!endedUnseen.current || !sessionId) return;
    endedUnseen.current = false;
    markSeen(sessionId);
  });

  // A status line command, when set: run with the session described on stdin, every few seconds.
  useEffect(() => {
    const command = config.statusLine?.command;
    if (!command) return;
    const runIt = () => {
      const input = JSON.stringify({ session_id: sessionId, cwd: folder.root, model: { id: model?.ref, display_name: model?.displayName }, workspace: { current_dir: folder.root, project_dir: folder.root }, version: VERSION, permission_mode: mode });
      const r = spawnSync(process.platform === 'win32' ? 'cmd' : 'sh', process.platform === 'win32' ? ['/c', command] : ['-c', command], { input, encoding: 'utf8', timeout: 2000 });
      setStatusLine(r.status === 0 ? (r.stdout.split('\n')[0] ?? '').slice(0, 300) : null);
    };
    const first = setTimeout(runIt, 0);
    const timer = setInterval(runIt, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      setStatusLine(null);
    };
  }, [config.statusLine?.command, sessionId, model?.ref, mode, folder.root, model?.displayName]);

  const rows = useMemo(() => buildRows(state, local), [state, local]);
  const done = finalCount(rows);
  const staticItems: StaticItem[] = useMemo(() => (started ? [{ key: 'header', kind: 'header' as const }, ...rows.slice(0, done).map((row) => ({ key: row.key, kind: 'row' as const, row }))] : []), [started, rows, done]);

  // What's printed can't change: when the rows before the printed edge differ (a rewind, a branch, compaction), print anew.
  useEffect(() => {
    const keys = staticItems.map((i) => i.key);
    const before = printed.current;
    const same = before.every((k, i) => keys[i] === k);
    if (!same && !fullscreen) {
      clearScreen();
      setEpoch((e) => e + 1);
    }
    printed.current = keys;
  }, [staticItems, fullscreen]);

  const reprint = () => {
    if (fullscreen) return;
    clearScreen();
    printed.current = [];
    setEpoch((e) => e + 1);
  };

  const ensureSession = useCallback(async (): Promise<string> => {
    if (sessionId) return sessionId;
    creating.current ??= conn.rpc
      .call('sessions.create', {
        mode: 'code',
        workspaceId: folder.id,
        ...(chosen.model ? { model: chosen.model.ref } : {}),
        ...(chosen.effort ? { effort: chosen.effort } : {}),
        ...(chosen.mode ? { permissionMode: chosen.mode } : {}),
      })
      .then((s) => {
        setSessionId(s.id);
        setStarted(true);
        return s.id;
      })
      .finally(() => (creating.current = null));
    return creating.current;
  }, [sessionId, conn, folder.id, chosen]);

  const sendText = useCallback(
    async (text: string, how: 'send' | 'join' = 'send') => {
      setStarted(true);
      setSent((n) => n + 1);
      const id = await ensureSession();
      const extra = shellOutput.current.splice(0).map((t) => ({ type: 'context' as const, text: t }));
      const parts: Part[] = [...attachments.map((a) => a.part), ...extra, ...(text ? [{ type: 'text' as const, text }] : [])];
      setAttachments([]);
      if (running || how === 'join') await conn.rpc.call('chat.queue', { sessionId: id, parts, ...(how === 'join' ? { joinTurn: true } : {}) });
      else await conn.rpc.call('chat.send', { sessionId: id, parts });
    },
    [ensureSession, attachments, running, conn],
  );

  const quit = useCallback(
    (next: AppExit) => {
      props.onExit(next);
      exit();
    },
    [props, exit],
  );

  const commandCtx: CommandContext = {
    conn,
    paths,
    paint,
    columns,
    folder,
    config,
    fullscreen,
    models,
    sessionId,
    live: () => (sessionId ? state : null),
    model: () => model,
    ensureSession,
    print,
    send: (t) => sendText(t),
    newSession: () => {
      setSessionId(null);
      setLocal([]);
      setAttachments([]);
      setStarted(false);
      reprint();
    },
    switchTo: (id) => {
      setSessionId(id);
      setLocal([]);
      setStarted(true);
      reprint();
    },
    open: setOverlay,
    setMode: async (m) => {
      setChosen((c) => ({ ...c, mode: m }));
      if (sessionId) await conn.rpc.call('sessions.update', { id: sessionId, permissionMode: m });
    },
    setModel: async (m) => {
      setChosen((c) => ({ ...c, model: m }));
      if (sessionId) await conn.rpc.call('sessions.update', { id: sessionId, model: m.ref });
      print(paint.fg('muted', `Model: ${m.displayName}`));
    },
    setEffort: async (e) => {
      setChosen((c) => ({ ...c, effort: e }));
      if (sessionId) await conn.rpc.call('sessions.update', { id: sessionId, effort: e });
      print(paint.fg('muted', `Effort: ${EFFORT_WORDS[e]}`));
    },
    setView: (v) => {
      setView(v);
      reprint();
    },
    saveConfig: async (change) => setConfig(await updateConfig(paths.config, change)),
    exit: quit,
  };

  const run = async (text: string, how: 'send' | 'join') => {
    void appendHistory(paths.history, folder.root, text).then(() => setHistory((h) => [...h, text]), () => undefined);
    const m = /^\/(\S+)\s*([\s\S]*)$/.exec(text);
    const command = m ? findCommand(m[1]!) : undefined;
    try {
      if (command) {
        if (command.name === 'pip') return setPip(Date.now());
        await command.run(commandCtx, m![2] ?? '');
      } else await sendText(text, how);
    } catch (e) {
      // The server installing an update refused the message: no error, the message is in the history to send again.
      if (errorCode(e) === UPDATING_ERROR_CODE) print(paint.fg('warn', `${describe(e)} Press ↑ to bring your message back.`));
      else print(paint.fg('bad', describe(e)));
    }
  };

  const runShell = (command: string): boolean => {
    if (shellRun.current) {
      setHint('One command at a time: esc stops the one that runs.');
      setTimeout(() => setHint(null), 3000);
      return false;
    }
    void appendHistory(paths.history, folder.root, `!${command}`).then(() => setHistory((h) => [...h, `!${command}`]), () => undefined);
    let output = '';
    let drawing: ReturnType<typeof setTimeout> | undefined;
    setShell({ command, lines: [] });
    const run = startShell(command, process.cwd(), (text) => {
      output = text;
      // A few times a second is enough to read along; some programs write thousands of lines in one.
      drawing ??= setTimeout(() => {
        drawing = undefined;
        setShell({ command, lines: shownLines(output, 10) });
      }, 100);
    });
    shellRun.current = run;
    void run.done.then(({ output, status, stopped }) => {
      clearTimeout(drawing);
      shellRun.current = null;
      setShell(null);
      print([`${paint.fg('warn', '!')} ${paint.bold(command)}`, ...shownLines(output, 30).map((l) => paint.fg('muted', `  ${l}`)), ...(stopped ? [paint.fg('muted', '  Stopped')] : status ? [paint.fg('bad', `  Exit code ${status}`)] : status === null ? [paint.fg('bad', '  Ended before it was done')] : [])]);
      shellOutput.current.push(`<shell-command>${command}</shell-command>\n<shell-output exit="${stopped ? 'stopped by the person' : (status ?? 'none')}">\n${output.slice(-20_000)}\n</shell-output>\nThe person ran this command in the terminal; its output is above.`);
    });
    return true;
  };

  /** Attaches the picture at `path` (one that is there). */
  const attachFile = (path: string) => {
    void (async () => {
      try {
        const bytes = await readFile(path);
        const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
        const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/png';
        const ref = await conn.rpc.call('files.upload', { name: basename(path), mime, dataBase64: bytes.toString('base64') });
        setAttachments((a) => [...a, { name: basename(path), part: { type: 'image', mime, blob: ref.blob } as Part }]);
      } catch (e) {
        print(paint.fg('bad', `Couldn’t attach ${path}: ${describe(e)}`));
      }
    })();
  };
  const attachPasted = (text: string): boolean => {
    const path = imagePath(text, { platform: process.platform, home: homedir(), isFile });
    if (path) attachFile(path);
    return path !== null;
  };

  /** ↑ on an empty box: the newest waiting message comes back, with its pictures and command output. */
  const takeBack = () => {
    const last = state.outbox.at(-1);
    // Held, the key repeats before the first answer is there.
    if (!last || !sessionId || takingBack.current) return;
    takingBack.current = true;
    void conn.rpc
      .call('chat.unqueue', { sessionId, id: last.id })
      .then(({ parts }) => {
        const files = parts.filter((p) => p.type === 'image' || p.type === 'document');
        setAttachments((a) => [...a, ...files.map((part) => ({ name: part.type === 'document' ? part.name : 'image', part }))]);
        shellOutput.current.unshift(...parts.flatMap((p) => (p.type === 'context' ? [p.text] : [])));
        const text = textOf(parts);
        if (text) setInject({ text });
      }, fail)
      .finally(() => (takingBack.current = false));
  };

  /** Ctrl+G: what is typed goes on in the editor, and what is saved there takes its place. */
  const editInEditor = async (typed: string) => {
    const file = join(tmpdir(), `atelier-message-${process.pid}.md`);
    writeFileSync(file, typed);
    let saved = false;
    const editor = config.editor || process.env.VISUAL || process.env.EDITOR || (process.platform === 'win32' ? 'notepad' : 'vi');
    // The wheel reports go off while the editor has the terminal.
    await suspendTerminal(async () => {
      if (props.mouse) process.stdout.write(MOUSE_OFF);
      saved = spawnSync(editor, [file], { stdio: 'inherit', shell: true }).status === 0;
      if (props.mouse) process.stdout.write(MOUSE_ON);
    });
    const text = readFileSync(file, 'utf8').replace(/\n+$/, '');
    unlinkSync(file);
    // An editor that gave up (`:cq`) or isn't there leaves the message as it was.
    if (saved) setInject({ text, replace: true });
  };

  /** Ctrl+C (or Ctrl+D away from the message box): says it first, leaves with the second press. */
  const leave = (key: string) => {
    const t = Date.now();
    if (t - ctrlC.current < 1500) return quit({ kind: 'quit', keepRunning: running });
    ctrlC.current = t;
    setHint(running ? `Press ${key} again to leave; the reply goes on in the background (atelier -c picks it up).` : `Press ${key} again to leave.`);
    setTimeout(() => setHint(null), 1500);
  };

  const onKey = (key: ComposerKey, empty: boolean, text: string) => {
    switch (key) {
      case 'escape': {
        // The command the person started comes first; the reply stops with the next press.
        if (shellRun.current) return shellRun.current.stop();
        if (running && sessionId) {
          void conn.rpc.call('chat.stop', { sessionId }).catch(() => undefined);
          return;
        }
        const t = Date.now();
        if (empty && t - escAt.current < 600 && sessionId) setOverlay({ kind: 'rewind' });
        escAt.current = t;
        return;
      }
      case 'shift-tab': {
        const next = MODE_CYCLE[(MODE_CYCLE.indexOf(mode) + 1) % MODE_CYCLE.length]!;
        void commandCtx.setMode(next).catch(fail);
        return;
      }
      case 'ctrl-c':
        if (shellRun.current) return shellRun.current.stop();
        return leave('Ctrl+C');
      case 'ctrl-d':
        return quit({ kind: 'quit', keepRunning: running });
      case 'ctrl-o': {
        const next: TranscriptView = view === 'normal' ? 'thinking' : view === 'thinking' ? 'verbose' : 'normal';
        commandCtx.setView(next);
        setHint(`Transcript: ${next === 'normal' ? 'steps in short' : next === 'thinking' ? 'with thinking' : 'every step in full'}`);
        setTimeout(() => setHint(null), 2000);
        return;
      }
      case 'ctrl-u':
        return setAttachments([]);
      case 'ctrl-t':
        return setShowTodos((s) => !s);
      case 'ctrl-l':
        return reprint();
      case 'ctrl-g':
        return void editInEditor(text);
      case 'ctrl-v': {
        const file = join(tmpdir(), `atelier-paste-${Date.now()}.png`);
        void clipboardImage(file).then((ok) => (ok ? attachFile(file) : setHint('No image on the clipboard.')));
        return;
      }
      case 'ctrl-r':
        return setOverlay({ kind: 'resume' });
      case 'down-empty':
        if (state.tasks.length) void COMMANDS.find((c) => c.name === 'tasks')!.run(commandCtx, '');
        return;
      default:
        return;
    }
  };

  const outbox = state.outbox;
  // Without the message box (a question, a list) nothing else hears these two. A list closes; a question stays asked.
  useInput(
    (input, key) => {
      if (!key.ctrl || (input !== 'c' && input !== 'd')) return;
      if (input === 'c' && shellRun.current) return shellRun.current.stop();
      if (!state.pending) return setOverlay(null);
      leave(input === 'c' ? 'Ctrl+C' : 'Ctrl+D');
    },
    { isActive: !!state.pending || !!overlay },
  );

  // The first prompt (`atelier "fix the tests"`) goes out once.
  const sentFirst = useRef(false);
  useEffect(() => {
    if (props.initialPrompt && !sentFirst.current) {
      sentFirst.current = true;
      void run(props.initialPrompt, 'send');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const headerInfo: HeaderInfo = {
    version: VERSION,
    model: `${model?.displayName ?? 'No model yet: /model'}${effort ? ` · ${EFFORT_WORDS[effort]}` : ''}`,
    where: conn.mode === 'server' ? `${conn.user.name} @ ${new URL(conn.serverUrl!).host}` : `${conn.user.name} · on this computer`,
    folder: shortPath(folder.root),
    branch: props.branch,
  };
  const status = liveStatus(state);
  const context = liveContext(state);
  const live = rows.slice(done);
  const respond = (answer: unknown) => {
    if (!sessionId || !state.pending) return;
    void conn.rpc.call('chat.respond', { sessionId, interactionId: state.pending.id, answer: answer as never }).catch((e: unknown) => print(paint.fg('bad', describe(e))));
  };

  const pickers = () => {
    if (!overlay) return null;
    const close = () => setOverlay(null);
    if (overlay.kind === 'model') {
      const items: PickItem<ModelInfo>[] = models
        // A provider that can't be reached is left out until it answers again; a person's own computer that is away stays, marked.
        .filter((m) => !m.hidden && (m.available !== false || !!m.personal || m.ref === model?.ref))
        .map((m) => ({ value: m, label: m.displayName, ...(m.available === false ? { hint: m.personal ? 'its computer is away' : 'its provider can’t be reached' } : {}), group: m.personal ? 'Your models' : m.providerId, current: m.ref === model?.ref }));
      return <ListPicker paint={paint} title="Model" items={items} onCancel={close} onPick={(m) => (close(), void commandCtx.setModel(m).catch(fail))} />;
    }
    if (overlay.kind === 'effort') {
      const items = effortChoices(model, 'code').map((e) => ({ value: e, label: EFFORT_WORDS[e], current: e === effort }));
      return <ListPicker paint={paint} title="Effort" items={items} onCancel={close} onPick={(e) => (close(), void commandCtx.setEffort(e).catch(fail))} empty="This model has no effort setting." />;
    }
    if (overlay.kind === 'mode') {
      const items = (Object.keys(MODE_WORDS) as PermissionMode[]).map((m) => ({ value: m, label: MODE_WORDS[m], current: m === mode, hint: { auto: 'a reviewing model checks what would ask', default: 'asks before edits and commands', acceptEdits: 'edits freely, commands ask', plan: 'reads and plans, changes nothing', planAuto: 'plans; a reviewing model answers what would ask', bypassPermissions: 'asks nothing at all' }[m] }));
      return <ListPicker paint={paint} title="Mode" items={items} onCancel={close} onPick={(m) => (close(), void commandCtx.setMode(m).catch(fail))} />;
    }
    if (overlay.kind === 'resume') return <ResumePicker conn={conn} folder={folder} paint={paint} current={sessionId} onCancel={close} onPick={(id) => (close(), commandCtx.switchTo(id))} />;
    if (overlay.kind === 'rewind') {
      const points = state.messages.filter((m) => m.role === 'user' && m.kind === 'normal' && textOf(m.parts).trim());
      const items = points
        .map((m) => ({ value: m.id, label: textOf(m.parts).split('\n')[0]!.slice(0, 80), hint: when(m.createdAt) }))
        .reverse();
      return (
        <ListPicker
          paint={paint}
          title="Go back to before…"
          items={items}
          onCancel={close}
          empty="Nothing to go back to yet."
          onPick={(id) => {
            close();
            void conn.rpc
              .call('checkpoints.rewind', { sessionId: sessionId!, messageId: id, files: true, conversation: true })
              .then((r) => {
                conn.live.resetFromSnapshot(sessionId!, r.snapshot);
                const message = points.find((m) => m.id === id);
                if (message) setInject({ text: textOf(message.parts) });
                print(paint.fg('muted', r.restored.length ? `Went back; restored ${r.restored.length} ${r.restored.length === 1 ? 'file' : 'files'}.` : 'Went back.'));
              })
              .catch((e: unknown) => print(paint.fg('bad', describe(e))));
          }}
        />
      );
    }
    if (overlay.kind === 'config' || overlay.kind === 'theme') {
      // Picked by name: the rows are made anew each time this draws, and the cursor finds its row again by the value.
      const rows: (Omit<PickItem<string>, 'value'> & { id: string; run(): Promise<void> })[] =
        overlay.kind === 'theme'
          ? (['auto', 'dark', 'light', 'plain'] as const).map((t) => ({ id: t, run: () => commandCtx.saveConfig((c) => ({ ...c, theme: t })), label: t[0]!.toUpperCase() + t.slice(1), current: config.theme === t, hint: 'from the next start' }))
          : [
              { id: 'notifications', run: () => commandCtx.saveConfig((c) => ({ ...c, notifications: !c.notifications })), label: `Notifications: ${config.notifications ? 'on' : 'off'}`, hint: 'when a reply ends or needs you' },
              { id: 'motion', run: () => commandCtx.saveConfig((c) => ({ ...c, motion: !c.motion })), label: `Animation: ${config.motion ? 'on' : 'off'}`, hint: 'Pip and the banner' },
              { id: 'updates', run: () => commandCtx.saveConfig((c) => ({ ...c, autoUpdate: !c.autoUpdate })), label: `Updates: ${config.autoUpdate ? 'automatic' : 'only tell me'}`, hint: config.autoUpdate ? 'newer versions download in the background and start next time' : '/update gets a newer version' },
              { id: 'theme', run: async () => setOverlay({ kind: 'theme' }), label: `Theme: ${config.theme}` },
              { id: 'view', run: () => commandCtx.saveConfig((c) => ({ ...c, transcriptView: view })), label: `Remember the transcript view (${view})`, hint: 'Ctrl+O changes it' },
              { id: 'mode', run: () => commandCtx.saveConfig((c) => ({ ...c, permissionMode: mode })), label: `Start new sessions in ${MODE_WORDS[mode]}` },
              ...(model ? [{ id: 'model', run: () => commandCtx.saveConfig((c) => ({ ...c, model: model.ref })), label: `Start new sessions with ${model.displayName}` }] : []),
              ...(conn.mode === 'server' ? [{ id: 'available', run: () => commandCtx.saveConfig((c) => ({ ...c, keepAvailable: !c.keepAvailable })), label: `Keep this computer available: ${config.keepAvailable ? 'on' : 'off'}`, hint: 'the server can use this folder when no terminal is open' }] : []),
            ];
      const items = rows.map(({ id, run: _run, ...item }) => ({ ...item, value: id }));
      return <ListPicker paint={paint} title={overlay.kind === 'theme' ? 'Theme' : 'Settings'} items={items} onCancel={close} onPick={(id) => void rows.find((r) => r.id === id)!.run().then(() => overlay.kind === 'theme' && close(), fail)} />;
    }
    return null;
  };

  const queued = outbox.length;
  const contextPercent = context ? Math.round((context.used / context.limit) * 100) : null;

  // The header and the tip; in the classic view only before the first message (then it is printed with the rest).
  const top = (
    <Box flexDirection="column">
      {started ? <StillHeader info={headerInfo} paint={paint} /> : <LiveHeader info={headerInfo} paint={paint} motion={config.motion} />}
      {!started && (
        <Box marginBottom={1}>
          <Text>{paint.fg('muted', `Tip: ${TIPS[config.tipIndex % TIPS.length]}`)}</Text>
        </Box>
      )}
      {notice && (
        <Box marginBottom={1}>
          <Text>{paint.fg('accentSoft', notice)}</Text>
        </Box>
      )}
    </Box>
  );
  // What is still being written: the reply's rows, what runs, the todos, waiting messages.
  const going = (
    <>
    {pip > 0 && <PipDance key={pip} paint={paint} />}
    {live.map((row) =>
      row.kind === 'text' ? (
        <TextRow key={row.key} text={row.text} ctx={ctx} />
      ) : row.kind === 'thinking' ? (
        <Clickable key={row.key} id={row.key}>
          <ThinkingRow text={row.text} seconds={null} ctx={ctx} live open={opened.has(row.key)} />
        </Clickable>
      ) : row.kind === 'tool' ? (
        <Clickable key={row.key} id={row.key}>
          <ToolRow call={row.call} result={row.result} ctx={ctx} running={running && !row.result} open={opened.has(row.key)} {...(state.toolOutput[row.call.id] !== undefined ? { output: state.toolOutput[row.call.id] } : {})} />
        </Clickable>
      ) : (
        <RowView key={row.key} row={row} ctx={ctx} />
      ),
    )}
    {status && !state.pending && <StatusLine status={status} paint={paint} now={now} />}
    {showTodos && running && state.todos.length > 0 && state.todos.some((t) => t.status !== 'completed') && (
      <Box flexDirection="column" marginBottom={1} marginLeft={2}>
        <Text>{todoLines(state.todos, paint).join('\n')}</Text>
      </Box>
    )}
    {outbox.map((m) => (
      <Text key={m.id}>{paint.fg('muted', `  ⏳ ${textOf(m.parts).split('\n')[0]!.slice(0, columns - 10)}`)}</Text>
    ))}
    {queued > 0 && <Text>{paint.fg('faint', '  waits for this reply · ↑ takes it back · ctrl+s sends into it')}</Text>}
    {shell && (
      <Box flexDirection="column" marginBottom={1}>
        <Text>{`${paint.fg('warn', '!')} ${paint.bold(shell.command)}`}</Text>
        {shell.lines.map((l, i) => (
          <Text key={i} wrap="truncate-end">
            {paint.fg('muted', `  ${l}`)}
          </Text>
        ))}
        <Text>{paint.fg('faint', '  running · esc stops it')}</Text>
      </Box>
    )}
    {state.status === 'error' && state.error && <Text>{paint.fg('bad', state.error)}</Text>}
    </>
  );
  // The message box (or the question waiting for an answer, or a list to pick from) and the footer.
  const below = (
    <>
    {state.pending ? (
      <PendingPrompt pending={state.pending} ctx={ctx} respond={respond} scrolls={{ mouse: props.mouse ?? null, onTall: setTallQuestion }} />
    ) : overlay ? (
      // eslint-disable-next-line react-hooks/refs -- the pickers' handlers use refs when picked, not while drawn.
      pickers()
    ) : null}
    {/* Always there, drawn or not: a question that comes while the person types leaves the message as it was. */}
    <Composer
      paint={paint}
      columns={columns}
      active={!state.pending && !overlay}
      placeholder={running ? 'Type to queue a message' : started ? 'Ask for a change, or /help' : `Ask about ${basename(folder.root)}, or /help`}
      commands={[...COMMANDS.filter((c) => !c.hidden).map((c) => ({ name: c.name, description: c.description, ...(c.argumentHint ? { argumentHint: c.argumentHint } : {}) })), ...slash.filter((s) => !findCommand(s.name))]}
      findFiles={(query) => conn.rpc.call('workspaces.findFiles', { workspaceId: folder.id, query })}
      history={history}
      suggestion={running ? null : state.suggestion}
      attachments={attachments.map((a) => a.name)}
      onSubmit={(text, how) => void run(text, how)}
      onShell={runShell}
      onKey={onKey}
      onTakeBack={outbox.length && sessionId ? takeBack : undefined}
      onAttachPath={attachPasted}
      inject={inject}
    />
    <Box flexShrink={0}>
    <Footer
      paint={paint}
      columns={columns}
      info={{
        mode,
        contextPercent,
        where: conn.mode === 'server' ? new URL(conn.serverUrl!).host : 'this computer',
        link: conn.mode === 'server' ? link : undefined,
        connected,
        model: model?.displayName ?? 'no model',
        effort: effort ? EFFORT_WORDS[effort] : null,
        queued,
        tasks: state.tasks.filter((t) => t.status === 'running').length,
        hint,
        statusLine,
      }}
    />
    </Box>
    </>
  );

  if (fullscreen) {
    // Older rows than these are left out of the window (the whole session: /export).
    const shown = rows.slice(Math.max(0, done - 400), done);
    return (
      <Box flexDirection="column" width={columns} height={screenRows}>
        <Scroller paint={paint} mouse={tallQuestion ? null : (props.mouse ?? null)} active={!state.pending && !overlay} follow={sent} onClick={toggle}>
          {top}
          {done > shown.length && <Text>{paint.fg('faint', `${done - shown.length} earlier steps aren’t shown here; /export writes the whole session to a file.`)}</Text>}
          {shown.map((row) =>
            row.kind === 'thinking' || row.kind === 'tool' ? (
              <Clickable key={row.key} id={row.key}>
                <RowView row={row} ctx={ctx} open={opened.has(row.key)} />
              </Clickable>
            ) : (
              <RowView key={row.key} row={row} ctx={ctx} />
            ),
          )}
          {going}
        </Scroller>
        {/* Never taller than the window (less the conversation's own last row): a long plan or change scrolls in its question, so its answers show. */}
        <Box flexDirection="column" flexShrink={0} maxHeight={screenRows - 1}>
          {below}
        </Box>
      </Box>
    );
  }

  return (
    <>
      <Static key={epoch} items={staticItems}>
        {(item) => <Box key={item.key}>{item.kind === 'header' ? <StillHeader info={headerInfo} paint={paint} /> : <RowView row={item.row} ctx={ctx} />}</Box>}
      </Static>
      {!started && top}
      {going}
      {below}
    </>
  );
}

/** `/pip`: Pip waves hello for a few seconds. */
function PipDance({ paint }: { paint: Paint }) {
  const { frame } = useAnimation({ interval: 140, isActive: paint.p.depth > 0 });
  if (frame >= PIP_HELLO.length * 2) return null;
  return (
    <Box marginBottom={1}>
      <PipBox lines={drawPip(PIP_HELLO[frame % PIP_HELLO.length]!, paint.p.depth)} />
      <Text>{paint.fg('accentSoft', '  Hi! I’m Pip.')}</Text>
    </Box>
  );
}

function ResumePicker({ conn, folder, paint, current, onPick, onCancel }: { conn: Connected; folder: WorkspaceSummary; paint: Paint; current: string | null; onPick(id: string): void; onCancel(): void }) {
  const [items, setItems] = useState<PickItem<string>[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Esc while the list loads (or when it couldn't be read).
  useInput((_input, key) => key.escape && onCancel(), { isActive: !items });
  useEffect(() => {
    void Promise.all([conn.rpc.call('sessions.list', { mode: 'code', limit: 200 }), conn.rpc.call('workspaces.list', {})]).then(([list, folders]) => {
      const name = new Map(folders.map((f) => [f.id, f.root]));
      const here = list.filter((s) => s.workspaceId === folder.id);
      const elsewhere = list.filter((s) => s.workspaceId !== folder.id);
      setItems([
        ...here.map((s) => ({ value: s.id, label: s.title || 'Untitled', hint: when(s.updatedAt), mark: dotWords(s, paint, '  ', s.id === current), group: 'In this folder', current: s.id === current })),
        ...elsewhere.map((s) => ({ value: s.id, label: s.title || 'Untitled', hint: `${shortPath(name.get(s.workspaceId ?? '') ?? 'no folder')} · ${when(s.updatedAt)}`, mark: dotWords(s, paint, '  ', s.id === current), group: 'Elsewhere', current: s.id === current })),
      ]);
    }, (e: unknown) => setProblem(describe(e)));
  }, [conn, folder.id, current, paint]);
  if (problem) return <Text>{paint.fg('bad', `Couldn’t list your sessions: ${problem} (esc back)`)}</Text>;
  if (!items) return <Text>{paint.fg('muted', 'Looking up your sessions… (esc back)')}</Text>;
  return <ListPicker paint={paint} title="Resume a session" items={items} onPick={onPick} onCancel={onCancel} empty="No sessions yet." />;
}
