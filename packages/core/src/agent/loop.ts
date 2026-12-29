/**
 * One agent turn: stream the model's reply into an incrementally persisted assistant message, execute
 * any tool calls, append their results and continue until the model stops calling tools.
 * Streaming parts are persisted in batches; until a message is final, `live` exposes its in-memory parts
 * so a snapshot taken mid-stream reflects every event emitted so far.
 */
import type { Effort, Message, MessageError, ModelInfo, Part, RunEvent, StopReason, ToolCallPart, ToolResultPart, Usage } from '@atelier/protocol';
import { bareStepInput } from '@atelier/protocol';
import { escapeTags } from '../prompts/escape.ts';
import type { ChatRequest, JsonSchema, ProviderAdapter, QueueOptions, SystemBlock } from '../providers/types.ts';
import type { SessionRepo } from '../sessions/session-repo.ts';
import { ownSchema, toolInput } from '../tools/step-purpose.ts';
import type { DescribedTool, ToolOutput } from '../tools/types.ts';
import { newId } from '../util/ids.ts';

import { createValidatorCache, INVALID_TOOL_CALL } from '../providers/prompted-tools.ts';
import { isRecord, rec } from '../providers/util.ts';

export interface TurnOptions {
  sessionId: string;
  /** Co-op: the participant the reply is for, kept on it as its author. */
  author?: string;
  repo: SessionRepo;
  adapter: ProviderAdapter;
  model: ModelInfo;
  system: SystemBlock[];
  tools: DescribedTool[];
  /** Tools whose schemas have been loaded for this request. */
  availableTools?(): DescribedTool[];
  effort: Effort | null;
  temperature?: number;
  signal: AbortSignal;
  /** Priority and waiting updates for the model server's queue. */
  queue?: QueueOptions;
  /**
   * Most model calls in one turn (each tool round trip is one step). Unset, a turn goes on until the model is done, the
   * person stops it or the same call keeps repeating (`REPEAT_STOP`); sub-agents, which nobody watches, get a ceiling.
   */
  maxSteps?: number;
  emit(event: RunEvent): void;
  /** Receives the in-memory parts of the message being streamed (mutated in place), then null once it is final. */
  live?(messageId: string, parts: readonly Part[] | null): void;
  /**
   * Approves or refuses a validated call, possibly after asking the person; an approval may replace the input
   * (a PreToolUse hook's `updatedInput`). Without it every call runs. `messageId`: the reply the call is part of.
   */
  authorize?(call: ToolCallPart, tool: DescribedTool, messageId: string): Promise<{ allow: true; input?: unknown } | { allow: false; message: string }>;
  /** Sees each result before the model does (PostToolUse hooks, context notes) and may add to it. */
  afterTool?(call: ToolCallPart, output: ToolOutput): Promise<ToolOutput>;
  /** All results of a step are stored and the model is asked again: a note of Atelier's own goes in here, not into a result. `said`: the reply had words for the person beside its calls. */
  afterStep?(step: { said: boolean }): Promise<void>;
  /** A reply hit the output limit: add the note that asks the model to carry on (once per turn). */
  onOutputCut?(): Promise<void>;
  /**
   * Before each model request: the messages to send (stored history in a form this model can consume, compacted and
   * fitted to its window when needed) and the reply's token cap.
   */
  prepare(): Promise<PreparedRequest>;
  /** The provider rejected a request as too long: prepare a smaller one for the single retry. */
  recoverOverflow?(): void;
  onUsage?(usage: Usage, messageId: string): void;
  /**
   * Asked before each model request, so a long turn can't run far past a usage limit: an `error` ends the turn there
   * (nothing is sent, nothing retried), otherwise `release` is called when the request is over.
   */
  admit?(): Promise<{ error: MessageError } | { error?: undefined; release(): void }>;
}

export interface PreparedRequest {
  messages: Message[];
  maxOutputTokens: number;
}

export interface TurnResult {
  stopReason: StopReason;
  error: MessageError | null;
  lastAssistantId: string | null;
}

const PERSIST_INTERVAL_MS = 750;
/** Further attempts at a request whose reply the server couldn't parse (`model_output_invalid`). */
const MALFORMED_RETRIES = 2;
export const NETWORK_RETRY_DELAYS_MS = [5, 10, 15, 30, 60, 120, 240, 480, 960, 1920].map((seconds) => seconds * 1000);
/**
 * The waits after a provider that was busy (a rate limit, an overload) or cut a reply off: quick at first, as Mistral's
 * own Vibe retries, then longer, ten tries in about eight minutes (the transcript counts "Retry 3 of 10"). A rate limit
 * of a request a second is over by the second try; waiting five seconds first made it look like a failure.
 */
