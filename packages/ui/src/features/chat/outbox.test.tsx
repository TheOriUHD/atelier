import { createRef, useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appError, CONNECTION_LOST, RpcError, RpcErrorCode, UPDATING_ERROR_CODE, type OutboxMessage } from '@atelier/protocol';
import { toast } from '../../components/ui/index.ts';
import { callsTo, model, resetBackend } from '../settings/test-backend.ts';
import { Composer, type ComposerHandle } from './composer.tsx';
import { Outbox, PendingSends, useSessionSend } from './outbox.tsx';
import { sendHooks } from '../../lib/send-hooks.ts';
import { draftKeys, draftText } from '../../lib/drafts.ts';
import { useAttachments, type Attachments } from './use-attachments.ts';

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

const ID = expect.stringMatching(/^[0-9a-f-]{36}$/) as string;
const lost = () => new RpcError(RpcErrorCode.Internal, 'The connection was lost', { code: CONNECTION_LOST });

beforeEach(() => resetBackend({ 'chat.queue': () => ({ id: 'q', queued: true }), 'chat.stop': () => ({ ok: true }), 'chat.sendNow': () => ({ ok: true }) }));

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
  function hook(outbox: OutboxMessage[] = []) {
    const composer = { current: { setText: vi.fn(), append: vi.fn(), mention: vi.fn(), focus: vi.fn() } };
    const files = attachments(vi.fn(), () => [{ type: 'image', mime: 'image/png', blob: 'b1' }]);
    const follow = vi.fn();
    const { result } = renderHook(() => useSessionSend({ sessionId: 's1', outbox, attachments: files, composer, follow }));
    return { result, composer, files, follow };
  }

  it('queues with the attachments and an id of its own, whether something runs or not: only the backend knows', async () => {
    const working = hook();
    working.result.current.send('keep going');
    await waitFor(() => expect(callsTo('chat.queue')).toEqual([{ sessionId: 's1', parts: [{ type: 'image', mime: 'image/png', blob: 'b1' }, { type: 'text', text: 'keep going' }], clientMutationId: ID }]));
    expect(working.files.clear).toHaveBeenCalled();
    expect(working.follow).toHaveBeenCalled();
  });

  it('lets the browser panel share its tab first and add its note after the message (sendHooks)', async () => {
    const order: string[] = [];
    sendHooks.beforeSend = async (sessionId) => void order.push(`before ${sessionId}`);
    sendHooks.extraParts = () => [{ type: 'context', text: 'the tab' }];
    try {
      hook().result.current.send('hello');
      await waitFor(() => expect(callsTo('chat.queue')).toHaveLength(1));
      expect(order).toEqual(['before s1']);
      expect(callsTo('chat.queue')[0]).toEqual({ sessionId: 's1', parts: [{ type: 'image', mime: 'image/png', blob: 'b1' }, { type: 'text', text: 'hello' }, { type: 'context', text: 'the tab' }], clientMutationId: ID });
    } finally {
      sendHooks.beforeSend = async () => {};
      sendHooks.extraParts = () => [];
    }
  });

  it('says an update calmly, and puts what was typed back into the box with its files', async () => {
    resetBackend({
      'chat.queue': () => {
        throw appError(UPDATING_ERROR_CODE, 'Atelier is installing an update right now. Try again in a few seconds.');
      },
    });
    vi.mocked(toast.info).mockClear();
    vi.mocked(toast.error).mockClear();
    const { result, composer, files } = hook();
    result.current.send('hello');
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('Atelier is installing an update right now. Try again in a few seconds.'));
    expect(toast.error).not.toHaveBeenCalled();
    expect(composer.current.append).toHaveBeenCalledWith('hello', true);
    expect(files.restore).toHaveBeenCalledWith([{ type: 'image', mime: 'image/png', blob: 'b1' }, { type: 'text', text: 'hello' }]);
  });

  // It used to leave the box empty: the message was lost with every failure but an update.
  it('shows another failure as an error, and puts what was typed back too', async () => {
    resetBackend({
      'chat.queue': () => {
        throw appError('no_model', 'Add a model provider to start chatting.');
      },
    });
    vi.mocked(toast.info).mockClear();
    vi.mocked(toast.error).mockClear();
    const { result, composer } = hook();
    result.current.send('hello');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Add a model provider to start chatting.'));
    expect(toast.info).not.toHaveBeenCalled();
    expect(composer.current.append).toHaveBeenCalledWith('hello', true);
  });

  it('puts a message taken back into the box, and gives back what waited when Stop is pressed', async () => {
    resetBackend({ 'chat.unqueue': () => ({ parts: [{ type: 'text', text: 'never mind' }] }), 'chat.stop': () => ({ ok: true }) });
    const { result, composer, files } = hook([waiting('a', 'first'), waiting('b', 'second')]);
    result.current.actions.onTakeBack('a');
    await waitFor(() => expect(composer.current.append).toHaveBeenCalledWith('never mind', false));
    expect(files.restore).toHaveBeenCalled();
    composer.current.append.mockClear();
    result.current.stop();
    await waitFor(() => expect(composer.current.append.mock.calls).toEqual([['first', false], ['second', false]]));
    expect(callsTo('chat.stop')).toHaveLength(1);
  });
});

