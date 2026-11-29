/**
 * A Claude plan as a model provider, by running Claude Code (docs/ARCHITECTURE.md §7). Anthropic allows a product to
 * run the unmodified Claude Code with each person's own sign-in, and bills that to their plan; signing in to a plan
 * with a client of one's own is not allowed. So nothing here speaks Anthropic's API or touches a token:
 *
 *  - `binary` downloads the program as published and keeps it unchanged (claude-code/binary.ts);
 *  - `auth` runs its own sign-in in a configuration folder of Atelier's, one per person (claude-code/auth.ts);
 *  - a request starts `claude -p` with Atelier's system prompt, its own tools switched off and Atelier's tools offered
 *    over MCP (claude-code/bridge.ts), and reads its stream of events.
 *
 * To the rest of Atelier it is an ordinary adapter: `stream` yields one reply and ends with `tool_use` or `end`.
 * Claude Code keeps the conversation itself, so the process outlives the request. When the model calls a tool the
 * reply ends, the call waits in the bridge, Atelier's loop runs the tool as always, and the next request (the same
 * messages plus the results) is recognized as this run's continuation: the results go back and the next reply
 * streams. A following message of the person goes to the same process, or to a new one that resumes Claude Code's own
 * session. Only a conversation Claude Code hasn't seen in this form (edited, summarized, continued after a stop or a
 * restart of Atelier, or begun on another model) starts afresh, with what came before told as a transcript.
 */
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { escapeTags, type Message, type MessageError, type Part, type StopReason, type Usage } from '@atelier/protocol';
import { toAnthropicMessages } from '../providers/anthropic.ts';
import { providerEffort } from '../providers/catalog.ts';
import type { AdapterDeps, ChatRequest, PlanUsage, StreamEvent, ToolDef } from '../providers/types.ts';
import { ClaudeCodeAuth, type AuthStatus, type Spawn } from './auth.ts';
import { ClaudeCodeBinary, type BinaryStatus } from './binary.ts';
import { MCP_SERVER, ToolBridge, toolPrefix, type BridgeResult } from './bridge.ts';

/** A model as Claude Code lists it. */
export interface ClaudeCodeModel {
  id: string;
  displayName: string;
  effortLevels: string[];
  /** Learned from a reply's own figures; absent until this model has answered once. */
  contextWindow?: number;
  maxOutput?: number;
}

export interface ClaudeCodeStatus extends BinaryStatus, AuthStatus {}

export interface ClaudeCodeDeps {
  /** Atelier's data folder for this: the program under `bin/`, each person's configuration under `people/`. */
  dir: string;
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
  /** A desktop app's own backend: one person, and Claude Code may open their browser. */
  desktop: boolean;
  readBlob: AdapterDeps['readBlob'];
  log?: (message: string) => void;
  spawn?: Spawn;
  /** How long a run's process may sit idle before it is ended (its session can be resumed). */
  idleMs?: number;
}

/** Claude Code's processes sit idle this long between messages before they are ended. */
const IDLE_MS = 3 * 60_000;
/** Runs remembered (for resuming) per person. */
const MAX_RUNS = 200;
/** A tool result in the transcript a fresh run is told. */
const TRANSCRIPT_RESULT_CHARS = 6000;

const TOOL_NOTE = `Your tools are provided by Atelier under the names \`${toolPrefix}<Name>\`. Wherever these instructions or a tool's description name a tool (Read, Bash, TodoWrite, …), that is the tool \`${toolPrefix}<Name>\`.`;

/** Variables a Claude Code process gets: what a program needs to run and reach the network, nothing of Atelier's own. */
const PASSED_ENV = /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TMPDIR|TEMP|TMP|TZ|SystemRoot|SYSTEMROOT|windir|COMSPEC|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|ProgramData|ProgramFiles|XDG_\w+|DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy|ALL_PROXY|all_proxy|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS)$/;

type CliEvent = Record<string, unknown>;
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

interface Sink {
  push(event: StreamEvent): void;
  end(): void;
}

