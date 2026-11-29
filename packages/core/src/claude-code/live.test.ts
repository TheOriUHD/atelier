/**
 * The real Claude Code, with a real sign-in: `ATELIER_LIVE_CLAUDE_CODE=1 ATELIER_CLAUDE_CODE_BIN=$(which claude)
 * ATELIER_CLAUDE_CODE_CONFIG_DIR=default pnpm vitest run packages/core/src/claude-code/live.test.ts`. Uses the
 * cheapest model and a handful of short requests.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Message, Part } from '@atelier/protocol';
import type { ChatRequest, StreamEvent, ToolDef } from '../providers/types.ts';
import { ClaudeCode } from './service.ts';

const live = process.env.ATELIER_LIVE_CLAUDE_CODE === '1';
const dir = mkdtempSync(join(tmpdir(), 'atelier-claude-code-live-'));
const service = new ClaudeCode({ dir, fetch, env: process.env, desktop: true, readBlob: async () => new Uint8Array(), idleMs: 60_000, log: (m) => console.log(m) });
afterAll(() => {
  service.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
});

let n = 0;
const message = (role: Message['role'], parts: Part[]): Message => ({ id: `m${++n}`, sessionId: 's', parentId: null, role, parts, model: null, usage: null, stopReason: null, error: null, kind: 'normal', summarizesThroughId: null }) as Message;
const person = (text: string) => message('user', [{ type: 'text', text }]);
const tools: ToolDef[] = [
  { name: 'Lookup', description: 'Looks up the secret word for a colour.', inputSchema: { type: 'object', properties: { colour: { type: 'string' } }, required: ['colour'], additionalProperties: false } },
  { name: 'Time', description: 'Returns the current time.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
];
const request = (model: string, messages: Message[], withTools = true): ChatRequest => ({ model, system: [{ text: 'You are a terse assistant inside a test. Follow instructions exactly.' }], messages, ...(withTools ? { tools } : {}), maxOutputTokens: 2000, signal: new AbortController().signal });

async function reply(req: ChatRequest) {
  const events: StreamEvent[] = [];
  for await (const e of service.stream(null, req)) events.push(e);
  const text = events.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('');
  const calls = events.flatMap((e) => (e.type === 'tool_call_end' ? [{ id: e.id, input: e.input, name: (events.find((s) => s.type === 'tool_call_start' && s.id === e.id) as { name: string }).name }] : []));
  const finish = events.find((e) => e.type === 'finish') as Extract<StreamEvent, { type: 'finish' }>;
  const usage = events.find((e) => e.type === 'usage') as Extract<StreamEvent, { type: 'usage' }> | undefined;
  const parts: Part[] = [...(text ? [{ type: 'text' as const, text }] : []), ...calls.map((c) => ({ type: 'tool_call' as const, id: c.id, name: c.name, input: c.input }) as Part)];
  return { text, calls, finish, usage, message: message('assistant', parts) };
}
const result = (callId: string, text: string) => message('tool', [{ type: 'tool_result', callId, content: [{ type: 'text', text }] } as Part]);

describe.skipIf(!live)('Claude Code, for real', () => {
  let model = '';

  it('lists its models without asking one', async () => {
    const models = await service.listModels(null);
    console.log(models.map((m) => `${m.id} (${m.displayName}; ${m.effortLevels.join('/')})`).join('\n'));
    expect(models.length).toBeGreaterThan(2);
    model = models.find((m) => /haiku-5/.test(m.id))?.id ?? models.find((m) => /haiku/.test(m.id))!.id;
    expect((await service.status(null)).signedIn).toBe(true);
  }, 60_000);

  it("answers, calls Atelier's tools, takes their results and goes on in the same conversation", async () => {
    const history = [person('Call Lookup for the colours red and blue (two calls), then tell me both secret words.')];
    const first = await reply(request(model, history));
    expect(first.finish.reason).toBe('tool_use');
    expect(first.calls.map((c) => c.name)).toEqual(['Lookup', 'Lookup']);
    expect(first.usage!.usage.output).toBeGreaterThan(0);
    history.push(first.message, result(first.calls[0]!.id, 'The secret word is PLUM.'), result(first.calls[1]!.id, 'The secret word is KIWI.'));
    const second = await reply(request(model, history));
    expect(second.finish.reason).toBe('end');
    expect(second.text).toMatch(/PLUM/);
    expect(second.text).toMatch(/KIWI/);

    // The person's next message goes to the same Claude Code session: it remembers without being told again.
    history.push(second.message, person('Which colour had the word that starts with K? One word.'));
    const third = await reply(request(model, history));
    expect(third.finish.reason).toBe('end');
    expect(third.text.toLowerCase()).toContain('blue');
    // The second request read its conversation from the cache, as a continued session does.
    expect(third.usage!.usage.cacheRead ?? 0).toBeGreaterThan(0);

    // A conversation Claude Code has not seen in this form (here: its ids changed, as after an edit) is told as a transcript.
    const retold = history.map((m) => ({ ...m, id: `x-${m.id}` }));
    retold.push(person('And which colour had PLUM? One word.'));
    const fourth = await reply(request(model, retold));
    expect(fourth.text.toLowerCase()).toContain('red');
  }, 180_000);

  it('answers a request without tools (a title, a summary) and leaves nothing running', async () => {
    const out = await reply(request(model, [person('Reply with exactly: OK')], false));
    expect(out.finish.reason).toBe('end');
    expect(out.text.trim()).toBe('OK');
  }, 60_000);

  it('stops when the request is cancelled', async () => {
    const controller = new AbortController();
    const events: StreamEvent[] = [];
    const req = { ...request(model, [person('Count from 1 to 400, one number per line.')], false), signal: controller.signal };
    for await (const e of service.stream(null, req)) {
      events.push(e);
      if (events.filter((x) => x.type === 'text').length === 3) controller.abort();
    }
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'aborted' });
  }, 60_000);
});

/**
 * The real download from the npm registry and the start of the real sign-in (nobody signs in: it is cancelled once the
 * page's address is printed). `ATELIER_LIVE_CLAUDE_CODE_INSTALL=1`; about 200 MB.
 */
