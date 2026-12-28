/** An error folds into the run before it once the conversation went on (turns.ts), in a chat and in Code. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '@atelier/protocol';
import { TooltipProvider } from '../../components/ui/index.ts';
import type { LiveSessionState } from '../../lib/live-session.ts';
import { CodeActivity } from '../code/tool-cards.tsx';
import { resetBackend } from '../settings/test-backend.ts';
import { TranscriptDetail } from './parts.tsx';
import { Transcript } from './transcript.tsx';

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});
beforeEach(() => resetBackend({ 'models.list': () => [], 'artifacts.list': () => [] }));

const message = (id: string, role: Message['role'], extra: Partial<Message> = {}): Message => ({ id, sessionId: 's', parentId: null, role, parts: [], model: null, usage: null, stopReason: null, error: null, kind: 'normal', summarizesThroughId: null, createdAt: 0, ...extra });
const said = (id: string, text: string) => message(id, 'user', { parts: [{ type: 'text', text }] });
const run = (id: string, exit = 0): Message[] => [
  message(id, 'assistant', { parts: [{ type: 'tool_call', id: `c-${id}`, name: 'Bash', input: { command: 'npm test' } }], stopReason: 'tool_use' }),
  message(`t-${id}`, 'tool', { parts: [{ type: 'tool_result', callId: `c-${id}`, content: [{ type: 'text', text: `out\n\nExit code ${exit}.` }], ...(exit ? { isError: true } : {}) }] }),
];
const failed = (id: string, code = 'provider_error') => message(id, 'assistant', { stopReason: 'error', error: { code, message: `The provider gave up (${id})`, retryable: true } });

const show = (messages: Message[], code: boolean, verbose = false) => {
  const live = {
    session: { id: 's', mode: code ? 'code' : 'chat', status: 'idle', title: 'T' }, messages, siblings: {}, streamingMessageId: null, pending: null, todos: [], tasks: [], toolOutput: {}, suggestion: null, context: null,
    compacting: false, queued: null, phase: null, outbox: [], seq: 1, status: 'ready', error: null, toolInputs: {}, artifacts: {},
  } as unknown as LiveSessionState;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TranscriptDetail.Provider value={verbose ? 'verbose' : 'normal'}>
          <Transcript sessionId="s" live={live} {...(code ? { activity: CodeActivity } : {})} />
        </TranscriptDetail.Provider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
};
const line = (name: string) => screen.getByRole('button', { name });

describe.each([['a chat', false], ['Code', true]] as const)('an error in %s', (_name, code) => {
  it('stays red with Retry while it is the last thing', () => {
    show([said('u1', 'go'), ...run('a1'), failed('e1')], code);
    expect(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(line('Ran a command')).toBeTruthy();
  });

  it('folds into the run before it once the person went on, and opens to its message', () => {
    show([said('u1', 'go'), ...run('a1'), failed('e1'), said('u2', 'continue'), message('a2', 'assistant', { parts: [{ type: 'text', text: 'On it.' }], stopReason: 'end' })], code);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/gave up/)).toBeNull();
    fireEvent.click(line('Ran a command, an error occurred'));
    fireEvent.click(line('An error occurred'));
    expect(screen.getByText('The provider gave up (e1)')).toBeTruthy();
  });

  it('is one muted line without a run, which opens to the message at once', () => {
    show([said('u1', 'go'), failed('e1', 'limit_reached'), said('u2', 'continue')], code);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(line('An error occurred'));
    expect(screen.getByText('The provider gave up (e1)')).toBeTruthy();
    expect(line('See your usage')).toBeTruthy();
  });

  it('counts two in a row, and says failed steps only once', () => {
    show([said('u1', 'go'), ...run('a1', 1), failed('e1'), failed('e2'), said('u2', 'continue')], code);
    expect(line(code ? 'Ran a command (1 failed), 2 errors occurred' : 'Ran a command, 2 errors occurred')).toBeTruthy();
  });

  it('folds each of two failed tries, and keeps the last one red', () => {
    show([said('u1', 'go'), ...run('a1'), failed('e1'), said('u2', 'continue'), failed('e2'), said('u3', 'continue'), failed('e3')], code);
    expect(line('Ran a command, an error occurred')).toBeTruthy();
    expect(line('An error occurred')).toBeTruthy();
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([expect.stringContaining('(e3)')]);
  });
});

it('is a muted line among the cards of Code’s verbose view', () => {
  show([said('u1', 'go'), ...run('a1'), failed('e1'), said('u2', 'continue')], true, true);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(line('An error occurred')).toBeTruthy();
});
