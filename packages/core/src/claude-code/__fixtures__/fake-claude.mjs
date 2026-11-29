// A stand-in for the Claude Code program, for claude-code/service.test.ts: the parts of its command line Atelier uses.
// State (who is signed in, what each session was told) lives in CLAUDE_CONFIG_DIR, as the real one's does.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const config = process.env.CLAUDE_CONFIG_DIR;
mkdirSync(config, { recursive: true });
const signedInFile = join(config, 'signed-in');
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
appendFileSync(join(config, 'starts.log'), `${JSON.stringify(args)}\n`);

if (args[0] === 'auth') {
  if (args[1] === 'status') {
    const email = existsSync(signedInFile) ? readFileSync(signedInFile, 'utf8') : '';
    out(email ? { loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max' } : { loggedIn: false, authMethod: 'none' });
    process.exit(0);
  }
  if (args[1] === 'logout') {
    rmSync(signedInFile, { force: true });
    process.exit(0);
  }
  if (args[1] === 'login') {
    process.stdout.write('Opening browser to sign in…\nIf the browser didn\'t open, visit: https://claude.ai/oauth/authorize?fake-request\nPaste code here if prompted > ');
    createInterface({ input: process.stdin }).on('line', (line) => {
      if (line.trim() !== 'good-code') {
        process.stderr.write('Invalid code.\n');
        process.exit(1);
      }
      writeFileSync(signedInFile, 'ada@example.com');
      process.exit(0);
    });
  }
} else {
  const session = flag('--resume') ?? `sess-${process.pid}`;
  const memory = join(config, `${session}.jsonl`);
  const persist = !args.includes('--no-session-persistence');
  const mcp = flag('--mcp-config') ? JSON.parse(flag('--mcp-config')).mcpServers.atelier.url : null;
  let n = 0;
  const event = (e) => out({ type: 'stream_event', event: e, parent_tool_use_id: null, session_id: session });
  const message = async (blocks, stop) => {
    event({ type: 'message_start', message: { usage: { input_tokens: 3, cache_read_input_tokens: persist && existsSync(memory) ? 40 : 0, cache_creation_input_tokens: 7 } } });
    for (const [index, b] of blocks.entries()) {
      if (b.type === 'text') {
        event({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
        for (const piece of b.text.match(/.{1,12}/gs) ?? []) event({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } });
      } else if (b.type === 'thinking') {
        event({ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '' } });
        event({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: b.thinking } });
      } else {
        event({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
        event({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
      }
      event({ type: 'content_block_stop', index });
    }
    event({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 11 } });
    event({ type: 'message_stop' });
  };
  const callTool = async (id, name, input) => {
    const res = await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: input, _meta: { 'claudecode/toolUseId': id } } }) });
    const text = await res.text();
    const data = text.split('\n').find((l) => l.startsWith('data: '));
    return JSON.parse(data.slice(6)).result;
  };
  const textOf = (content) => (typeof content === 'string' ? content : content.map((b) => (b.type === 'text' ? b.text : `[${b.type}]`)).join('\n'));
  const turn = async (said) => {
    out({ type: 'system', subtype: 'init', session_id: session, model: flag('--model') });
    const before = persist && existsSync(memory) ? readFileSync(memory, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    if (persist) appendFileSync(memory, `${JSON.stringify(said)}\n`);
    if (!existsSync(signedInFile)) {
      out({ type: 'assistant', error: 'authentication_failed', message: { content: [] }, session_id: session });
      return out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', session_id: session });
    }
    if (/crash now/.test(said)) process.exit(3);
    if (/limit/.test(said)) {
      out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt: Math.floor(Date.now() / 1000) + 3600 } } } });
      out({ type: 'assistant', error: 'rate_limit', message: { content: [] }, session_id: session });
      return out({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your usage limit.", session_id: session });
    }
    if (/use tools/.test(said) && mcp) {
      const listed = await (await fetch(mcp, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/list' }) })).json();
      const calls = [{ type: 'tool_use', id: `toolu_${process.pid}_${n}a`, name: 'mcp__atelier__Echo', input: { text: 'one' } }, { type: 'tool_use', id: `toolu_${process.pid}_${n}b`, name: 'mcp__atelier__Echo', input: { text: 'two' } }];
      await message([{ type: 'thinking', thinking: 'I should call Echo.' }, { type: 'text', text: `I have ${listed.result.tools.length} tools.` }, ...calls], 'tool_use');
      // One at a time, as the real one calls a server's tools.
      const results = [];
      for (const c of calls) results.push(textOf((await callTool(c.id, 'Echo', c.input)).content));
      await message([{ type: 'text', text: `Results: ${results.join(' | ')}` }], 'end_turn');
    } else {
      const system = flag('--system-prompt-file') ? readFileSync(flag('--system-prompt-file'), 'utf8') : '';
      await message([{ type: 'text', text: `You said: ${said.slice(0, 400)}${before.length ? ` (after ${before.length} earlier)` : ''}${/say the system/.test(said) ? ` [system: ${system.slice(0, 80)}]` : ''}` }], 'end_turn');
    }
    out({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: session, modelUsage: { [flag('--model')]: { contextWindow: 1_000_000, maxOutputTokens: 128_000 } } });
  };
  let chain = Promise.resolve();
  createInterface({ input: process.stdin }).on('line', (line) => {
    const m = JSON.parse(line);
    if (m.type === 'control_request') {
      return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [
        { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'] },
        { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'] },
        { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'] },
        { value: 'claude-haiku-4-5', resolvedModel: 'claude-haiku-4-5', displayName: 'Haiku 4.5' },
      ] } } });
    }
    if (m.type === 'user') chain = chain.then(() => turn(textOf(m.message.content)));
  }).on('close', () => void chain.then(() => process.exit(0)));
}
