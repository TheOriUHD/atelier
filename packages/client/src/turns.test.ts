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

  const show = (id: string, kind: string, ...items: { name: string; url?: string }[]) => ({ type: 'tool_call' as const, id, name: 'Show', input: { kind, items } });
  const seen = (id: string) => message(`r${id}`, 'tool', [{ type: 'tool_result', callId: id, content: [{ type: 'text', text: 'ok' }] }]);
  const pro = { name: 'Pro', url: 'https://shop.example/pro' };

  it('keeps only the last card of the same things, and folds the words around an earlier one', () => {
    const items = turnItems([
      message('a1', 'assistant', [{ type: 'text', text: 'Take the Pro.' }, show('s1', 'products', pro, { name: 'Plus' })]),
      seen('s1'),
      report('a2', 'It arrives today.'),
      checked('n1'),
      message('a3', 'assistant', [{ type: 'text', text: 'Still the Pro.' }, show('s2', 'products', { name: 'Pro 13', url: 'https://shop.example/pro?th=1' })]),
      seen('s2'),
      report('a4', 'Checked on its page.'),
    ]);
    expect(items.map((i) => i.kind)).toEqual(['activity', 'text', 'shown', 'text']);
    const steps = (items[0] as Extract<(typeof items)[number], { kind: 'activity' }>).steps;
    expect(steps.map((s) => s.part.type)).toEqual(['tool_call', 'context']);
    expect('report' in steps[1]! && steps[1].report).toBe('Take the Pro.\n\nIt arrives today.');
  });

  it('keeps cards of different things and of another kind', () => {
    const items = turnItems([message('a1', 'assistant', [show('s1', 'places', { name: 'Museum' }), show('s2', 'places', { name: 'Harbour' }), show('s3', 'products', pro), show('s4', 'pictures', { name: 'Pro' })])]);
    expect(items.map((i) => i.kind)).toEqual(['shown', 'shown', 'shown', 'shown']);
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

describe('an error in the transcript', () => {
  const failed = (id: string, parts: Message['parts'] = [], text = 'The model request failed'): Message => ({ ...message(id, 'assistant', parts), stopReason: 'error', error: { code: 'provider_error', message: text } });
  const ran = [message('a1', 'assistant', [call('c1', 'Bash')]), message('t1', 'tool', [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'ok' }] }])];
  const shape = (items: ReturnType<typeof turnItems>) => items.map((i) => (i.kind === 'activity' ? i.steps.map((s) => s.part.type) : i.kind));

  it('stays an item of its own while it is last, also when its calls got their results after it', () => {
    expect(shape(turnItems([...ran, failed('a2')]))).toEqual([['tool_call'], 'error']);
    expect(shape(turnItems([failed('a1', [call('c1', 'Bash')]), ran[1]!]))).toEqual([['tool_call'], 'error']);
  });

  it('is a step of the run before it once the person or the model went on', () => {
    expect(shape(turnItems([...ran, failed('a2')], true))).toEqual([['tool_call', 'error']]);
    expect(shape(turnItems([...ran, failed('a2'), message('a3', 'assistant', [call('c2', 'Read')])]))).toEqual([['tool_call', 'error', 'tool_call']]);
  });

  it('is a run by itself with nothing before it, and two in a row are one run', () => {
    expect(shape(turnItems([failed('a1')], true))).toEqual([['error']]);
    expect(shape(turnItems([failed('a1'), failed('a2')], true))).toEqual([['error', 'error']]);
    // The later one is still last: only the first is in the past.
    expect(shape(turnItems([...ran, failed('a2'), failed('a3')]))).toEqual([['tool_call', 'error'], 'error']);
    expect(shape(turnItems([failed('a1', [{ type: 'text', text: 'Half a reply' }])], true))).toEqual(['text', ['error']]);
  });

  it('leaves a reply the provider stopped as it is', () => {
    expect(shape(turnItems([{ ...message('a1', 'assistant', []), stopReason: 'refusal' }], true))).toEqual(['refusal']);
  });
});