export const BUSY_RETRY_DELAYS_MS = [0.5, 1, 2, 4, 8, 15, 30, 60, 120, 240].map((seconds) => seconds * 1000);
const BUSY_CODES = new Set(['provider_busy', 'stream_truncated', 'provider_timeout']);
/** A provider that asks to wait longer than this (a limit for the day, say) is not waited for: the error says so. */
const RETRY_AFTER_GIVE_UP_MS = 10 * 60_000;
/** Further attempts at a reply that came back empty: no text and no tool call (Vibe tries twice as well). */
const EMPTY_REPLY_RETRIES = 2;
const EMPTY_REPLY_WAIT_MS = 750;
export const EMPTY_REPLY_MESSAGE = 'The model finished without writing a reply, also when asked again. Send a message to continue, or try another model or a lower reasoning effort.';

/**
 * How long to wait before retry number `n` (counting from 1) of a request that failed with `error`, or null when it
 * is not tried again: the schedule is spent, or the provider asked for more than ten minutes. The provider's own
 * `Retry-After` wins over the schedule; a little random time on top keeps parallel requests from coming back together.
 */
export function retryWaitMs(error: MessageError, n: number, jitter = Math.random()): number | null {
  const busy = BUSY_CODES.has(error.code);
  const base = (busy ? BUSY_RETRY_DELAYS_MS : NETWORK_RETRY_DELAYS_MS)[n - 1];
  if (base === undefined) return null;
  if (error.retryAfterMs !== undefined) return error.retryAfterMs > RETRY_AFTER_GIVE_UP_MS ? null : Math.round(error.retryAfterMs + (busy ? jitter * 500 : 0));
  return busy ? Math.round(base * (1 + jitter * 0.5)) : base;
}
/** Silence from the model server after which the status line says so (and how often that is checked). */
const QUIET_AFTER_MS = 60_000;
const QUIET_CHECK_MS = 5_000;
/** Null for a schema Ajv can't compile (a connector's, say): the call then runs unvalidated rather than failing the turn. */
const validatorFor = createValidatorCache();

/** The same call with the same result this many times in the recent steps: the model is told, then the turn is stopped. */
export const REPEAT_NUDGE = 6;
export const REPEAT_STOP = 15;
/** Nearly the same long command with the same outcome: the end of it is reworded each time (a filter that grows and finds nothing new). */
const NEAR_CHARS = 200;
export const NEAR_STOP = 25;
/** How many recent calls repeats are counted over. */
const REPEAT_WINDOW = 60;
/** Waiting on something else changes nothing by design: polling a background command is not a loop. */
const POLLING = new Set(['BashOutput', 'TaskStop', 'AskUser', 'TodoWrite']);

/** A call and what came of it, for noticing the same thing happening over and over, however the step is described. */
function signature(call: Extract<Part, { type: 'tool_call' }>, result: ToolResultPart): string {
  const text = result.content.map((c) => (c.type === 'text' ? c.text : '[image]')).join('\n').slice(0, 400);
  return `${call.name}\u0000${JSON.stringify(bareStepInput(call) ?? null)}\u0000${result.isError ? 'E' : 'O'}\u0000${text}`;
}

/** The same for a search or a command that differs only far down its text; null for a call too short to say so. */
function nearSignature(call: Extract<Part, { type: 'tool_call' }>, result: ToolResultPart): string | null {
  if (call.name !== 'Bash' && call.name !== 'Grep') return null;
  const input = JSON.stringify(bareStepInput(call) ?? null);
  if (input.length <= NEAR_CHARS) return null;
  // Small edits to one file look alike and say nothing back: only commands that search or read count.
  if (call.name === 'Bash' && (!/\b(grep|rg|find|ls)\b/.test(input) || /<<|sed -i|\b(tee|python3?|node|perl|git (add|commit|apply|push)|rm|mv|cp|Set-Content)\b|[^2&]>\s*[\w./~]/.test(input))) return null;
  return `${call.name}\u0000${input.slice(0, NEAR_CHARS)}\u0000${result.content.map((c) => (c.type === 'text' ? c.text : '[image]')).join('\n').slice(0, 400)}`;
}

