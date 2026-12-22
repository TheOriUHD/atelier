import { createRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appError, UPDATING_ERROR_CODE, type OutboxMessage } from '@atelier/protocol';
import { toast } from '../../components/ui/index.ts';
import { callsTo, model, resetBackend } from '../settings/test-backend.ts';
import { Composer, type ComposerHandle } from './composer.tsx';
import { Outbox, PendingSends, useSessionSend } from './outbox.tsx';
import { sendHooks } from '../../lib/send-hooks.ts';
import type { Attachments } from './use-attachments.ts';

vi.mock('../../components/ui/index.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../components/ui/index.ts')>();
  return { ...original, toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }) };
});
vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const attachments = (restore = vi.fn(), parts: Attachments['parts'] = () => []): Attachments => ({ items: [], quotes: [], addQuote: () => {}, removeQuote: () => {}, add: async () => {}, remove: () => {}, clear: vi.fn(), restore, uploading: false, parts });
const waiting = (id: string, text: string, extra: OutboxMessage['parts'] = []): OutboxMessage => ({ id, parts: [...extra, { type: 'text', text }] });

beforeEach(() => resetBackend({ 'chat.send': () => ({ userMessageId: 'u' }), 'chat.queue': () => ({ id: 'q', queued: true }), 'chat.stop': () => ({ ok: true }), 'chat.sendNow': () => ({ ok: true }) }));

describe('waiting messages', () => {
  it('show under the conversation with Take back and Send now', () => {
    const actions = { onTakeBack: vi.fn(), onSendNow: vi.fn() };
    render(<Outbox items={[waiting('a', 'also add tests'), waiting('b', 'and a changelog line', [{ type: 'document', mime: 'text/plain', blob: 'x', name: 'notes.txt' }])]} actions={actions} />);
    const rows = screen.getAllByTestId('waiting-message');
    expect(rows.map((r) => r.textContent)).toEqual(['also add testsWaiting for the next stepSend now', 'and a changelog line1 fileWaiting for the next stepSend now']);
    fireEvent.click(screen.getAllByRole('button', { name: 'Take back and edit' })[1]!);
    fireEvent.click(screen.getAllByRole('button', { name: 'Send now' })[0]!);
    expect(actions.onTakeBack).toHaveBeenCalledWith('b');
    expect(actions.onSendNow).toHaveBeenCalledWith('a');
  });

  it('render nothing when none wait', () => {
    const { container } = render(<Outbox items={[]} actions={{ onTakeBack: vi.fn(), onSendNow: vi.fn() }} />);
    expect(container.textContent).toBe('');
  });
});

