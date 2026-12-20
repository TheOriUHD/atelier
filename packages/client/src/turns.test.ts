import { describe, expect, it } from 'vitest';
import type { Message } from '@atelier/protocol';
import { groupTurns, offersKeepingFiles, turnItems } from './turns.ts';

const message = (id: string, role: Message['role'], parts: Message['parts']): Message => ({
  id,
  sessionId: 's',
  parentId: null,
  role,
  parts,
  model: null,
  usage: null,
  stopReason: null,
  error: null,
  kind: role === 'user' && parts.every((p) => p.type === 'context') ? 'context' : 'normal',
  summarizesThroughId: null,
  createdAt: 0,
});
const call = (id: string, name: string) => ({ type: 'tool_call' as const, id, name, input: {} });
const fromSubAgent = (id: string) =>
  message(id, 'user', [
    {
      type: 'context',
      text: 'A message from your sub-agent…',
      notice: {
        kind: 'message',
        from: { sessionId: 'c', title: 'Explore', relation: 'sub-agent', mode: 'code', taskId: 'agent:c' },
        text: 'Found it',
      },
    },
  ]);

describe('messages between agents in the transcript', () => {
  it('carry on the assistant’s turn as steps of its work, instead of splitting it', () => {
    const messages = [
      message('u', 'user', [{ type: 'text', text: 'Build it' }]),
      message('a1', 'assistant', [call('c1', 'SendMessage')]),
      message('t1', 'tool', [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'sent' }] }]),
      fromSubAgent('n1'),
      message('a2', 'assistant', [call('c2', 'Write')]),
      fromSubAgent('n2'),
      message('a3', 'assistant', [{ type: 'text', text: 'Done.' }]),
    ];
    const turns = groupTurns(messages);
    expect(turns.map((t) => t.kind)).toEqual(['user', 'assistant']);
    const items = turnItems(turns[1]!.kind === 'assistant' ? turns[1]!.messages : []);
    // One group of work: the message sent, the two received and the file written; then the reply.
    expect(items.map((i) => i.kind)).toEqual(['activity', 'text']);
    const steps = items[0]!.kind === 'activity' ? items[0]!.steps : [];
    expect(steps.map((s) => s.part.type)).toEqual(['tool_call', 'context', 'tool_call', 'context']);
  });

  it('leaves a person’s own message as a turn of its own', () => {
    const turns = groupTurns([
      message('a', 'assistant', [{ type: 'text', text: 'Hi' }]),
      message('u', 'user', [{ type: 'text', text: 'Thanks' }]),
    ]);
    expect(turns.map((t) => t.kind)).toEqual(['assistant', 'user']);
  });
});

describe('artifact calls', () => {
  const result = (callId: string, isError: boolean) => ({
    type: 'tool_result' as const,
    callId,
    content: [{ type: 'text' as const, text: isError ? 'Snow.png is a binary file' : 'Showing snow.html' }],
    ...(isError ? { isError } : {}),
  });

  it('get a card when they show something, and are a step of the run when they failed', () => {
    const items = turnItems([
      message('a1', 'assistant', [call('ok', 'artifact'), call('bad', 'artifact')]),
      message('t1', 'tool', [result('ok', false), result('bad', true)]),
    ]);
    expect(items.map((i) => i.kind)).toEqual(['artifact', 'activity']);
  });

  it('get a card while still running', () => {
    expect(turnItems([message('a1', 'assistant', [call('live', 'artifact')])]).map((i) => i.kind)).toEqual([
      'artifact',
    ]);
  });
});