export async function runTurn(opts: TurnOptions): Promise<TurnResult> {
  const maxSteps = opts.maxSteps ?? Infinity;
  let lastAssistantId: string | null = null;
  let continued = false;
  let emptyRetried = false;
  const recent: string[] = [];
  const near: string[] = [];
  for (let step = 0; step < maxSteps; step++) {
    if (opts.signal.aborted) return { stopReason: 'aborted', error: null, lastAssistantId };
    const admission = (await opts.admit?.()) ?? { release: () => {} };
    if (admission.error) return { stopReason: 'error', error: admission.error, lastAssistantId };
    let result: Awaited<ReturnType<typeof streamAssistantMessage>>;
    try {
      result = await streamAssistantMessage(opts, await opts.prepare(), !!opts.recoverOverflow);
      // Too long after all (estimates are estimates): fit it again, tighter, and retry into the same message once.
      if (result.detached && opts.recoverOverflow) {
        opts.recoverOverflow();
        result = await streamAssistantMessage(opts, await opts.prepare(), false, result.message);
      }
    } finally {
      admission.release();
    }
    lastAssistantId = result.message.id;
    const calls = result.message.parts.filter((p): p is Extract<Part, { type: 'tool_call' }> => p.type === 'tool_call');
    // Cut off by the output limit: carry on once, after a note saying so (a half-written call never ran).
    // Cut off with nothing to show (all of it went to thinking, or the reply was never read): the same request would
    // end the same way, so it is tried once more and then stopped with an error instead of burning tokens forever.
    if (result.stopReason === 'max_tokens' && !opts.signal.aborted && !result.message.parts.some((p) => (p.type === 'text' && p.text.trim() !== '') || p.type === 'tool_call')) {
      if (emptyRetried || !opts.onOutputCut) {
        return {
          stopReason: 'error',
          error: { code: 'empty_output', message: 'The model used its whole output limit without writing anything (its reasoning may have used it all). Try a lower reasoning effort or a different model.', retryable: false },
          lastAssistantId,
        };
      }
      emptyRetried = true;
      continued = true;
      await opts.onOutputCut();
      continue;
    }
    if (result.stopReason === 'max_tokens' && opts.onOutputCut && !continued && !opts.signal.aborted) {
      continued = true;
      await opts.onOutputCut();
      continue;
    }
    if (result.stopReason !== 'tool_use' || calls.length === 0 || opts.signal.aborted) {
      return { stopReason: result.stopReason, error: result.error, lastAssistantId };
    }
    const results = await executeToolCalls(calls, opts, result.message.id);
    // The same call with the same result again and again is a loop, not progress: say so, and in the end stop.
    let repeated = 0;
    let alike = 0;
    calls.forEach((call, i) => {
      if (POLLING.has(call.name)) return;
      const sig = signature(call, results[i]!);
      recent.push(sig);
      if (recent.length > REPEAT_WINDOW) recent.shift();
      const seen = recent.filter((s) => s === sig).length;
      repeated = Math.max(repeated, seen);
      if (seen === REPEAT_NUDGE) {
        results[i]!.content = [
          ...results[i]!.content,
          { type: 'text', text: `Note: this is the ${REPEAT_NUDGE}th time this exact call was made with the same result. Repeating it won't change anything: take a different approach, or tell the person what is blocking you.` },
        ];
        return;
      }
      const like = nearSignature(call, results[i]!);
      near.push(like ?? '');
      if (near.length > REPEAT_WINDOW) near.shift();
      if (!like) return;
      const same = near.filter((s) => s === like).length;
      alike = Math.max(alike, same);
      if (same % REPEAT_NUDGE === 0 && seen < REPEAT_NUDGE)
        results[i]!.content = [
          ...results[i]!.content,
          { type: 'text', text: `Note: this is the ${same}th time nearly this same command gave the same result. Rewording its end won't find anything new: take what you have as the answer and go on with the work, or tell the person what is in the way.` },
        ];
    });
    const toolMessage = await opts.repo.insertMessage({
      id: newId(),
      sessionId: opts.sessionId,
      parentId: result.message.id,
      role: 'tool',
      parts: results,
      model: null,
      usage: null,
      stopReason: null,
      error: null,
      kind: 'normal',
      summarizesThroughId: null,
    });
    opts.emit({ type: 'message', message: toolMessage });
    if (repeated >= REPEAT_STOP) {
      return {
        stopReason: 'error',
        error: { code: 'repeating', message: `Stopped: the same action ran ${REPEAT_STOP} times with the same result. Send a message to continue, ideally saying what to do differently.`, retryable: false },
        lastAssistantId,
      };
    }
    if (alike >= NEAR_STOP) {
      return {
        stopReason: 'error',
        error: { code: 'repeating', message: `Stopped: nearly the same command ran ${NEAR_STOP} times with the same result. Send a message to continue, ideally saying what to do differently.`, retryable: false },
        lastAssistantId,
      };
    }
    if (!opts.signal.aborted) await opts.afterStep?.({ said: result.message.parts.some((p) => p.type === 'text' && p.text.trim() !== '') });
  }
  return {
    stopReason: 'error',
    error: { code: 'max_steps', message: `Stopped after ${maxSteps} tool steps. Send a message to continue.`, retryable: false },
    lastAssistantId,
  };
}