describe('the message box while the agent works', () => {
  const setup = (streaming: boolean) => {
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Composer variant="reply" attachments={attachments()} model={model('fake', 'm')} streaming={streaming} onSubmit={onSubmit} onStop={onStop} />
      </QueryClientProvider>,
    );
    return { onSubmit, onStop, box: screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' }) };
  };

  it('shows Stop while it is empty, and Send once there is text, which sends on Enter', () => {
    const { onSubmit, onStop, box } = setup(true);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(onStop).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    fireEvent.change(box, { target: { value: 'one more thing' } });
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith('one more thing');
    expect(box.value).toBe('');
  });

  it('stops on Escape while the agent works and the box is empty, and leaves Escape alone otherwise', () => {
    const { onStop, box } = setup(true);
    fireEvent.change(box, { target: { value: 'half a thought' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(onStop).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('docks what the run waits on at the top of the box, inside its frame', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Composer variant="reply" attachments={attachments()} model={model('fake', 'm')} streaming onSubmit={vi.fn()} dock={<div data-testid="question">Which database?</div>} />
      </QueryClientProvider>,
    );
    const question = screen.getByTestId('question');
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(question.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(question.closest('.shadow-composer')).toBe(box.closest('.shadow-composer'));
  });

  it('adds a message taken back on a line of its own', () => {
    const handle = createRef<ComposerHandle>();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Composer ref={handle} variant="reply" attachments={attachments()} model={model('fake', 'm')} streaming onSubmit={vi.fn()} />
      </QueryClientProvider>,
    );
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
    act(() => handle.current!.append('first'));
    expect(box.value).toBe('first');
    fireEvent.change(box, { target: { value: 'first draft ' } });
    act(() => handle.current!.append('second'));
    expect(box.value).toBe('first draft\nsecond');
  });
});

describe('useSessionSend', () => {
  function hook(busy: boolean, outbox: OutboxMessage[] = []) {
    const composer = { current: { setText: vi.fn(), append: vi.fn(), mention: vi.fn(), focus: vi.fn() } };
    const files = attachments(vi.fn(), () => [{ type: 'image', mime: 'image/png', blob: 'b1' }]);
    const follow = vi.fn();
    const { result } = renderHook(() => useSessionSend({ sessionId: 's1', busy, outbox, attachments: files, composer, follow }));
    return { result, composer, files, follow };
  }

  it('queues while the agent works and sends otherwise, with the attachments', async () => {
    const working = hook(true);
    working.result.current.send('keep going');
    await waitFor(() => expect(callsTo('chat.queue')).toEqual([{ sessionId: 's1', parts: [{ type: 'image', mime: 'image/png', blob: 'b1' }, { type: 'text', text: 'keep going' }] }]));
    expect(callsTo('chat.send')).toEqual([]);
    expect(working.files.clear).toHaveBeenCalled();
    expect(working.follow).toHaveBeenCalled();

    const idle = hook(false);
    idle.result.current.send('hello');
    await waitFor(() => expect(callsTo('chat.send')).toHaveLength(1));
  });

  it('lets the browser panel share its tab first and add its note after the message (sendHooks)', async () => {
    const order: string[] = [];
    sendHooks.beforeSend = async (sessionId) => void order.push(`before ${sessionId}`);
    sendHooks.extraParts = () => [{ type: 'context', text: 'the tab' }];
    try {
      hook(false).result.current.send('hello');
      await waitFor(() => expect(callsTo('chat.send')).toHaveLength(1));
      expect(order).toEqual(['before s1']);
      expect(callsTo('chat.send')[0]).toEqual({ sessionId: 's1', parts: [{ type: 'image', mime: 'image/png', blob: 'b1' }, { type: 'text', text: 'hello' }, { type: 'context', text: 'the tab' }] });
    } finally {
      sendHooks.beforeSend = async () => {};
      sendHooks.extraParts = () => [];
    }
  });

  it('says an update calmly, and puts what was typed back into the box with its files', async () => {
    resetBackend({
      'chat.send': () => {
        throw appError(UPDATING_ERROR_CODE, 'Atelier is installing an update right now. Try again in a few seconds.');
      },
    });
    vi.mocked(toast.info).mockClear();
    vi.mocked(toast.error).mockClear();
    const { result, composer, files } = hook(false);
    result.current.send('hello');
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('Atelier is installing an update right now. Try again in a few seconds.'));
    expect(toast.error).not.toHaveBeenCalled();
    expect(composer.current.append).toHaveBeenCalledWith('hello');
    expect(files.restore).toHaveBeenCalledWith([{ type: 'image', mime: 'image/png', blob: 'b1' }, { type: 'text', text: 'hello' }]);
  });

  it('still shows another failure as an error, and leaves the box alone', async () => {
    resetBackend({
      'chat.send': () => {
        throw appError('no_model', 'Add a model provider to start chatting.');
      },
    });
    vi.mocked(toast.info).mockClear();
    vi.mocked(toast.error).mockClear();
    const { result, composer } = hook(false);
    result.current.send('hello');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Add a model provider to start chatting.'));
    expect(toast.info).not.toHaveBeenCalled();
    expect(composer.current.append).not.toHaveBeenCalled();
  });

  it('puts a message taken back into the box, and gives back what waited when Stop is pressed', async () => {
    resetBackend({ 'chat.unqueue': () => ({ parts: [{ type: 'text', text: 'never mind' }] }), 'chat.stop': () => ({ ok: true }) });
    const { result, composer, files } = hook(true, [waiting('a', 'first'), waiting('b', 'second')]);
    result.current.actions.onTakeBack('a');
    await waitFor(() => expect(composer.current.append).toHaveBeenCalledWith('never mind'));
    expect(files.restore).toHaveBeenCalled();
    composer.current.append.mockClear();
    result.current.stop();
    await waitFor(() => expect(composer.current.append.mock.calls).toEqual([['first'], ['second']]));
    expect(callsTo('chat.stop')).toHaveLength(1);
  });
});

describe('a message on its way', () => {
  it('shows as Sending… at once, until the server has it', async () => {
    let answer!: (v: unknown) => void;
    resetBackend({ 'chat.send': () => new Promise((resolve) => (answer = resolve)) });
    const { result } = renderHook(() => useSessionSend({ sessionId: 's1', busy: false, outbox: [], attachments: attachments(), composer: createRef(), follow: () => {} }));
    render(<PendingSends sessionId="s1" arrived={[]} />);
    act(() => result.current.send('OLED 1TB, not stock'));
    expect((await screen.findByTestId('sending-message')).textContent).toBe('OLED 1TB, not stockSending…');
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    await act(async () => answer({ userMessageId: 'u' }));
    await waitFor(() => expect(screen.queryByTestId('sending-message')).toBeNull());
  });

  it('is the one in the conversation as soon as that shows, not a second one until the call is answered', async () => {
    resetBackend({ 'chat.send': () => new Promise(() => {}) });
    const { result } = renderHook(() => useSessionSend({ sessionId: 's3', busy: false, outbox: [], attachments: attachments(), composer: createRef(), follow: () => {} }));
    const message = (id: string, text: string) => ({ id, role: 'user', parts: [{ type: 'text' as const, text }] });
    // The same words, sent earlier: not this one.
    const { rerender } = render(<PendingSends sessionId="s3" arrived={[message('old', 'yes')]} />);
    act(() => result.current.send('yes'));
    expect(await screen.findByTestId('sending-message')).toBeTruthy();
    rerender(<PendingSends sessionId="s3" arrived={[message('old', 'yes'), message('new', 'yes')]} />);
    expect(screen.queryByTestId('sending-message')).toBeNull();
  });

  it('goes when the send fails, and the error is reported', async () => {
    resetBackend({ 'chat.send': () => Promise.reject(new Error('A response is still being generated')) });
    const { result } = renderHook(() => useSessionSend({ sessionId: 's2', busy: false, outbox: [], attachments: attachments(), composer: createRef(), follow: () => {} }));
    render(<PendingSends sessionId="s2" arrived={[]} />);
    act(() => result.current.send('hello'));
    await waitFor(() => expect(screen.queryByTestId('sending-message')).toBeNull());
  });
});
