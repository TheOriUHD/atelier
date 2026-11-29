import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Message, Part } from '@atelier/protocol';
import type { ChatRequest, StreamEvent, ToolDef } from '../providers/types.ts';
import { platformPackage } from './binary.ts';
import { ClaudeCode, transcript } from './service.ts';

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-claude.mjs', import.meta.url));
let dir: string;
let service: ClaudeCode;
const make = (opts: { desktop?: boolean; idleMs?: number } = {}) =>
  new ClaudeCode({
    dir,
    fetch,
    env: { ...process.env, ATELIER_CLAUDE_CODE_BIN: 'claude' },
    desktop: opts.desktop ?? true,
    readBlob: async () => new Uint8Array([1, 2, 3]),
    idleMs: opts.idleMs ?? 60_000,
    // The stand-in, whatever program is asked for.
    spawn: (_command, args, options) => spawn(process.execPath, [FAKE, ...args], { ...options, env: options.env as NodeJS.ProcessEnv }),
  });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atelier-claude-code-'));
  service = make();
});
afterEach(() => {
  service.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
});

let n = 0;
const message = (role: Message['role'], parts: Part[]): Message => ({ id: `m${++n}`, sessionId: 's', parentId: null, role, parts, model: null, usage: null, stopReason: null, error: null, kind: 'normal', summarizesThroughId: null }) as Message;
const person = (text: string) => message('user', [{ type: 'text', text }]);
const echo: ToolDef = { name: 'Echo', description: 'Says it back.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } };
const request = (messages: Message[], extra: Partial<ChatRequest> = {}): ChatRequest => ({ model: 'claude-haiku-5-5', system: [{ text: 'Be terse.' }], messages, tools: [echo], maxOutputTokens: 1000, signal: new AbortController().signal, ...extra });
const starts = (user: string | null = null) =>
  readFileSync(join(dir, 'people', service.scopeName(user), 'starts.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[]).filter((a) => a[0] === '-p' && a.includes('--model'));

async function reply(req: ChatRequest, user: string | null = null) {
  const events: StreamEvent[] = [];
  for await (const e of service.stream(user, req)) events.push(e);
  const text = events.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('');
  const calls = events.flatMap((e) => (e.type === 'tool_call_end' ? [{ id: e.id, input: e.input, name: (events.find((s) => s.type === 'tool_call_start' && s.id === e.id) as { name: string }).name }] : []));
  const finish = events.at(-1) as Extract<StreamEvent, { type: 'finish' }>;
  const parts: Part[] = [...(text ? [{ type: 'text' as const, text }] : []), ...calls.map((c) => ({ type: 'tool_call', id: c.id, name: c.name, input: c.input }) as Part)];
  return { events, text, calls, finish, message: message('assistant', parts) };
}
const result = (callId: string, text: string) => message('tool', [{ type: 'tool_result', callId, content: [{ type: 'text', text }] } as Part]);
async function signIn(user: string | null = null) {
  const started = await service.signIn(user);
  expect(started.signingIn?.url).toBe('https://claude.ai/oauth/authorize?fake-request');
  service.submitCode(user, 'good-code');
  await expect.poll(async () => (await service.status(user, true)).signedIn).toBe(true);
}

describe('Claude Plan: Claude Code as a provider', () => {
  it('signs in through the program’s own sign-in: its page, and the code that page shows', async () => {
    expect(await service.status(null)).toMatchObject({ installed: true, signedIn: false });
    const started = await service.signIn(null);
    expect(started).toMatchObject({ signedIn: false, signingIn: { url: 'https://claude.ai/oauth/authorize?fake-request' } });
    // A wrong code ends that sign-in with what the program said.
    service.submitCode(null, 'nope');
    await expect.poll(async () => (await service.status(null, true)).error).toBe('Invalid code.');
    await signIn();
    expect(await service.status(null, true)).toMatchObject({ signedIn: true, account: { email: 'ada@example.com', plan: 'max' } });
    await service.signOut(null);
    expect((await service.status(null, true)).signedIn).toBe(false);
  });

  it('on a server every person has a sign-in of their own; a desktop has one', async () => {
    service.close();
    service = make({ desktop: false });
    await signIn('ada');
    expect((await service.status('ada', true)).signedIn).toBe(true);
    expect((await service.status('ben', true)).signedIn).toBe(false);
    const out = await reply(request([person('hello')], { tools: [] }), 'ben');
    expect(out.finish).toMatchObject({ reason: 'error', error: { code: 'provider_auth', fix: 'settings/providers', retryable: false } });
    expect((await reply(request([person('hello')], { tools: [] }), 'ada')).text).toBe('You said: hello');
    expect(make({ desktop: true }).scopeName('ada')).toBe('local');
  });

  it('lists the models the program lists, once each', async () => {
    expect(await service.listModels(null)).toEqual([
      { id: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', effortLevels: ['low', 'medium', 'high'] },
      { id: 'claude-haiku-5-5', displayName: 'Claude Haiku 5.5', effortLevels: ['low', 'medium', 'high'] },
      { id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5', effortLevels: [] },
    ]);
  });

  it('runs a conversation in one session: tool calls go out to Atelier and their results back, the next message goes to the same process', async () => {
    await signIn();
    const history = [person('use tools please')];
    const first = await reply(request(history));
    expect(first.finish).toEqual({ type: 'finish', reason: 'tool_use' });
    // Atelier's tools under their own names, the thinking as thinking, and the reply's usage.
    expect(first.text).toBe('I have 1 tools.');
    expect(first.events.some((e) => e.type === 'thinking' && e.delta === 'I should call Echo.')).toBe(true);
    expect(first.calls.map((c) => [c.name, c.input])).toEqual([['Echo', { text: 'one' }], ['Echo', { text: 'two' }]]);
    expect(first.events.find((e) => e.type === 'usage')).toMatchObject({ type: 'usage', usage: { input: 3, output: 11, cacheWrite: 7 } });

    // Both results arrive with the next request, though the program asks for them one after the other; a note Atelier
    // adds meanwhile rides on the last result.
    history.push(first.message, result(first.calls[0]!.id, 'ONE'), result(first.calls[1]!.id, 'TWO'), message('user', [{ type: 'context', text: 'A note.' } as Part]));
    const second = await reply(request(history));
    expect(second.finish).toEqual({ type: 'finish', reason: 'end' });
    expect(second.text).toBe('Results: ONE | TWO\nA note.');

    history.push(second.message, person('and now?'));
    const third = await reply(request(history));
    expect(third.text).toBe('You said: and now? (after 1 earlier)');
    // One process did all of it.
    expect(starts()).toHaveLength(1);
    expect(starts()[0]).toEqual(expect.arrayContaining(['--tools', '', '--strict-mcp-config', '--setting-sources', '', '--allowedTools', 'mcp__atelier']));
    // What a reply reports about its model's window is kept for the model list.
    await expect.poll(async () => (await service.listModels(null)).find((m) => m.id === 'claude-haiku-5-5')).toMatchObject({ contextWindow: 1_000_000, maxOutput: 128_000 });
  });

  it('ends an idle process and resumes the program’s own session with the next message, also after a change of the prompt', async () => {
    service.close();
    service = make({ idleMs: 30 });
    await signIn();
    const history = [person('first')];
    const first = await reply(request(history));
    await new Promise((r) => setTimeout(r, 150));
    history.push(first.message, person('second'));
    expect((await reply(request(history))).text).toBe('You said: second (after 1 earlier)');
    const [one, two] = starts();
    expect(one).not.toContain('--resume');
    expect(two![two!.indexOf('--resume') + 1]).toMatch(/^sess-\d+$/);

    // Another system prompt (or model, or tools): a new process for the same session.
    history.push(message('assistant', [{ type: 'text', text: 'x' }]), person('say the system'));
    expect((await reply(request(history, { system: [{ text: 'Changed instructions.' }] }))).text).toContain('(after 2 earlier) [system: Changed instructions.');
    expect(starts()).toHaveLength(3);
    expect(starts()[2]).toContain('--resume');
  });

  it('tells a conversation the program has not seen in this form as a transcript, in a new session', async () => {
    await signIn();
    const earlier = [person('What is 2+2?'), message('assistant', [{ type: 'text', text: 'Four.' }, { type: 'tool_call', id: 't1', name: 'Echo', input: { text: 'hi' } } as Part]), result('t1', 'hi back'), message('assistant', [{ type: 'text', text: 'Done.' }])];
    const out = await reply(request([...earlier, person('And 3+3?')]));
    expect(out.text).toContain('You said: This conversation was already under way.');
    const told = transcript(earlier);
    expect(told).toContain('[person]\nWhat is 2+2?');
    expect(told).toContain('[you]\nFour.');
    expect(told).toContain('[you called Echo]\n{"text":"hi"}');
    expect(told).toContain('[result]\nhi back');
    expect(starts()[0]).not.toContain('--resume');
  });

  it('answers a request without tools in a process of its own that leaves nothing behind', async () => {
    await signIn();
    expect((await reply(request([person('title?')], { tools: [] }))).text).toBe('You said: title?');
    expect(starts()[0]).toContain('--no-session-persistence');
    expect(starts()[0]).not.toContain('--mcp-config');
  });

  it('says what went wrong: a usage limit is not retried, a program that ends mid-reply is', async () => {
    await signIn();
    const limited = await reply(request([person('limit')], { tools: [] }));
    expect(limited.finish).toMatchObject({ reason: 'error', error: { code: 'provider_quota', message: "You've hit your usage limit.", retryable: false } });
    expect(limited.finish.error!.retryAfterMs).toBeGreaterThan(3_000_000);
    expect(service.planUsage(null)).toMatchObject({ usedPercent: 100 });
    const crashed = await reply(request([person('crash now')]));
    expect(crashed.finish).toMatchObject({ reason: 'error', error: { code: 'provider_error', retryable: true } });
    expect(crashed.finish.error!.message).toContain('exit code 3');
  });

  it('stops with the request: the process ends and the tool call it waited on is let go', async () => {
    await signIn();
    const controller = new AbortController();
    const history = [person('use tools please')];
    const first = await reply(request(history, { signal: controller.signal }));
    expect(first.finish.reason).toBe('tool_use');
    history.push(first.message, result(first.calls[0]!.id, 'ONE'));
    // Only one of two results: not this run's continuation, so a new session is told the conversation.
    await reply(request(history));
    expect(starts()).toHaveLength(2);
    expect(starts()[1]).not.toContain('--resume');
    const stopping = new AbortController();
    const events: StreamEvent[] = [];
    const run = (async () => {
      for await (const e of service.stream(null, request([person('use tools please')], { signal: stopping.signal }))) events.push(e);
    })();
    await expect.poll(() => events.some((e) => e.type === 'finish')).toBe(true);
    stopping.abort();
    await run;
  });
});

describe('the program for a computer', () => {
  it('is the package Anthropic publishes for it', () => {
    expect(platformPackage('darwin', 'arm64', false)).toBe('@anthropic-ai/claude-code-darwin-arm64');
    expect(platformPackage('win32', 'x64', false)).toBe('@anthropic-ai/claude-code-win32-x64');
    expect(platformPackage('linux', 'x64', false)).toBe('@anthropic-ai/claude-code-linux-x64');
    expect(platformPackage('linux', 'arm64', true)).toBe('@anthropic-ai/claude-code-linux-arm64-musl');
    expect(platformPackage('freebsd', 'x64', false)).toBeNull();
    expect(platformPackage('linux', 'ia32', false)).toBeNull();
  });
});