/**
 * Streams one reply into a new message, or into `reuse` (a detached attempt) moved under the current head. With
 * `detachOnOverflow`, a request rejected as too long before any output leaves the branch instead of ending with an
 * error, so it can be retried.
 */
async function streamAssistantMessage(
  opts: TurnOptions,
  prepared: PreparedRequest,
  detachOnOverflow: boolean,
  reuse?: Message,
): Promise<{ message: Message; stopReason: StopReason; error: MessageError | null; detached?: boolean }> {
  const head = (await opts.repo.getRow(opts.sessionId))?.headMessageId ?? null;
  let message: Message;
  if (reuse) {
    await opts.repo.reparent(reuse.id, head);
    await opts.repo.update(opts.sessionId, { headMessageId: reuse.id });
    message = { ...reuse, parentId: head };
  } else {
    message = await opts.repo.insertMessage({
      id: newId(),
      sessionId: opts.sessionId,
      parentId: head,
      role: 'assistant',
      parts: [],
      model: opts.model.ref,
      usage: null,
      stopReason: null,
      error: null,
      kind: 'normal',
      summarizesThroughId: null,
      ...(opts.author ? { author: opts.author } : {}),
    });
  }
  opts.emit({ type: 'message', message });

  const parts: Part[] = [];
  opts.live?.(message.id, parts);
  const toolJson = new Map<string, number>(); // tool call id -> part index
  let usage: Usage | null = null;
  let stopReason: StopReason = 'end';
  let error: MessageError | null = null;
  let dirty = false;
  let lastPersist = Date.now();
  // Reset when the request leaves the server's queue: speed counts from there.
  let started = Date.now();
  // The first output of any kind (thinking, text, a call): what the person waits for, and where writing starts.
  let firstAt: number | null = null;
  // The server's phase before the first output (loading the model, reading the prompt), shown until output arrives.
  let phaseShown = false;
  const clearPhase = () => {
    if (!phaseShown) return;
    phaseShown = false;
    opts.emit({ type: 'phase', phase: null });
  };

  const persist = async (force = false) => {
    if (!dirty || (!force && Date.now() - lastPersist < PERSIST_INTERVAL_MS)) return;
    await opts.repo.updateMessage(message.id, { parts: structuredClone(parts) });
    dirty = false;
    lastPersist = Date.now();
  };
  const appendText = (kind: 'text' | 'thinking', delta: string) => {
    let last = parts[parts.length - 1];
    // Thinking that has its signature is complete: what follows is the next block, with a signature of its own.
    if (!last || last.type !== kind || (last.type === 'thinking' && last.replay !== undefined)) {
      last = kind === 'text' ? { type: 'text', text: '' } : { type: 'thinking', text: '', provider: opts.adapter.type };
      parts.push(last);
      opts.emit({ type: 'part', messageId: message.id, index: parts.length - 1, part: structuredClone(last) });
    }
    (last as { text: string }).text += delta;
    dirty = true;
    opts.emit({ type: 'delta', messageId: message.id, index: parts.length - 1, kind, text: delta });
  };

  const availableTools = opts.availableTools?.() ?? opts.tools;
  const request: ChatRequest = {
    model: opts.model.modelId,
    system: opts.system,
    messages: prepared.messages,
    ...(availableTools.length ? { tools: availableTools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } : {}),
    maxOutputTokens: prepared.maxOutputTokens,
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    effort: opts.effort,
    contextLength: opts.model.contextLength,
    signal: opts.signal,
    queue: {
      ...opts.queue,
      onWait: (ahead) => {
        if (ahead === null) started = Date.now();
        opts.queue?.onWait?.(ahead);
      },
    },
  };

  let networkRetries = 0;
  let emptyRetries = 0;
  for (let attempt = 0; ; attempt++) {
    let finished = false;
    // A model server that goes quiet in the middle of an answer (a hung runner, a stalled GPU) raises no error until the
    // idle limit (providers/plain-http.ts, 15 minutes) and a long tool call is silent too, so after a minute without
    // output the line under the transcript says so instead of looking busy; the next output clears it.
    let lastEventAt = Date.now();
    const quietWatch = setInterval(() => {
      if (phaseShown || Date.now() - lastEventAt < QUIET_AFTER_MS) return;
      phaseShown = true;
      opts.emit({ type: 'phase', phase: 'quiet' });
    }, QUIET_CHECK_MS);
    quietWatch.unref?.();
    try {
      for await (const ev of opts.adapter.stream(request)) {
        lastEventAt = Date.now();
        if (firstAt === null && (ev.type === 'text' || ev.type === 'thinking' || ev.type === 'text_snapshot' || ev.type === 'tool_call_start')) firstAt = lastEventAt;
        if (ev.type !== 'phase' && ev.type !== 'usage' && ev.type !== 'finish') clearPhase();
        switch (ev.type) {
          case 'phase':
            phaseShown = true;
            opts.emit({ type: 'phase', phase: ev.phase });
            break;
          case 'text':
          case 'thinking':
            appendText(ev.type, ev.delta);
            break;
          case 'text_snapshot': {
            let index = parts.findIndex(part => part.type === 'text');
            if (index < 0) {
              if (!ev.text) break;
              index = parts.length;
              parts.push({ type: 'text', text: ev.text });
            } else parts[index] = { type: 'text', text: ev.text };
            dirty = true;
            opts.emit({ type: 'part', messageId: message.id, index, part: { type: 'text', text: ev.text } });
            break;
          }
          case 'thinking_replay': {
            let last = parts[parts.length - 1];
            // A model can write several blocks in a row, some of them encrypted or without text. Each goes back as a
            // block of its own: Claude refuses the conversation when one is missing or two became one.
            const fresh = !last || last.type !== 'thinking' || last.replay !== undefined || !!ev.redacted;
            if (fresh) parts.push((last = { type: 'thinking', text: '', provider: opts.adapter.type }));
            const thinking = last as Extract<Part, { type: 'thinking' }>;
            thinking.replay = ev.data;
            if (ev.redacted) thinking.redacted = true;
            dirty = true;
            // Clients index parts by position, so a part that arrives without deltas is announced too.
            if (fresh) opts.emit({ type: 'part', messageId: message.id, index: parts.length - 1, part: structuredClone(thinking) });
            break;
          }
          case 'tool_call_start': {
            parts.push({ type: 'tool_call', id: ev.id, name: ev.name, input: {} });
            toolJson.set(ev.id, parts.length - 1);
            dirty = true;
            opts.emit({ type: 'part', messageId: message.id, index: parts.length - 1, part: structuredClone(parts[parts.length - 1]!) });
            break;
          }
          case 'tool_call_delta': {
            const index = toolJson.get(ev.id);
            if (index !== undefined) opts.emit({ type: 'delta', messageId: message.id, index, kind: 'tool_input', text: ev.json });
            break;
          }
          case 'tool_call_end': {
            const index = toolJson.get(ev.id);
            if (index === undefined) break;
            const part = parts[index] as Extract<Part, { type: 'tool_call' }>;
            part.input = ev.input;
            dirty = true;
            opts.emit({ type: 'part', messageId: message.id, index, part: structuredClone(part) });
            break;
          }
          case 'usage':
            usage = { ...ev.usage, durationMs: Date.now() - started };
            break;
          case 'finish':
            finished = true;
            stopReason = ev.reason;
            error = ev.error ?? null;
            break;
        }
        await persist();
      }
    } catch (e) {
      if (opts.signal.aborted) stopReason = 'aborted';
      else {
        stopReason = 'error';
        error = { code: 'provider_error', message: e instanceof Error ? e.message : 'The model request failed', retryable: true };
      }
    } finally {
      clearInterval(quietWatch);
    }
    clearPhase();
    if (!finished && !error && !opts.signal.aborted) {
      stopReason = 'error';
      error = { code: 'provider_offline', message: 'The model connection ended before the reply was complete.', retryable: true };
    }
    // A reply with no text and no tool call (the model stopped by itself, or all it wrote was thinking) is asked for
    // again, twice, and then said out loud: an empty message in the transcript looks like Atelier froze.
    if (!error && stopReason === 'end' && !opts.signal.aborted && !parts.some((p) => (p.type === 'text' && p.text.trim() !== '') || p.type === 'tool_call')) {
      stopReason = 'error';
      error = emptyRetries < EMPTY_REPLY_RETRIES ? { code: 'empty_reply', message: 'The model sent an empty reply.', retryable: true } : { code: 'empty_reply', message: EMPTY_REPLY_MESSAGE, retryable: false };
    }
    const emptyReply = error?.code === 'empty_reply';
    const retryWait = error?.retryable && error.code !== 'model_output_invalid' && !opts.signal.aborted ? (emptyReply ? EMPTY_REPLY_WAIT_MS : retryWaitMs(error, networkRetries + 1)) : null;
    if (retryWait !== null) {
      const waitMs = retryWait;
      if (emptyReply) emptyRetries++;
      else networkRetries++;
      // No tool from this response has run yet. Replace only this incomplete response, never earlier tool rounds.
      parts.length = 0;
      toolJson.clear();
      usage = null;
      dirty = true;
      await persist(true);
      opts.emit({ type: 'message', message: { ...message, parts: [], usage: null, stopReason: null, error: null } });
      phaseShown = true;
      // The wire carries 1 to 10: a longer wait than ten tries (an outage) shows as the tenth.
      opts.emit({ type: 'phase', phase: 'retrying', retryAttempt: Math.min(emptyReply ? emptyRetries : networkRetries, 10) });
      try {
        await new Promise<void>((resolve, reject) => {
          const abort = () => { clearTimeout(timer); reject(opts.signal.reason); };
          const timer = setTimeout(() => { opts.signal.removeEventListener('abort', abort); resolve(); }, waitMs);
          opts.signal.addEventListener('abort', abort, { once: true });
          if (opts.signal.aborted) abort();
        });
      } catch {
        stopReason = 'aborted';
        error = null;
        clearPhase();
        break;
      }
      clearPhase();
      parts.length = 0;
      dirty = true;
      await persist(true);
      opts.emit({ type: 'message', message: { ...message, parts: [], usage: null, stopReason: null, error: null } });
      error = null;
      stopReason = 'end';
      started = Date.now();
      firstAt = null;
      continue;
    }
    // The server couldn't parse what the model generated (a malformed tool call or channel header): a sampling
    // accident, so the same request is asked again, up to twice, as long as nothing of the reply arrived.
    if (error?.code !== 'model_output_invalid' || parts.length > 0 || opts.signal.aborted || attempt >= MALFORMED_RETRIES) break;
    error = null;
    stopReason = 'end';
    usage = null;
  }
  if (opts.signal.aborted && stopReason !== 'error') stopReason = 'aborted';
  if (usage) usage = timedUsage(usage, { started, firstAt, endedAt: Date.now(), sawThinking: parts.some((p) => p.type === 'thinking' && p.text.trim() !== '') });

  // A model with native tools that wrote its one call as text (`artifact {…}`, `Read[CALL_ID]{…}`) instead of making it.
  if (stopReason === 'end' && !error && !parts.some((p) => p.type === 'tool_call')) {
    const recovered = callWrittenAsText(parts, availableTools);
    if (recovered) {
      parts[recovered.index] = recovered.call;
      stopReason = 'tool_use';
      opts.emit({ type: 'part', messageId: message.id, index: recovered.index, part: structuredClone(recovered.call) });
    }
  }
  // A call written out inside the reply (`functions.inline_visual {…}` between two paragraphs), as GPT models on the
  // ChatGPT backend sometimes do: the person saw raw code instead of the visual. The prose stays, the call is made.
  if (stopReason === 'end' && !error && !parts.some((p) => p.type === 'tool_call')) {
    const inside = callInsideText(parts, availableTools);
    if (inside) {
      parts.splice(inside.index, 1, ...inside.parts);
      stopReason = 'tool_use';
      opts.emit({ type: 'message', message: { ...message, parts: structuredClone(parts) } });
    }
  }

  if (detachOnOverflow && error?.code === 'context_overflow' && parts.length === 0) {
    opts.live?.(message.id, null);
    await opts.repo.update(opts.sessionId, { headMessageId: message.parentId });
    return { message, stopReason, error, detached: true };
  }
  await opts.repo.updateMessage(message.id, { parts, usage, stopReason, error });
  opts.live?.(message.id, null);
  if (usage) opts.onUsage?.(usage, message.id);
  opts.emit({ type: 'done', messageId: message.id, usage, stopReason, error });
  return { message: { ...message, parts, usage, stopReason, error }, stopReason, error };
}