/** One conversation as one Claude Code session. */
interface Run {
  scope: string;
  /** Claude Code's own session id, once it has said it; a new process resumes it. */
  cliSession?: string;
  child: ChildProcess | null;
  bridge: { url: string; close(): void } | null;
  /** What the process was started with: a change needs a new process (resuming the same session). */
  shape: string;
  /** Ids of Atelier's messages this session's context stands for. */
  known: string[];
  state: 'idle' | 'streaming' | 'awaiting';
  /** Tool calls of the last reply, by Claude's id. */
  calls: Set<string>;
  results: Map<string, BridgeResult>;
  waiters: Map<string, { resolve(result: BridgeResult): void; reject(error: Error): void }>;
  tools: ToolDef[];
  sink: Sink | null;
  /** The reply being read: its content blocks by index, usage and why it stopped. */
  blocks: Map<number, { id: string; json: string }>;
  usage: Usage;
  stop?: string;
  /** Messages sent and turn results seen: a result belongs to the newest message only when they are level. */
  sent: number;
  finished: number;
  /** How the newest reply failed, if Claude Code said (`authentication_failed`, `rate_limit`, …). */
  failure?: string;
  stderr: string;
  ephemeral: boolean;
  idle?: ReturnType<typeof setTimeout>;
  lastUsed: number;
  buffer: string;
  model: string;
}

class Scope {
  readonly auth: ClaudeCodeAuth;
  readonly runs = new Set<Run>();
  planUsage: PlanUsage | null = null;
  constructor(
    readonly name: string,
    readonly dir: string,
    auth: ClaudeCodeAuth,
  ) {
    this.auth = auth;
  }
}

export class ClaudeCode {
  readonly binary: ClaudeCodeBinary;
  private readonly bridge = new ToolBridge();
  private readonly scopes = new Map<string, Scope>();
  private readonly spawn: Spawn;
  private models: { at: number; list: ClaudeCodeModel[] } | null = null;
  private learned: Record<string, { contextWindow: number; maxOutput: number }> | null = null;
  /** Called when a reply told a model's real window: the model list is worth reading again. */
  onModelsLearned?: () => void;

  constructor(private readonly deps: ClaudeCodeDeps) {
    this.spawn = deps.spawn ?? ((command, args, options) => nodeSpawn(command, args, { ...options, env: options.env as NodeJS.ProcessEnv, windowsHide: true }));
    this.binary = new ClaudeCodeBinary({ dir: join(deps.dir, 'bin'), fetch: deps.fetch, env: deps.env });
    this.ready = mkdir(deps.dir, { recursive: true }).then(() => undefined, () => undefined);
  }

  /** The data folder exists (programs are started in it). */
  private readonly ready: Promise<void>;

  /** Whose sign-in a request uses: the one person of a desktop's own backend, or each person of a server. */
  scopeName(userId: string | null | undefined): string {
    return this.deps.desktop || !userId ? 'local' : `u-${userId.replace(/[^\w-]/g, '_')}`;
  }

  private scope(userId: string | null | undefined): Scope {
    const name = this.scopeName(userId);
    let scope = this.scopes.get(name);
    if (!scope) {
      const dir = join(this.deps.dir, 'people', name);
      scope = new Scope(
        name,
        dir,
        new ClaudeCodeAuth({ spawn: this.spawn, program: async () => (await this.binary.path())?.path ?? null, cwd: this.deps.dir, env: () => this.envFor(dir), browser: this.deps.desktop }),
      );
      this.scopes.set(name, scope);
    }
    return scope;
  }