describe.skipIf(process.env.ATELIER_LIVE_CLAUDE_CODE_INSTALL !== '1')('installing Claude Code, for real', () => {
  const home = mkdtempSync(join(tmpdir(), 'atelier-claude-code-install-'));
  // A server's way: no browser is opened, the address is shown.
  const fresh = new ClaudeCode({ dir: home, fetch, env: { ...process.env, ATELIER_CLAUDE_CODE_BIN: undefined, ATELIER_CLAUDE_CODE_CONFIG_DIR: undefined }, desktop: false, readBlob: async () => new Uint8Array() });
  afterAll(() => {
    fresh.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  });

  it('downloads the program as published, checks it, runs it, and starts its sign-in', async () => {
    expect((await fresh.status('ada')).installed).toBe(false);
    fresh.install();
    let seen: number | null | undefined;
    for (let i = 0; i < 600; i++) {
      const s = await fresh.status('ada');
      if (s.error) throw new Error(s.error);
      if (s.installed && s.installing === undefined) break;
      seen = s.installing ?? seen;
      await new Promise((r) => setTimeout(r, 500));
    }
    const status = await fresh.status('ada');
    console.log('installed', status.version, 'last progress seen', seen);
    expect(status.installed).toBe(true);
    expect(status.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(status.signedIn).toBe(false);

    // It runs: its own list of models, without a sign-in.
    const models = await fresh.listModels('ada');
    console.log('models', models.map((m) => m.id).join(', '));
    expect(models.some((m) => /^claude-/.test(m.id))).toBe(true);

    // Its sign-in prints the page to open and waits for the code; nobody signs in here.
    const signing = await fresh.signIn('ada');
    expect(signing.signingIn?.url).toMatch(/^https:\/\/claude\.(com|ai)\/.*oauth\/authorize\?/);
    fresh.cancelSignIn('ada');
    expect((await fresh.status('ada', true)).signingIn).toBeUndefined();

    // Without a sign-in a request says so, and where to fix it.
    const events: StreamEvent[] = [];
    for await (const e of fresh.stream('ada', request(models.find((m) => /haiku/.test(m.id))!.id, [person('Hi')], false))) events.push(e);
    const finish = events.at(-1) as Extract<StreamEvent, { type: 'finish' }>;
    console.log('unsigned request:', JSON.stringify(finish));
    expect(finish.reason).toBe('error');
    expect(finish.error?.code).toBe('provider_auth');
  }, 600_000);
});