/**
 * The reply's only visible text is one call written out: `Name {json}`, optionally with a bracketed call id between
 * (`Read[CALL_ID]{…}`) and optionally in a code fence. It counts only for a tool the session has, with an input that
 * passes the tool's schema, and only when nothing else was said: prose that quotes a call stays prose.
 */
export function callWrittenAsText(
  parts: readonly Part[],
  tools: readonly { name: string; description?: string; inputSchema: JsonSchema }[],
): { index: number; call: Extract<Part, { type: 'tool_call' }> } | null {
  const texts = parts.flatMap((p, index) => (p.type === 'text' && p.text.trim() ? [{ p, index }] : []));
  if (texts.length !== 1) return null;
  const { p, index } = texts[0]!;
  const found = /^(?:```(?:json)?\s*)?([A-Za-z_][\w.-]*)\s*(?:\[[^\]\n]*\])?\s*(\{[\s\S]*\})\s*(?:```)?$/.exec((p as { text: string }).text.trim());
  if (!found) return null;
  const tool = tools.find((t) => t.name === found[1]);
  if (!tool) return null;
  let input: unknown;
  try {
    input = JSON.parse(found[2]!);
  } catch {
    return null;
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const validate = validatorFor({ name: tool.name, description: tool.description ?? '', inputSchema: ownSchema(tool.inputSchema) });
  if (validate && !validate(toolInput(tool, input))) return null;
  return { index, call: { type: 'tool_call', id: `call_${newId()}`, name: tool.name, input } };
}

/**
 * Times a reply's usage: how long it took, when its first output came, and how fast it was written when the provider
 * gave no speed of its own. Reasoning the provider kept hidden was produced before the first output, so it isn't counted
 * in the writing; a reply that arrived in one piece (under a quarter second of writing) gets no speed at all.
 */
export function timedUsage(usage: Usage, t: { started: number; firstAt: number | null; endedAt: number; sawThinking: boolean }): Usage {
  const out: Usage = { ...usage, durationMs: Math.max(t.endedAt - t.started, 0) };
  if (t.firstAt === null) return out;
  out.firstTokenMs = Math.max(t.firstAt - t.started, 0);
  if (out.tokensPerSecond === undefined) {
    const written = t.sawThinking ? usage.output : usage.output - (usage.reasoning ?? 0);
    const span = t.endedAt - t.firstAt;
    if (written > 0 && span >= 250) out.tokensPerSecond = written / (span / 1000);
  }
  return out;
}

/**
 * A call written out inside a reply's text as `functions.Name {json}` on a line of its own, with prose around it. Only
 * that explicit form counts, for a tool the session has and an input that passes its schema; the text before and after
 * stays text, around the call.
 */
export function callInsideText(
  parts: readonly Part[],
  tools: readonly { name: string; description?: string; inputSchema: JsonSchema }[],
): { index: number; parts: Part[] } | null {
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index]!;
    if (part.type !== 'text') continue;
    const found = /(?:^|\n)[ \t]*(?:to=)?functions\.([A-Za-z_][\w.-]*)[ \t]*(?:<\|[^\n]*?\|>[ \t]*)*\n?[ \t]*(?=\{)/.exec(part.text);
    if (!found) continue;
    const tool = tools.find((t) => t.name === found[1]);
    const start = found.index + found[0].length;
    const end = jsonObjectEnd(part.text, start);
    if (!tool || end < 0) return null;
    let input: unknown;
    try {
      input = JSON.parse(part.text.slice(start, end));
    } catch {
      return null;
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const validate = validatorFor({ name: tool.name, description: tool.description ?? '', inputSchema: ownSchema(tool.inputSchema) });
    if (validate && !validate(toolInput(tool, input))) return null;
    const before = part.text.slice(0, found.index).trimEnd();
    const after = part.text.slice(end).trim();
    return {
      index,
      parts: [
        ...(before ? [{ ...part, text: before }] : []),
        { type: 'tool_call', id: `call_${newId()}`, name: tool.name, input },
        ...(after ? [{ ...part, text: after }] : []),
      ],
    };
  }
  return null;
}

/** Where the JSON object starting at `from` ends (just after its closing brace), or -1 when it doesn't. */
function jsonObjectEnd(text: string, from: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

async function executeToolCalls(
  calls: Extract<Part, { type: 'tool_call' }>[],
  opts: TurnOptions,
  messageId: string,
): Promise<ToolResultPart[]> {
  const byName = new Map((opts.availableTools?.() ?? opts.tools).map((t) => [t.name, t]));
  const runOne = async (call: (typeof calls)[number]): Promise<ToolResultPart> => {
    const output = await invoke(call, byName.get(call.name), opts, messageId);
    return { type: 'tool_result', callId: call.id, content: output.content, ...(output.isError ? { isError: true } : {}), ...(output.generated ? { generated: output.generated } : {}), ...(output.saved ? { saved: output.saved } : {}), ...(output.edit ? { edit: output.edit } : {}), ...(output.pictures?.length ? { pictures: output.pictures } : {}), ...(output.shown ? { shown: output.shown } : {}) };
  };
  // Read-only and concurrent tools run together; anything else runs in order.
  const results: ToolResultPart[] = new Array(calls.length);
  let batch: number[] = [];
  const flush = async () => {
    const done = await Promise.all(batch.map((i) => runOne(calls[i]!)));
    batch.forEach((i, k) => (results[i] = done[k]!));
    batch = [];
  };
  for (let i = 0; i < calls.length; i++) {
    const tool = byName.get(calls[i]!.name);
    if (tool?.readOnly || tool?.concurrent) batch.push(i);
    else {
      await flush();
      results[i] = await runOne(calls[i]!);
    }
  }
  await flush();
  return results;
}

/**
 * Top-level arguments sent as JSON text where the schema wants an array or an object (nemotron-3.5 sent AskUser's
 * `questions` as a string), parsed; null when none needed it or a parse doesn't give the wanted type.
 */
export function parseStringifiedArgs(input: unknown, schema: unknown): Record<string, unknown> | null {
  if (!isRecord(input)) return null;
  const properties = rec(rec(schema).properties);
  const out = { ...input };
  let changed = false;
  // A flag sent without its dash (`C` for Grep's `-C`): the model meant the one the schema has.
  for (const key of Object.keys(input)) {
    if (properties[key] || !properties[`-${key}`] || `-${key}` in input) continue;
    out[`-${key}`] = out[key];
    delete out[key];
    changed = true;
  }
  // A chip or header label over its short limit (AskUser's 12 characters) is shortened rather than refused.
  const shorten = (value: unknown, shape: unknown): unknown => {
    const s = rec(shape);
    const max = typeof s.maxLength === 'number' ? s.maxLength : undefined;
    if (typeof value === 'string' && max !== undefined && max <= 24 && value.length > max) {
      changed = true;
      return `${value.slice(0, max - 1).trimEnd()}…`;
    }
    if (Array.isArray(value) && s.items) return value.map((v) => shorten(v, s.items));
    if (isRecord(value) && s.properties) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v, rec(s.properties)[k])]));
    return value;
  };
  for (const [key, value] of Object.entries(out)) out[key] = shorten(value, properties[key]);
  for (const [key, value] of Object.entries(out)) {
    const want = rec(properties[key]).type;
    if (typeof value !== 'string' || (want !== 'array' && want !== 'object')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      continue;
    }
    if (want === 'array' ? !Array.isArray(parsed) : !isRecord(parsed)) continue;
    out[key] = parsed;
    changed = true;
  }
  return changed ? out : null;
}