  private envFor(configDir: string): Record<string, string | undefined> {
    const env: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(this.deps.env)) if (PASSED_ENV.test(key)) env[key] = value;
    // ATELIER_CLAUDE_CODE_CONFIG_DIR=default runs under the person's own Claude Code configuration and sign-in (for
    // trying it out); any other value names the folder to use.
    const own = this.deps.env.ATELIER_CLAUDE_CODE_CONFIG_DIR;
    return {
      ...env,
      ...(own === 'default' ? {} : { CLAUDE_CONFIG_DIR: own || configDir }),
      // Atelier keeps the version; a tool may take as long as its permission card waits; a result is as large as Atelier lets it be.
      DISABLE_AUTOUPDATER: '1',
      MCP_TOOL_TIMEOUT: '2000000000',
      MCP_TIMEOUT: '60000',
      MAX_MCP_OUTPUT_TOKENS: '2000000',
    };
  }

  // ── Setting up ───────────────────────────────────────────────────────────

  async status(userId: string | null | undefined, fresh = false): Promise<ClaudeCodeStatus> {
    await this.ready;
    const binary = await this.binary.status();
    const auth = binary.installed ? await this.scope(userId).auth.status(fresh) : { signedIn: false };
    return { ...binary, ...auth, ...(binary.error ?? auth.error ? { error: binary.error ?? auth.error } : {}) };
  }

  /** Starts the download; `status` tells how far it is. */
  install(update = false): void {
    void this.binary.install(update).then(
      () => void (this.models = null),
      (e: unknown) => this.deps.log?.(`Claude Code could not be installed: ${e instanceof Error ? e.message : String(e)}`),
    );
  }

  async signIn(userId: string | null | undefined): Promise<ClaudeCodeStatus> {
    await this.ready;
    const scope = this.scope(userId);
    await mkdir(scope.dir, { recursive: true });
    await scope.auth.signIn();
    return this.status(userId, true);
  }

  submitCode(userId: string | null | undefined, code: string): void {
    this.scope(userId).auth.submitCode(code);
  }

  cancelSignIn(userId: string | null | undefined): void {
    this.scope(userId).auth.cancel();
  }

  async signOut(userId: string | null | undefined): Promise<void> {
    const scope = this.scope(userId);
    for (const run of [...scope.runs]) this.drop(scope, run);
    await scope.auth.signOut();
  }

  planUsage(userId: string | null | undefined): PlanUsage | null {
    return this.scope(userId).planUsage;
  }

  /** Ends every process (the backend is closing). */
  close(): void {
    for (const scope of this.scopes.values()) {
      scope.auth.cancel();
      for (const run of [...scope.runs]) this.drop(scope, run);
    }
    this.bridge.close();
  }

  // ── Models ───────────────────────────────────────────────────────────────

  /** The models Claude Code offers, as it lists them itself (no request to a model is made for this). */
  async listModels(userId: string | null | undefined, signal?: AbortSignal): Promise<ClaudeCodeModel[]> {
    await this.ready;
    const learned = await this.learnedWindows();
    const withWindows = (list: ClaudeCodeModel[]) => list.map((m) => ({ ...m, ...(learned[m.id] ?? {}) }));
    if (this.models && Date.now() - this.models.at < 10 * 60_000) return withWindows(this.models.list);
    const program = (await this.binary.path())?.path;
    if (!program) return [];
    const scope = this.scope(userId);
    await mkdir(scope.dir, { recursive: true });
    const list = await new Promise<ClaudeCodeModel[]>((resolve, reject) => {
      const child = this.spawn(program, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence'], { cwd: this.deps.dir, env: this.envFor(scope.dir), stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      const done = (value: ClaudeCodeModel[] | Error) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        child.stdin?.end();
        child.kill();
        if (value instanceof Error) reject(value);
        else resolve(value);
      };
      const abort = () => done(new Error('Cancelled.'));
      const timer = setTimeout(() => done(new Error('Claude Code did not list its models in time.')), 30_000);
      signal?.addEventListener('abort', abort);
      child.once('error', (e) => done(e));
      child.once('close', () => done(new Error('Claude Code ended before it listed its models.')));
      child.stdout?.on('data', (d: Buffer) => {
        out += d.toString();
        let i: number;
        while ((i = out.indexOf('\n')) >= 0) {
          const line = out.slice(0, i);
          out = out.slice(i + 1);
          let event: CliEvent;
          try {
            event = JSON.parse(line) as CliEvent;
          } catch {
            continue;
          }
          if (event.type !== 'control_response') continue;
          done(modelsFrom(rec(rec(event.response).response).models));
        }
      });
      child.stdin?.write(`${JSON.stringify({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'initialize' } })}\n`);
    });
    if (list.length) this.models = { at: Date.now(), list };
    return withWindows(list);
  }

  private async learnedWindows(): Promise<Record<string, { contextWindow: number; maxOutput: number }>> {
    this.learned ??= await readFile(join(this.deps.dir, 'models.json'), 'utf8').then((t) => JSON.parse(t) as Record<string, { contextWindow: number; maxOutput: number }>, () => ({}));
    return this.learned;
  }

  private async learn(modelUsage: unknown): Promise<void> {
    const learned = await this.learnedWindows();
    let changed = false;
    for (const [id, raw] of Object.entries(rec(modelUsage))) {
      const contextWindow = num(rec(raw).contextWindow);
      const maxOutput = num(rec(raw).maxOutputTokens);
      if (!contextWindow || !maxOutput) continue;
      if (learned[id]?.contextWindow === contextWindow && learned[id]?.maxOutput === maxOutput) continue;
      learned[id] = { contextWindow, maxOutput };
      changed = true;
    }
    if (!changed) return;
    await writeFile(join(this.deps.dir, 'models.json'), JSON.stringify(learned, null, 2)).catch(() => undefined);
    this.onModelsLearned?.();
  }

  // ── A request ────────────────────────────────────────────────────────────

  async *stream(userId: string | null | undefined, request: ChatRequest, readBlob: AdapterDeps['readBlob'] = this.deps.readBlob): AsyncIterable<StreamEvent> {
    const fail = (error: MessageError): StreamEvent => ({ type: 'finish', reason: 'error', error });
    await this.ready;
    const program = (await this.binary.path())?.path;
    if (!program) {
      yield fail({ code: 'provider_auth', message: 'Claude Code is not installed yet. Add it under Settings › Providers.', fix: 'settings/providers', retryable: false });
      return;
    }
    if (request.signal.aborted) {
      yield { type: 'finish', reason: 'aborted' };
      return;
    }
    const scope = this.scope(userId);
    await mkdir(scope.dir, { recursive: true });

    const queue: StreamEvent[] = [];
    let wake: (() => void) | null = null;
    let ended = false;
    const sink: Sink = {
      push: (event) => {
        queue.push(event);
        wake?.();
      },
      end: () => {
        ended = true;
        wake?.();
      },
    };

    let run: Run;
    try {
      run = await this.begin(scope, program, request, sink, readBlob);
    } catch (e) {
      yield fail({ code: 'provider_error', message: `Claude Code could not be started: ${e instanceof Error ? e.message : String(e)}`, retryable: true });
      return;
    }
    const abort = () => {
      // Stopped by the person: the process goes, and the conversation starts afresh with the next message.
      this.drop(scope, run);
      sink.push({ type: 'finish', reason: 'aborted' });
      sink.end();
    };
    request.signal.addEventListener('abort', abort, { once: true });
    try {
      for (;;) {
        if (queue.length) {
          const event = queue.shift()!;
          yield event;
          if (event.type === 'finish') return;
          continue;
        }
        if (ended) return;
        await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
      }
    } finally {
      request.signal.removeEventListener('abort', abort);
      if (run.sink === sink) run.sink = null;
      if (run.ephemeral) this.drop(scope, run);
    }
  }

  /** Finds the run this request continues, or starts one, and hands it the request. */
  private async begin(scope: Scope, program: string, request: ChatRequest, sink: Sink, readBlob: AdapterDeps['readBlob']): Promise<Run> {
    const ids = request.messages.map((m) => m.id);
    const tools = request.tools ?? [];
    const system = request.system.map((b) => b.text).join('\n\n');
    const effort = request.effort ? providerEffort(request.effort) : null;
    const levels = this.models?.list.find((m) => m.id === request.model)?.effortLevels;
    const shape = hash(JSON.stringify([request.model, system, tools.map((t) => [t.name, t.description, t.inputSchema]), effort && (!levels || levels.includes(effort)) ? effort : null]));

    const matches = [...scope.runs]
      .filter((r) => !r.ephemeral && r.known.length < ids.length && r.known.every((id, i) => ids[i] === id))
      .sort((a, b) => b.known.length - a.known.length);
    for (const run of matches) {
      const rest = request.messages.slice(run.known.length);
      if (run.state === 'awaiting') {
        const results = toolResults(rest);
        if (![...run.calls].every((id) => results.has(id))) continue;
        // The tools ran: their results go back to the waiting calls, and the next reply streams.
        const delivered = await this.bridgeResults(rest, run.calls, readBlob);
        run.known = ids;
        run.tools = tools;
        this.attach(run, sink);
        for (const [id, result] of delivered) {
          const waiter = run.waiters.get(id);
          run.waiters.delete(id);
          if (waiter) waiter.resolve(result);
          else run.results.set(id, result);
        }
        return run;
      }
      if (run.state !== 'idle') continue;
      // Its last reply, then what the person wrote since.
      const firstNew = rest.findIndex((m) => m.role === 'user');
      if (firstNew < 0 || firstNew > 1 || rest.slice(firstNew).some((m) => m.role !== 'user')) continue;
      if (rest.slice(0, firstNew).some((m) => m.role !== 'assistant')) continue;
      if (!run.child || run.shape !== shape) {
        if (!run.cliSession) continue;
        this.endProcess(run);
        await this.start(scope, run, program, { model: request.model, system, tools, effort: effort && (!levels || levels.includes(effort)) ? effort : null, shape });
      }
      run.known = ids;
      run.tools = tools;
      this.attach(run, sink);
      await this.say(run, await this.content(rest.slice(firstNew), readBlob));
      return run;
    }

    // Nothing Claude Code already holds: a new session, told what came before.
    const ephemeral = tools.length === 0 && request.messages.length <= 2 && request.messages.every((m) => m.role === 'user');
    const run: Run = {
      scope: scope.name,
      child: null,
      bridge: null,
      shape,
      known: ids,
      state: 'idle',
      calls: new Set(),
      results: new Map(),
      waiters: new Map(),
      tools,
      sink: null,
      blocks: new Map(),
      usage: { input: 0, output: 0 },
      sent: 0,
      finished: 0,
      stderr: '',
      ephemeral,
      lastUsed: Date.now(),
      buffer: '',
      model: request.model,
    };
    scope.runs.add(run);
    this.trim(scope);
    try {
      await this.start(scope, run, program, { model: request.model, system, tools, effort: effort && (!levels || levels.includes(effort)) ? effort : null, shape });
    } catch (e) {
      this.drop(scope, run);
      throw e;
    }
    this.attach(run, sink);
    const lastOther = request.messages.findLastIndex((m) => m.role !== 'user' || m.parts.some((p) => p.type === 'tool_result'));
    const before = request.messages.slice(0, lastOther + 1);
    const tail = request.messages.slice(lastOther + 1);
    const content = tail.length ? await this.content(tail, readBlob) : [{ type: 'text', text: 'Continue from where the transcript ends.' }];
    await this.say(run, before.length ? [{ type: 'text', text: transcript(before) }, ...content] : content);
    return run;
  }

  private attach(run: Run, sink: Sink): void {
    clearTimeout(run.idle);
    run.sink = sink;
    run.state = 'streaming';
    run.blocks.clear();
    run.usage = { input: 0, output: 0 };
    run.stop = undefined;
    run.failure = undefined;
    run.calls = new Set();
    run.lastUsed = Date.now();
  }

  /** A person's messages (and Atelier's notes) as the content of one message to Claude Code. */
  private async content(messages: Message[], readBlob: AdapterDeps['readBlob']): Promise<Record<string, unknown>[]> {
    const converted = await toAnthropicMessages({ messages }, { fetch: this.deps.fetch as AdapterDeps['fetch'], readBlob });
    const blocks = converted.flatMap((m) => m.content as Record<string, unknown>[]);
    return blocks.length ? blocks : [{ type: 'text', text: '(empty message)' }];
  }

  private async say(run: Run, content: Record<string, unknown>[]): Promise<void> {
    run.sent++;
    run.child?.stdin?.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
  }

  /** The results Atelier's loop got for `calls`, as the bridge answers them; notes sent along ride on the last one. */
  private async bridgeResults(rest: Message[], calls: Set<string>, readBlob: AdapterDeps['readBlob']): Promise<Map<string, BridgeResult>> {
    const out = new Map<string, BridgeResult>();
    let last: BridgeResult | undefined;
    const extra: string[] = [];
    for (const message of rest) {
      for (const part of message.parts) {
        if (part.type === 'tool_result' && calls.has(part.callId)) {
          const content: BridgeResult['content'] = [];
          for (const inner of part.content) {
            if (inner.type === 'text' && inner.text) content.push({ type: 'text', text: inner.text });
            else if (inner.type === 'image') content.push({ type: 'image', data: Buffer.from(await readBlob(inner.blob)).toString('base64'), mimeType: inner.mime });
          }
          last = { content: content.length ? content : [{ type: 'text', text: '(no output)' }], ...(part.isError ? { isError: true } : {}) };
          out.set(part.callId, last);
        } else if (message.role === 'user' && (part.type === 'text' || part.type === 'context') && part.text) extra.push(part.text);
      }
    }
    if (last && extra.length) last.content.push({ type: 'text', text: extra.join('\n\n') });
    return out;
  }

  // ── The process ──────────────────────────────────────────────────────────

  private async start(scope: Scope, run: Run, program: string, opts: { model: string; system: string; tools: ToolDef[]; effort: string | null; shape: string }): Promise<void> {
    run.shape = opts.shape;
    run.model = opts.model;
    run.tools = opts.tools;
    run.buffer = '';
    run.stderr = '';
    const prompts = join(scope.dir, 'atelier-prompts');
    await mkdir(prompts, { recursive: true });
    const cwd = join(scope.dir, 'atelier-cwd');
    await mkdir(cwd, { recursive: true });
    const systemText = opts.tools.length ? `${opts.system}\n\n${TOOL_NOTE}${longDescriptions(opts.tools)}` : opts.system;
    const systemFile = join(prompts, `${hash(systemText)}.md`);
    await writeFile(systemFile, systemText || 'You are a helpful assistant.');
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', opts.model, '--system-prompt-file', systemFile, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands'];
    if (opts.effort) args.push('--effort', opts.effort);
    if (opts.tools.length) {
      run.bridge?.close();
      run.bridge = await this.bridge.open({ tools: () => run.tools, result: (id, _name, signal) => this.awaitResult(run, id, signal) });
      args.push('--mcp-config', JSON.stringify({ mcpServers: { [MCP_SERVER]: { type: 'http', url: run.bridge.url } } }), '--allowedTools', `mcp__${MCP_SERVER}`);
    }
    if (run.ephemeral) args.push('--no-session-persistence');
    else if (run.cliSession) args.push('--resume', run.cliSession);
    const child = this.spawn(program, args, { cwd, env: this.envFor(scope.dir), stdio: ['pipe', 'pipe', 'pipe'] });
    run.child = child;
    child.stdin?.on('error', () => undefined);
    child.stdout?.on('data', (d: Buffer) => {
      if (run.child !== child) return;
      run.buffer += d.toString();
      let i: number;
      while ((i = run.buffer.indexOf('\n')) >= 0) {
        const line = run.buffer.slice(0, i).trim();
        run.buffer = run.buffer.slice(i + 1);
        if (!line) continue;
        try {
          this.event(scope, run, JSON.parse(line) as CliEvent);
        } catch (e) {
          this.deps.log?.(`Claude Code printed a line Atelier could not read: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    });
    child.stderr?.on('data', (d: Buffer) => void (run.stderr = (run.stderr + d.toString()).slice(-2000)));
    const gone = (why: string) => {
      if (run.child !== child) return;
      run.child = null;
      run.bridge?.close();
      run.bridge = null;
      for (const waiter of run.waiters.values()) waiter.reject(new Error('Claude Code ended.'));
      run.waiters.clear();
      if (run.state === 'idle') return;
      // In the middle of a reply or a tool call: this request fails, and the conversation starts afresh.
      const sink = run.sink;
      this.drop(scope, run);
      const detail = run.stderr.trim().split('\n').at(-1);
      sink?.push({ type: 'finish', reason: 'error', error: { code: 'provider_error', message: `Claude Code ended unexpectedly (${why})${detail ? `: ${detail}` : '.'}`, retryable: true } });
      sink?.end();
    };
    child.once('error', (e) => gone(e.message));
    child.once('close', (code) => gone(`exit code ${code ?? 'none'}`));
  }

  private awaitResult(run: Run, toolUseId: string, signal: AbortSignal): Promise<BridgeResult> {
    const ready = run.results.get(toolUseId);
    if (ready) {
      run.results.delete(toolUseId);
      return Promise.resolve(ready);
    }
    return new Promise((resolve, reject) => {
      run.waiters.set(toolUseId, { resolve, reject });
      signal.addEventListener('abort', () => run.waiters.delete(toolUseId), { once: true });
    });
  }

  private endProcess(run: Run): void {
    clearTimeout(run.idle);
    const child = run.child;
    run.child = null;
    run.bridge?.close();
    run.bridge = null;
    if (!child) return;
    child.stdin?.end();
    child.kill();
  }

  private drop(scope: Scope, run: Run): void {
    scope.runs.delete(run);
    for (const waiter of run.waiters.values()) waiter.reject(new Error('The run was stopped.'));
    run.waiters.clear();
    this.endProcess(run);
  }

  private trim(scope: Scope): void {
    if (scope.runs.size <= MAX_RUNS) return;
    const idle = [...scope.runs].filter((r) => r.state === 'idle' && !r.sink).sort((a, b) => a.lastUsed - b.lastUsed);
    for (const run of idle.slice(0, scope.runs.size - MAX_RUNS)) this.drop(scope, run);
  }

  /** The reply is over: the run waits for tool results, or for the person. */
  private settle(scope: Scope, run: Run, reason: StopReason, error?: MessageError): void {
    const sink = run.sink;
    run.sink = null;
    if (reason === 'tool_use') run.state = 'awaiting';
    else {
      run.state = 'idle';
      clearTimeout(run.idle);
      // An idle process is ended after a while; Claude Code's own session is resumed by the next message.
      if (!run.ephemeral) run.idle = setTimeout(() => run.state === 'idle' && this.endProcess(run), this.deps.idleMs ?? IDLE_MS);
    }
    if (error) this.drop(scope, run);
    run.lastUsed = Date.now();
    sink?.push({ type: 'usage', usage: run.usage });
    sink?.push({ type: 'finish', reason, ...(error ? { error } : {}) });
    sink?.end();
  }

  /** One line of Claude Code's output. */
  private event(scope: Scope, run: Run, event: CliEvent): void {
    const sink = run.sink;
    switch (event.type) {
      case 'system':
        if (event.subtype === 'init' && str(event.session_id)) run.cliSession = str(event.session_id);
        return;
      case 'rate_limit_event': {
        const info = rec(event.rate_limit_info);
        const windows = rec(info.unifiedWindows);
        const window = rec(windows.five_hour ?? windows[str(info.rateLimitType)] ?? Object.values(windows)[0]);
        if (typeof window.utilization === 'number') scope.planUsage = { usedPercent: Math.round(window.utilization * 1000) / 10, resetsAt: num(window.resetsAt) ? num(window.resetsAt) * 1000 : null };
        return;
      }
      case 'assistant':
        if (str(event.error)) run.failure = str(event.error);
        return;
      case 'result': {
        run.finished++;
        void this.learn(event.modelUsage);
        // Of an earlier message (its reply was already handed on when the model stopped).
        if (run.finished < run.sent || run.state !== 'streaming' || !sink) return;
        if (event.is_error === true || (str(event.subtype) && event.subtype !== 'success')) {
          if (run.failure === 'authentication_failed' || /\/login|not logged in|authenticat/i.test(str(event.result))) scope.auth.forget();
          this.settle(scope, run, 'error', failureOf(run.failure, str(event.result) || str(rec(event).error) || 'Claude Code reported an error.', scope.planUsage));
        } else this.settle(scope, run, 'end');
        return;
      }
      case 'stream_event':
        break;
      default:
        return;
    }
    // Only the conversation's own replies: a helper Claude Code runs inside has a parent.
    if (event.parent_tool_use_id || run.state !== 'streaming' || !sink) return;
    const e = rec(event.event);
    switch (e.type) {
      case 'message_start': {
        const u = rec(rec(e.message).usage);
        run.usage = { input: num(u.input_tokens), output: 0, cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens) };
        run.blocks.clear();
        run.stop = undefined;
        return;
      }
      case 'content_block_start': {
        const block = rec(e.content_block);
        if (block.type === 'text' && str(block.text)) sink.push({ type: 'text', delta: str(block.text) });
        if (block.type !== 'tool_use') return;
        const id = str(block.id);
        run.blocks.set(num(e.index), { id, json: '' });
        run.calls.add(id);
        sink.push({ type: 'tool_call_start', id, name: str(block.name).startsWith(toolPrefix) ? str(block.name).slice(toolPrefix.length) : str(block.name) });
        return;
      }
      case 'content_block_delta': {
        const delta = rec(e.delta);
        if (delta.type === 'text_delta') sink.push({ type: 'text', delta: str(delta.text) });
        else if (delta.type === 'thinking_delta') sink.push({ type: 'thinking', delta: str(delta.thinking) });
        else if (delta.type === 'input_json_delta') {
          const block = run.blocks.get(num(e.index));
          if (!block || !str(delta.partial_json)) return;
          block.json += str(delta.partial_json);
          sink.push({ type: 'tool_call_delta', id: block.id, json: str(delta.partial_json) });
        }
        return;
      }
      case 'content_block_stop': {
        const block = run.blocks.get(num(e.index));
        if (!block) return;
        let input: unknown;
        try {
          input = block.json ? JSON.parse(block.json) : {};
        } catch {
          input = {};
        }
        sink.push({ type: 'tool_call_end', id: block.id, input });
        return;
      }
      case 'message_delta': {
        run.stop = str(rec(e.delta).stop_reason) || run.stop;
        const u = rec(e.usage);
        if (u.output_tokens !== undefined) run.usage.output = num(u.output_tokens);
        if (num(u.input_tokens)) run.usage.input = num(u.input_tokens);
        const thinking = num(rec(u.output_tokens_details).thinking_tokens);
        if (thinking) run.usage.reasoning = thinking;
        return;
      }
      case 'message_stop': {
        const reason: StopReason = run.calls.size ? 'tool_use' : run.stop === 'max_tokens' ? 'max_tokens' : run.stop === 'refusal' ? 'refusal' : 'end';
        // A reply cut at the output limit has no usable calls.
        this.settle(scope, run, run.stop === 'max_tokens' ? 'max_tokens' : reason);
        return;
      }
      default:
        return;
    }
  }
}

function failureOf(kind: string | undefined, message: string, plan: PlanUsage | null): MessageError {
  const text = message.trim();
  if (kind === 'authentication_failed' || /\/login|not logged in|invalid api key/i.test(text))
    return { code: 'provider_auth', message: 'Claude is not signed in. Sign in under Settings › Providers.', fix: 'settings/providers', retryable: false };
  if (kind === 'rate_limit' || /usage limit|rate limit|limit reached/i.test(text)) {
    const until = plan?.resetsAt && plan.resetsAt > Date.now() ? plan.resetsAt - Date.now() : undefined;
    return { code: 'provider_quota', message: text || "Your Claude plan's usage limit is reached.", retryable: false, ...(until ? { retryAfterMs: until } : {}) };
  }
  if (kind === 'billing_error') return { code: 'provider_quota', message: text, retryable: false };
  if (kind === 'invalid_request' || /prompt is too long/i.test(text)) return { code: /too long/i.test(text) ? 'context_overflow' : 'provider_error', message: text, retryable: false };
  return { code: 'provider_error', message: text, retryable: true };
}

function modelsFrom(raw: unknown): ClaudeCodeModel[] {
  const byId = new Map<string, ClaudeCodeModel>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    const m = rec(entry);
    const id = str(m.resolvedModel) || str(m.value);
    if (!id || !/^claude-/.test(id)) continue;
    const named = str(m.value) !== 'default' && str(m.displayName);
    const existing = byId.get(id);
    if (existing && !named) continue;
    const levels = Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.filter((l): l is string => typeof l === 'string') : [];
    byId.set(id, { id, displayName: named ? `Claude ${str(m.displayName)}` : (existing?.displayName ?? id), effortLevels: m.supportsEffort === true ? levels : [] });
  }
  return [...byId.values()];
}

/** The tool results in these messages, by call id. */
function toolResults(messages: Message[]): Set<string> {
  const ids = new Set<string>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result') ids.add(p.callId);
  return ids;
}

/**
 * Claude Code shows a model at most the first 2,048 characters of an MCP tool's description. Atelier's longer ones
 * are given whole in the system prompt instead.
 */
function longDescriptions(tools: ToolDef[]): string {
  const long = tools.filter((t) => t.description.length > 2000);
  if (!long.length) return '';
  return `\n\n# Tool descriptions in full\n\nThe descriptions of these tools are cut short where the tools are listed. Here they are whole:\n\n${long.map((t) => `## ${toolPrefix}${t.name}\n\n${t.description}`).join('\n\n')}`;
}

const partText = (parts: readonly Part[], limit: number): string =>
  parts
    .map((p) => (p.type === 'text' || p.type === 'context' ? p.text : p.type === 'image' ? '[image]' : p.type === 'document' ? `[file ${p.name}]` : ''))
    .filter(Boolean)
    .join('\n')
    .slice(0, limit);

/** What came before, for a session Claude Code starts afresh: the words, the calls and (shortened) what they returned. */
export function transcript(messages: Message[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.role === 'assistant') {
      const said = partText(message.parts, 200_000);
      if (said) lines.push(`[you]\n${said}`);
      for (const p of message.parts) if (p.type === 'tool_call') lines.push(`[you called ${p.name}]\n${JSON.stringify(p.input ?? {}).slice(0, 4000)}`);
      continue;
    }
    for (const p of message.parts) {
      if (p.type !== 'tool_result') continue;
      const out = partText(p.content, TRANSCRIPT_RESULT_CHARS + 1);
      lines.push(`[result${p.isError ? ' (error)' : ''}]\n${out.length > TRANSCRIPT_RESULT_CHARS ? `${out.slice(0, TRANSCRIPT_RESULT_CHARS)}\n… (shortened)` : out}`);
    }
    const said = partText(message.parts, 200_000);
    if (said) lines.push(`[${message.kind === 'compaction_summary' ? 'summary of the conversation so far' : 'person'}]\n${said}`);
  }
  return `This conversation was already under way. What came before, in order (your own words and tool calls are marked "you"):\n\n<transcript>\n${escapeTags(lines.join('\n\n'))}\n</transcript>\n\nGo on from there. The person's newest message follows.`;
}