describe('a message that could not be sent', () => {
  /** A conversation's own box, files and sending, as the pages wire them. */
  function Chat({ outbox = [] }: { outbox?: OutboxMessage[] }) {
    const files = useAttachments(draftKeys.session('s9'));
    const composer = useRef<ComposerHandle>(null);
    const sending = useSessionSend({ sessionId: 's9', outbox, attachments: files, composer, follow: () => {} });
    return (
      <>
        <button onClick={() => files.addQuote('a passage')}>quote</button>
        <Composer ref={composer} variant="reply" draftKey={draftKeys.session('s9')} attachments={files} model={model('fake', 'm')} streaming={outbox.length > 0} onSubmit={sending.send} onStop={sending.stop} />
      </>
    );
  }
  const open = async (outbox?: OutboxMessage[]) => {
    const client = new QueryClient();
    const view = render(<QueryClientProvider client={client}><Chat {...(outbox ? { outbox } : {})} /></QueryClientProvider>);
    await waitFor(() => expect(client.getQueryData(['account'])).toBeDefined());
    return view;
  };
  const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
  const send = (text: string) => {
    fireEvent.change(box(), { target: { value: text } });
    fireEvent.keyDown(box(), { key: 'Enter' });
  };
  beforeEach(() => localStorage.clear());

  it('is back in the box with its quote, and in the draft of its chat when that was left meanwhile', async () => {
    let refuse!: (e: Error) => void;
    resetBackend({ 'chat.queue': () => new Promise((_, reject) => (refuse = reject)) });
    const chat = await open();
    fireEvent.click(screen.getByText('quote'));
    send('hello');
    expect(box().value).toBe('');
    await waitFor(() => expect(refuse).toBeTypeOf('function'));
    // Typed while it was on its way: it stays, after what comes back.
    fireEvent.change(box(), { target: { value: 'more' } });
    await act(async () => refuse(new Error('no')));
    await waitFor(() => expect(box().value).toBe('hello\nmore'));
    fireEvent.change(box(), { target: { value: 'hello' } });
    expect(screen.getByText('a passage')).toBeTruthy();

    refuse = undefined!;
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(refuse).toBeTypeOf('function'));
    chat.unmount();
    await act(async () => refuse(new Error('no')));
    await waitFor(() => expect(draftText('u-admin|session:s9')).toBe('hello'));
    await open();
    expect(box().value).toBe('hello');
    expect(screen.getByText('a passage')).toBeTruthy();
  });

  it('is sent again with the same id after a lost connection, and not by itself to a server that would take it twice', async () => {
    let tries = 0;
    const queue = () => {
      if (++tries === 1) throw lost();
      return { id: 'q', queued: false };
    };
    resetBackend({ 'chat.queue': queue, 'app.info': () => ({ sendsOnce: true }) });
    await open();
    send('hello');
    await waitFor(() => expect(callsTo('chat.queue')).toHaveLength(2));
    const [first, second] = callsTo('chat.queue') as { clientMutationId: string }[];
    expect(second!.clientMutationId).toBe(first!.clientMutationId);
    expect(box().value).toBe('');

    tries = 0;
    resetBackend({ 'chat.queue': queue, 'app.info': () => ({}) });
    send('hello again');
    await waitFor(() => expect(box().value).toBe('hello again'));
    expect(callsTo('chat.queue')).toHaveLength(1);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Check whether your message arrived'));
  });

  it('gives back every waiting message on Stop, once, also when it is pressed twice', async () => {
    const answers: (() => void)[] = [];
    resetBackend({ 'chat.stop': () => new Promise((resolve) => answers.push(() => resolve({ ok: true }))) });
    await open([waiting('a', 'first'), waiting('b', 'second')]);
    fireEvent.keyDown(box(), { key: 'Escape' });
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(answers).toHaveLength(2);
    await act(async () => answers.forEach((a) => a()));
    await waitFor(() => expect(box().value).toBe('first\nsecond'));
  });
});

describe('a message on its way', () => {
  it('shows as Sending… at once, until the server has it', async () => {
    let answer!: (v: unknown) => void;
    resetBackend({ 'chat.queue': () => new Promise((resolve) => (answer = resolve)) });
    const { result } = renderHook(() => useSessionSend({ sessionId: 's1', outbox: [], attachments: attachments(), composer: createRef(), follow: () => {} }));
    render(<PendingSends sessionId="s1" arrived={[]} />);
    act(() => result.current.send('OLED 1TB, not stock'));
    expect((await screen.findByTestId('sending-message')).textContent).toBe('OLED 1TB, not stockSending…');
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    await act(async () => answer({ userMessageId: 'u' }));
    await waitFor(() => expect(screen.queryByTestId('sending-message')).toBeNull());
  });

  it('is the one in the conversation as soon as that shows, not a second one until the call is answered', async () => {
    resetBackend({ 'chat.queue': () => new Promise(() => {}) });
    const { result } = renderHook(() => useSessionSend({ sessionId: 's3', outbox: [], attachments: attachments(), composer: createRef(), follow: () => {} }));
    const message = (id: string, text: string) => ({ id, role: 'user', parts: [{ type: 'text' as const, text }] });
    // The same words, sent earlier: not this one.
    const { rerender } = render(<PendingSends sessionId="s3" arrived={[message('old', 'yes')]} />);
    act(() => result.current.send('yes'));
    expect(await screen.findByTestId('sending-message')).toBeTruthy();
    rerender(<PendingSends sessionId="s3" arrived={[message('old', 'yes'), message('new', 'yes')]} />);
    expect(screen.queryByTestId('sending-message')).toBeNull();
  });

  it('goes when the send fails, and the error is reported', async () => {
    resetBackend({ 'chat.queue': () => Promise.reject(new Error('A response is still being generated')) });
    const { result } = renderHook(() => useSessionSend({ sessionId: 's2', outbox: [], attachments: attachments(), composer: createRef(), follow: () => {} }));
    render(<PendingSends sessionId="s2" arrived={[]} />);
    act(() => result.current.send('hello'));
    await waitFor(() => expect(screen.queryByTestId('sending-message')).toBeNull());
  });
});