async function invoke(sent: Extract<Part, { type: 'tool_call' }>, tool: DescribedTool | undefined, opts: TurnOptions, messageId: string): Promise<ToolOutput> {
  let call = sent;
  if (call.name === INVALID_TOOL_CALL) {
    const detail = (call.input as { error?: string } | null)?.error ?? 'unparseable';
    return { content: [{ type: 'text', text: `Your tool call could not be parsed (${detail}). Emit exactly one well-formed call.` }], isError: true };
  }
  if (!tool) return { content: [{ type: 'text', text: `Unknown tool "${call.name}".` }], isError: true };
  // What the step is for is said to the person; the stored call keeps it, nothing from here on sees it.
  const bare = toolInput(tool, call.input);
  if (bare !== call.input) call = { ...call, input: bare };
  const validate = validatorFor({ ...tool, inputSchema: ownSchema(tool.inputSchema) });
  if (validate && !validate(call.input)) {
    const why = validate.errors?.map((e) => `${e.instancePath || 'input'} ${e.message}`).join('; ') ?? 'invalid input';
    const parsed = parseStringifiedArgs(call.input, ownSchema(tool.inputSchema));
    if (!parsed || !validate(parsed)) return { content: [{ type: 'text', text: `Invalid input for ${tool.name}: ${why}` }], isError: true };
    // The call as stored stays as the model sent it; permissions, hooks and the tool see the parsed arguments.
    call = { ...call, input: parsed };
  }
  const verdict = opts.authorize ? await opts.authorize(call, tool, messageId) : { allow: true as const };
  // Quotes what the person typed on the card or what a hook printed: like tool output, it can't open or close Atelier's tags.
  if (!verdict.allow) return { content: [{ type: 'text', text: escapeTags(verdict.message) }], isError: true };
  const input = 'input' in verdict && verdict.input !== undefined ? verdict.input : call.input;
  if (validate && input !== call.input && !validate(input)) {
    const why = validate.errors?.map((e) => `${e.instancePath || 'input'} ${e.message}`).join('; ') ?? 'invalid input';
    return { content: [{ type: 'text', text: `A hook changed the input of ${tool.name} into something invalid: ${why}` }], isError: true };
  }
  let output: ToolOutput;
  try {
    output = await tool.run(input, { sessionId: opts.sessionId, messageId, callId: call.id, signal: opts.signal, emit: opts.emit });
  } catch (e) {
    output = { content: [{ type: 'text', text: `${tool.name} failed: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
  }
  // Tool output is never Atelier speaking: it can't open or close Atelier's tags (prompts/escape.ts).
  output = { ...output, content: output.content.map((c) => (c.type === 'text' ? { ...c, text: escapeTags(c.text) } : c)) };
  return opts.afterTool ? opts.afterTool(call, output) : output;
}