describe('a turn a check sent back to work', () => {
  const report = (id: string, text: string, stopReason: Message['stopReason'] = 'end') => ({ ...message(id, 'assistant', [{ type: 'text', text }]), stopReason });
  const checked = (id: string) =>
    message(id, 'user', [{ type: 'context', text: 'You ended your turn, but…', notice: { kind: 'continued', reason: 'The cave still clips.' } }]);

  it('folds the reply that ended the turn into the check, so only the last report shows', () => {
    const messages = [
      message('u', 'user', [{ type: 'text', text: 'Build it' }]),
      message('a1', 'assistant', [{ type: 'text', text: 'Starting.' }, call('c1', 'Edit')]),
      message('r1', 'tool', [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'ok' }] }]),
      report('a2', 'Long report one'),
      checked('n1'),
      message('a3', 'assistant', [call('c2', 'Bash')]),
      message('r2', 'tool', [{ type: 'tool_result', callId: 'c2', content: [{ type: 'text', text: 'ok' }] }]),
      report('a4', 'Final report'),
    ];
    const turns = groupTurns(messages);
    expect(turns.map((t) => t.kind)).toEqual(['user', 'assistant']);
    const items = turnItems((turns[1] as Extract<(typeof turns)[number], { kind: 'assistant' }>).messages);
    expect(items.map((i) => i.kind)).toEqual(['text', 'activity', 'text']);
    expect(items.filter((i) => i.kind === 'text').map((i) => (i.kind === 'text' ? i.ref.part.text : ''))).toEqual(['Starting.', 'Final report']);
    const steps = (items[1] as Extract<(typeof items)[number], { kind: 'activity' }>).steps;
    const note = steps.find((s) => s.part.type === 'context')!;
    expect('report' in note && note.report).toBe('Long report one');
  });
});

describe('a note that sent the model on within the same reply', () => {
  it('keeps the reply as one turn and shows nothing for the note', () => {
    const turns = groupTurns([
      message('u', 'user', [{ type: 'text', text: 'Why is the sky blue?' }]),
      message('a1', 'assistant', [{ type: 'text', text: 'Try moving the Sun here:' }]),
      message('n', 'user', [{ type: 'context', text: 'Give what you announced.', notice: { kind: 'nudge' } }]),
      message('a2', 'assistant', [{ type: 'text', text: 'Here it is.' }]),
    ]);
    expect(turns.map((t) => t.kind)).toEqual(['user', 'assistant']);
    const items = turnItems((turns[1] as Extract<(typeof turns)[number], { kind: 'assistant' }>).messages);
    expect(items.map((i) => (i.kind === 'text' ? i.ref.part.text : i.kind))).toEqual(['Try moving the Sun here:', 'Here it is.']);
  });
});

describe('offering to keep a scratch session’s files', () => {
  const user = (id: string): Message => ({ id, sessionId: 's', parentId: null, role: 'user', parts: [{ type: 'text', text: 'go' }], model: null, usage: null, stopReason: null, error: null, kind: 'normal', createdAt: 0 } as unknown as Message);
  const reply = (id: string, files: string[]): Message =>
    ({ id, sessionId: 's', parentId: null, role: 'assistant', parts: [{ type: 'text', text: 'ok' }, ...files.map((f, i) => ({ type: 'tool_call', id: `${id}-${i}`, name: 'Write', input: { file_path: f } }))], model: null, usage: null, stopReason: 'end', error: null, kind: 'normal', createdAt: 0 }) as unknown as Message;

  it('offers after the first reply that made files and after a big piece of work, not after every reply', () => {
    expect(offersKeepingFiles([user('1'), reply('2', [])])).toBe(false);
    expect(offersKeepingFiles([user('1'), reply('2', ['a.ts'])])).toBe(true);
    expect(offersKeepingFiles([user('1'), reply('2', ['a.ts']), user('3'), reply('4', ['a.ts', 'b.ts'])])).toBe(false);
    expect(offersKeepingFiles([user('1'), reply('2', ['a.ts']), user('3'), reply('4', ['1', '2', '3', '4', '5'])])).toBe(true);
    expect(offersKeepingFiles([user('1'), reply('2', ['a.ts']), user('3'), reply('4', [])])).toBe(false);
  });
});
