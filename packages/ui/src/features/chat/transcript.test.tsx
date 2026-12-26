import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, RunPhase } from '@atelier/protocol';
import { TooltipProvider } from '../../components/ui/index.ts';
import type { LiveSessionState } from '../../lib/live-session.ts';
import { backend, callsTo, model, resetBackend, snapshot } from '../settings/test-backend.ts';
import { newPlace, Transcript } from './transcript.tsx';
import { groupTurns } from './turns.ts';

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const message = (id: string, role: Message['role'], extra: Partial<Message> = {}): Message => ({
  id,
  sessionId: 's',
  parentId: null,
  role,
  parts: [],
  model: null,
  usage: null,
  stopReason: null,
  error: null,
  kind: 'normal',
  summarizesThroughId: null,
  createdAt: 0,
  ...extra,
});

function live(messages: Message[]): LiveSessionState {
  return {
    session: { id: 's', mode: 'chat', workspaceId: null, permissionMode: null, title: 'Chat', projectId: null, model: null, effort: null, connectorsOff: [], research: false, status: 'idle', pinnedAt: null, createdAt: 0, updatedAt: 0 },
    messages,
    siblings: {},
    streamingMessageId: null,
    pending: null,
    todos: [],
    tasks: [],
    toolOutput: {},
    suggestion: null,
    context: null,
    compacting: false,
    queued: null,
    phase: null,
    outbox: [],
    seq: 1,
    status: 'ready',
    error: null,
    toolInputs: {},
    artifacts: {},
  };
}

function show(messages: Message[]) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <Transcript sessionId="s" live={live(messages)} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => resetBackend({ 'models.list': () => [], 'artifacts.list': () => [], 'chat.retry': () => ({ ok: true }), 'chat.edit': () => ({ ok: true }) }));

describe('Transcript', () => {
  const asked = message('u1', 'user', { parts: [{ type: 'text', text: 'Write the scene' }] });

  it("opens the person's attached images in the lightbox, one group per message", async () => {
    show([
      message('u0', 'user', {
        parts: [
          { type: 'image', mime: 'image/png', blob: 'shaA' },
          { type: 'document', mime: 'text/plain', blob: 'shaD', name: 'notes.txt' },
          { type: 'image', mime: 'image/png', blob: 'shaB' },
          { type: 'text', text: 'Compare these' },
        ],
      }),
    ]);
    const attached = screen.getAllByRole('button', { name: 'Attachment' });
    expect(attached).toHaveLength(2);
    expect(attached[1]!.className).toContain('cursor-zoom-in');
    fireEvent.click(attached[1]!);
    const dialog = await screen.findByRole('dialog', { name: 'Image' });
    expect(dialog.querySelector('img')!.getAttribute('src')).toContain('shaB');
    expect(within(dialog).getByText('2 of 2')).toBeTruthy();
  });

  it('shows a generated image in the transcript itself, big, with the reply’s actions under it', () => {
    const generated = { id: 'img_1', blob: 'shaI', mime: 'image/png', width: 1536, height: 1024, prompt: 'A kite', ref: 'p/m', modelName: 'M' };
    show([
      asked,
      message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'tool_call', id: 'c1', name: 'GenerateImage', input: { prompt: 'A kite' } }], stopReason: 'tool_use' }),
      message('t1', 'tool', { parentId: 'a1', parts: [{ type: 'tool_result', callId: 'c1', content: [{ type: 'image', mime: 'image/png', blob: 'shaI' }], generated: [generated] }] }),
    ]);
    expect(screen.getByRole('button', { name: 'Open image: A kite' })).toBeTruthy();
    // Not on a summary line of what the run did.
    expect(screen.queryByText(/^Used /)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(2);
  });

  it('offers Continue under a reply a restart cut off, which carries on instead of starting over', async () => {
    backend.handlers['chat.continue'] = () => ({ ok: true });
    const state = live([asked, message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'text', text: 'It began' }] })]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>
          <Transcript sessionId="s" live={{ ...state, session: { ...state.session!, status: 'interrupted' } }} />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText('Atelier restarted and cut off this reply.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(callsTo('chat.continue')).toEqual([{ sessionId: 's' }]));
    expect(callsTo('chat.retry')).toEqual([]);
  });

  it('takes an edit once when Enter is pressed twice while it is on its way', async () => {
    let answer!: () => void;
    backend.handlers['chat.edit'] = () => new Promise((resolve) => (answer = () => resolve({ userMessageId: 'u2' })));
    show([asked, message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'text', text: 'It began' }] })]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const box = screen.getByRole('textbox', { name: 'Edit message' });
    fireEvent.change(box, { target: { value: 'Write a gentler scene' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    answer();
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull());
    expect(callsTo('chat.edit')).toHaveLength(1);
  });

  it("says when the model provider stopped a reply, with Edit and Retry, and doesn't retry by itself", async () => {
    show([asked, message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'text', text: 'It began' }], stopReason: 'refusal' })]);
    expect(screen.getByText('It began')).toBeTruthy();
    const notice = within(screen.getByRole('status'));
    expect(notice.getByText('The model provider stopped this response. Edit your message or try again.')).toBeTruthy();
    expect(callsTo('chat.retry')).toEqual([]);

    fireEvent.click(notice.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(callsTo('chat.retry')).toEqual([{ sessionId: 's', messageId: 'a1' }]));

    // Edit opens the person's message for editing, as its own Edit action does.
    fireEvent.click(notice.getByRole('button', { name: 'Edit' }));
    const box = screen.getByRole('textbox', { name: 'Edit message' });
    expect((box as HTMLTextAreaElement).value).toBe('Write the scene');
    fireEvent.change(box, { target: { value: 'Write a gentler scene' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(callsTo('chat.edit')).toEqual([{ sessionId: 's', messageId: 'u1', parts: [{ type: 'text', text: 'Write a gentler scene' }] }]));
  });

  it('retries a reply with another model from its model name, and the conversation goes on with that model', async () => {
    backend.handlers['models.list'] = () => [model('local', 'qwen', { displayName: 'Qwen' }), model('gpt', 'gpt-6', { displayName: 'GPT-6' })];
    backend.handlers['settings.get'] = () => snapshot();
    backend.handlers['sessions.update'] = () => ({});
    show([asked, message('a1', 'assistant', { parentId: 'u1', model: 'local/qwen', parts: [{ type: 'text', text: 'A short scene.' }] })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Qwen, retry with another model' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: /Qwen/ }).textContent).toContain('This reply');

    fireEvent.click(within(menu).getByRole('menuitem', { name: /GPT-6/ }));
    await waitFor(() => expect(callsTo('chat.retry')).toEqual([{ sessionId: 's', messageId: 'a1' }]));
    // The model changes first, so the new version of the reply comes from it.
    expect(backend.calls.filter((c) => c.method === 'sessions.update' || c.method === 'chat.retry')).toEqual([
      { method: 'sessions.update', input: { id: 's', model: 'gpt/gpt-6' } },
      { method: 'chat.retry', input: { sessionId: 's', messageId: 'a1' } },
    ]);
  });

  it("copies a reply with the tags it quoted as they were, not as the model read them", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    show([asked, message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'text', text: 'The file ends with `‹/project>`.' }], stopReason: 'end' })]);
    expect(screen.getByText('</project>')).toBeTruthy();
    // The person's message has a Copy button too; the reply's comes last.
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy' }).at(-1)!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('The file ends with `</project>`.'));
    vi.unstubAllGlobals();
  });

  it('says how long ago each message was sent, and the exact time after a click', () => {
    vi.useFakeTimers();
    try {
      const now = new Date('2026-10-21T09:00:00').getTime();
      vi.setSystemTime(now);
      show([
        message('u1', 'user', { parts: [{ type: 'text', text: 'Write the scene' }], createdAt: now - 11 * 60_000 }),
        message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'text', text: 'Done' }], stopReason: 'end', createdAt: now - 3 * 60_000 }),
      ]);
      expect(screen.getByRole('button', { name: '11 minutes ago' })).toBeTruthy();
      const reply = screen.getByRole('button', { name: '3 minutes ago' });
      const exact = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(now - 3 * 60_000);
      expect(reply.getAttribute('title')).toBe(exact);
      fireEvent.click(reply);
      expect(screen.getByRole('button', { name: exact })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: exact }));
      expect(screen.getByRole('button', { name: '3 minutes ago' })).toBeTruthy();
      // The label moves on with the clock.
      act(() => void vi.advanceTimersByTime(3 * 60_000));
      expect(screen.getByRole('button', { name: '6 minutes ago' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts the running line from the person's message, not from the step the run is in", () => {
    vi.useFakeTimers();
    try {
      const now = new Date('2026-10-21T09:00:00').getTime();
      vi.setSystemTime(now);
      const state = live([
        message('u1', 'user', { parts: [{ type: 'text', text: 'Fix it' }], createdAt: now - 95_000 }),
        message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'tool_call', id: 'c1', name: 'Read', input: { file_path: 'a.ts' } }], createdAt: now - 5_000 }),
      ]);
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <TooltipProvider>
            <Transcript sessionId="s" live={{ ...state, session: { ...state.session!, status: 'running' } }} />
          </TooltipProvider>
        </QueryClientProvider>,
      );
      expect(screen.getByText('1m 35s')).toBeTruthy();
      expect(screen.queryByText('5s')).toBeNull();
      act(() => void vi.advanceTimersByTime(2_000));
      expect(screen.getByText('1m 37s')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says what a local model's server does before the reply starts, a new line every 3 seconds, then the reply", () => {
    vi.useFakeTimers();
    try {
      const reply = message('a1', 'assistant', { parentId: 'u1' });
      const running = (phase: RunPhase | null, parts: Message['parts'] = []): LiveSessionState => {
        const state = live([asked, { ...reply, parts }]);
        return { ...state, session: { ...state.session!, status: 'running' }, streamingMessageId: 'a1', phase };
      };
      const ui = (state: LiveSessionState) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <TooltipProvider>
            <Transcript sessionId="s" live={state} />
          </TooltipProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(ui(running(null)));
      expect(screen.getByRole('img', { name: 'Thinking' })).toBeTruthy();

      rerender(ui(running('loading')));
      expect(screen.getByText('Loading the model…')).toBeTruthy();
      expect(screen.queryByRole('img', { name: 'Thinking' })).toBeNull();
      // The line holds still while nothing has changed (no rotating through different words every few seconds)...
      act(() => vi.advanceTimersByTime(19_000));
      expect(screen.getByText('Loading the model…')).toBeTruthy();
      // ...and moves on when it has something new to say: it is taking a while.
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.getByText('Still loading the model, a large one takes a while…')).toBeTruthy();
      act(() => vi.advanceTimersByTime(40_000));
      expect(screen.getByText('Still loading, this is taking longer than usual…')).toBeTruthy();

      // Loaded: reading starts over at its first line.
      rerender(ui(running('reading')));
      expect(screen.getByText('Reading the conversation…')).toBeTruthy();
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByText('Still reading, a long conversation takes a while…')).toBeTruthy();

      rerender(ui(running(null, [{ type: 'text', text: 'Once upon' }])));
      expect(document.body.textContent).toContain('Once upon');
      expect(document.body.textContent).not.toMatch(/Still reading|Reading the conversation/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps one line for a run at work, from its first thought to its last step', () => {
    const call = { type: 'tool_call' as const, id: 'c1', name: 'Bash', input: { command: 'ls' } };
    const thought = { type: 'thinking' as const, text: '' };
    const result = message('r1', 'tool', { parentId: 'a1', parts: [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'ok' }] }] });
    const reply = message('a1', 'assistant', { parentId: 'u1', createdAt: 1 });
    const ui = (messages: Message[], status: 'running' | 'idle', more: Partial<LiveSessionState> = {}) => {
      const state = live(messages);
      return (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <TooltipProvider>
            <Transcript sessionId="s" live={{ ...state, session: { ...state.session!, status }, streamingMessageId: null, ...more }} status={<i>below</i>} oneLine />
          </TooltipProvider>
        </QueryClientProvider>
      );
    };
    const line = () => screen.getAllByRole('button', { expanded: false }).map((b) => b.textContent!.replace(/\d+[hms ]+/g, '').trim());
    const { rerender } = render(ui([asked, { ...reply, parts: [thought] }], 'running'));
    expect(line()).toContain('Thinking…');
    expect(screen.queryByText('below')).toBeNull();
    rerender(ui([asked, { ...reply, parts: [thought, call] }], 'running'));
    expect(line()).toContain('Running a command');
    // Between two steps the same line says it, not a second one under a summary.
    rerender(ui([asked, { ...reply, parts: [thought, call] }, result], 'running'));
    expect(line()).toContain('Thinking…');
    expect(line()).not.toContain('Ran a command');
    rerender(ui([asked, { ...reply, parts: [thought, call] }, result], 'running', { phase: 'reading' }));
    expect(line()).toContain('Reading the conversation…');
    // Reconnecting is said below: this line rests meanwhile.
    rerender(ui([asked, { ...reply, parts: [thought, call] }, result], 'running', { phase: 'retrying' }));
    expect(screen.getByText('below')).toBeTruthy();
    expect(line()).toContain('Ran a command');
    rerender(ui([asked, { ...reply, parts: [thought, call] }, result], 'idle'));
    expect(line()).toContain('Ran a command');
  });

  it('shows no notice for replies that ended normally', () => {
    show([asked, message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'text', text: 'Done' }], stopReason: 'end' })]);
    expect(screen.queryByText(/The model provider stopped/)).toBeNull();
  });
  it('shows the passage a reply quotes above the message, not what the model was told, and keeps it when the message is edited', async () => {
    show([
      message('u1', 'user', {
        parts: [
          { type: 'context', text: 'The person is replying to this passage from earlier in the conversation:\n> The kettle boils at 100 °C.', notice: { kind: 'quote', text: 'The kettle boils at 100 °C.' } },
          { type: 'text', text: 'Why that number?' },
        ],
      }),
      message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'text', text: 'At sea level.' }], stopReason: 'end' }),
    ]);
    const quoted = screen.getByRole('group', { name: 'Quoted text' });
    expect(quoted.textContent).toBe('The kettle boils at 100 °C.');
    expect(screen.queryByText(/is replying to this passage/)).toBeNull();
    expect(screen.getByText('Why that number?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit message' }), { target: { value: 'Why is it exactly that?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(callsTo('chat.edit')).toHaveLength(1));
    expect(callsTo('chat.edit')[0]).toMatchObject({
      messageId: 'u1',
      parts: [{ type: 'context', notice: { kind: 'quote', text: 'The kettle boils at 100 °C.' } }, { type: 'text', text: 'Why is it exactly that?' }],
    });
  });

  describe('an area the person marked', () => {
    const area = { type: 'context' as const, text: 'Change img_aaaaaaaa…', notice: { kind: 'area' as const, image: { blob: 'shaImg', mime: 'image/png' }, mask: { blob: 'shaMask', mime: 'image/png' } } };
    const marked = message('u2', 'user', { parts: [area, { type: 'text', text: 'Make the sky purple' }] });
    // The tint is drawn from the mask's file, which this test has no server for.
    beforeEach(() => void vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false }))));
    afterEach(() => void vi.unstubAllGlobals());

    it('shows their words with the marked image above them, and not the note the model got', () => {
      show([marked]);
      expect(screen.getByText('Make the sky purple')).toBeTruthy();
      expect(screen.getByRole('img', { name: 'The image, with the area to change marked' }).getAttribute('src')).toContain('shaImg');
      expect(screen.queryByText(/Change img_aaaaaaaa/)).toBeNull();
    });

    it('keeps the marked area when they edit the words', async () => {
      show([marked]);
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Edit message' }), { target: { value: 'Make the sky green' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(callsTo('chat.edit')).toHaveLength(1));
      expect(callsTo('chat.edit')[0]).toMatchObject({ messageId: 'u2', parts: [{ type: 'context', notice: area.notice }, { type: 'text', text: 'Make the sky green' }] });
    });
  });

  it('marks a message a loop sent, and shows a background sub-agent’s end as one row, not its note', () => {
    show([
      message('u1', 'user', { parts: [{ type: 'text', text: 'check the deploy' }, { type: 'context', text: 'This message comes from a loop…', notice: { kind: 'loop', loopId: 'loop:1', run: 2 } }] }),
      message('a1', 'assistant', { parentId: 'u1', parts: [{ type: 'text', text: 'Still green.' }], stopReason: 'end' }),
      message('n1', 'user', { kind: 'context', parts: [{ type: 'context', text: 'The background sub-agent "Survey the repo" has finished…', notice: { kind: 'agent', taskId: 'agent:c', title: 'Survey the repo', status: 'done', sessionId: 'c' } }] }),
    ]);
    expect(screen.getByLabelText('Sent by a loop, run 2').textContent).toBe('Loop');
    expect(screen.getByText('check the deploy')).toBeTruthy();
    expect(screen.queryByText(/This message comes from a loop/)).toBeNull();
    // A background sub-agent's end is a step of the assistant's work: in its group's summary, and its row inside.
    fireEvent.click(screen.getByRole('button', { name: /A background agent finished/ }));
    expect(screen.getByText(/^Background agent finished ·/).textContent).toBe('Background agent finished · Survey the repo');
    expect(screen.queryByText(/has finished…/)).toBeNull();
  });
});

describe('where the New line goes', () => {
  const call = (id: string) => message(id, 'assistant', { parts: [{ type: 'tool_call', id: `c-${id}`, name: 'Bash', input: { command: 'ls' } }] as Message['parts'] });
  const result = (id: string) => message(`r-${id}`, 'tool', { parts: [{ type: 'tool_result', callId: `c-${id}`, content: [{ type: 'text', text: 'ok' }], isError: false }] as Message['parts'] });
  const turns = groupTurns([message('u1', 'user'), call('a'), result('a'), call('b'), result('b'), message('u2', 'user'), call('d')]);
  it('between the steps of a reply, above a whole one, or after one of which nothing is new', () => {
    expect(newPlace(turns, null)).toBeNull();
    expect(newPlace(turns, 'r-a')).toEqual({ turn: 1, message: 'r-a' });
    expect(newPlace(turns, 'b')).toEqual({ turn: 1, message: 'b' });
    expect(newPlace(turns, 'a')).toEqual({ turn: 1, message: null });
    expect(newPlace(turns, 'r-b')).toEqual({ turn: 2, message: null });
    expect(newPlace(turns, 'u2')).toEqual({ turn: 2, message: null });
  });
});
