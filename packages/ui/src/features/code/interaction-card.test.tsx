import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangePreview, ElicitationRequest, PendingInteraction, PermissionRequest, QuestionRequest } from '@atelier/protocol';
import { isMac, openExternal } from '../../lib/platform.ts';
import { planComments } from './plan-comments.ts';
import { callsTo, resetBackend } from '../settings/test-backend.ts';
import { SplitCell } from '../../lib/split-cell.tsx';
import { InteractionCard, answerText, elicitationContent, elicitationFields, forgetAskAnswers } from './interaction-card.tsx';
import { WorkspaceRoot } from './tool-cards.tsx';

/** A prompt in a Code session with a folder, where "always" can mean the project. */
const inProject = (pending: PendingInteraction) => (
  <WorkspaceRoot.Provider value="/work/app">
    <InteractionCard sessionId="s" pending={pending} />
  </WorkspaceRoot.Provider>
);

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

vi.mock('../../lib/platform.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), openExternal: vi.fn() }));

beforeEach(() => {
  planComments.clear('s');
  forgetAskAnswers();
  vi.mocked(openExternal).mockClear();
  resetBackend({ 'chat.respond': () => ({ ok: true }) });
});

const permission = (request: Partial<PermissionRequest>): PendingInteraction => ({
  kind: 'permission',
  id: 'i1',
  payload: { callId: 'c1', toolName: 'Bash', input: { command: 'npm test' }, reason: 'Bash needs your approval.', suggestedRule: 'Bash(npm test *)', ...request },
});

const question = (questions: QuestionRequest['questions']): PendingInteraction => ({ kind: 'question', id: 'i1', payload: { callId: 'c1', questions } });

/** ⌘↵ (Ctrl+Enter elsewhere), with Shift when asked. */
const modEnter = (shift = false) => fireEvent.keyDown(document.body, { key: 'Enter', metaKey: isMac, ctrlKey: !isMac, shiftKey: shift });

/** The answers sent with chat.respond. */
const answers = () => callsTo('chat.respond').map((c) => (c as { answer: unknown }).answer);

describe('asking about images', () => {
  const image = (input: Record<string, unknown>) => permission({ toolName: 'GenerateImage', input, reason: 'GenerateImage needs your approval.', suggestedRule: 'GenerateImage' });

  it('shows the prompt, and goes through the usual buttons', async () => {
    render(<InteractionCard sessionId="s" pending={image({ prompt: 'A poster for the summer party' })} />);
    const card = screen.getByRole('region', { name: 'Allow Atelier to make an image?' });
    expect(within(card).getByText('A poster for the summer party')).toBeTruthy();
    expect(within(card).queryByText(/With /)).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow' }]));
  });

  it('says how many, and which model if the call chose one', () => {
    render(<InteractionCard sessionId="s" pending={image({ prompt: 'Three logos', count: 3, model: 'openai/gpt-image-1' })} />);
    const card = screen.getByRole('region', { name: 'Allow Atelier to make 3 images?' });
    expect(within(card).getByText('With openai/gpt-image-1')).toBeTruthy();
  });

  it('asks about saving an image by the file it would write', () => {
    render(inProject(permission({ toolName: 'SaveImage', input: { image: 'img_1', file_path: '/work/app/public/hero.png' }, suggestedRule: 'SaveImage' })));
    const card = screen.getByRole('region', { name: 'Allow Atelier to save public/hero.png?' });
    expect(within(card).getByText('Save public/hero.png')).toBeTruthy();
  });
});

describe('changing folder', () => {
  const folder = (input: Record<string, unknown>) =>
    permission({ toolName: 'ChangeDirectory', input: { path: '/work/api', reason: 'The bug is in the API repository.', from: '/work/app', host: null, ...input } });

  it('asks for the folder the agent named, which can be corrected before moving', async () => {
    render(<InteractionCard sessionId="s" pending={folder({})} />);
    const card = screen.getByRole('region', { name: 'Work in another folder?' });
    expect(card.textContent).toContain('The bug is in the API repository.');
    expect(card.textContent).toContain('Now in /work/app');
    const field = within(card).getByRole<HTMLInputElement>('textbox', { name: 'Folder' });
    expect(field.value).toBe('/work/api');
    fireEvent.change(field, { target: { value: ' /work/api-v2 ' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Move here' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', path: '/work/api-v2' }]));
  });

  it('lets the person choose when no folder was named, and stay where they are', async () => {
    render(<InteractionCard sessionId="s" pending={folder({ path: '' })} />);
    const card = screen.getByRole('region', { name: 'Choose a folder to work in' });
    expect(within(card).getByRole<HTMLButtonElement>('button', { name: 'Move here' }).disabled).toBe(true);
    fireEvent.click(within(card).getByRole('button', { name: 'Stay here' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });

  it('names the SSH host a path is typed for, and has no Browse there', () => {
    render(<InteractionCard sessionId="s" pending={folder({ host: 'devbox', path: '~/api' })} />);
    expect(screen.getByRole('textbox', { name: 'Folder on devbox' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Browse…' })).toBeNull();
  });
});

describe('adding a connector', () => {
  const add = (input: Record<string, unknown> = {}) =>
    permission({
      toolName: 'AddConnector',
      input: { id: 'abc123', name: 'fusion', url: 'http://127.0.0.1:27182/mcp', type: 'http', reason: 'Fusion 360 on this computer.', ...input },
      reason: 'The assistant wants to add a connector.',
      suggestedRule: '',
    });
  const show = (pending: PendingInteraction, surface: 'desktop' | 'web') => {
    resetBackend({ 'chat.respond': () => ({ ok: true }), 'app.info': () => ({ surface }) });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <InteractionCard sessionId="s" pending={pending} />
      </QueryClientProvider>,
    );
    return screen.getByRole('region', { name: 'Add fusion to your connectors?' });
  };

  it('shows the address and what it is for, and adds it to this computer’s connectors', async () => {
    const card = show(add(), 'desktop');
    expect(card.textContent).toContain('Fusion 360 on this computer.');
    expect(card.textContent).toContain('http://127.0.0.1:27182/mcp');
    await waitFor(() => expect(card.textContent).toContain('It joins Settings › Connectors on this computer'));
    fireEvent.click(within(card).getByRole('button', { name: 'Add connector' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow' }]));
  });

  it('says in a browser that an address on a computer’s network is allowed in the desktop app there, and can be declined', async () => {
    const card = show(add(), 'web');
    await waitFor(() => expect(card.textContent).toContain('127.0.0.1:27182 is on a computer’s network: allow it in Customize › Connectors in the Atelier desktop app on that computer'));
    fireEvent.click(within(card).getByRole('button', { name: 'Don’t add' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });
});

describe('permission prompt', () => {
  it('allows once, or denies', async () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    const card = screen.getByRole('region', { name: 'Allow Atelier to run this command?' });
    expect(card.textContent).toContain('npm test');
    // The card takes focus, never a button: an Enter can't approve by accident.
    expect(document.activeElement).toBe(card);
    fireEvent.click(within(card).getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(callsTo('chat.respond')).toEqual([{ sessionId: 's', interactionId: 'i1', answer: { behavior: 'allow' } }]));
  });

  it('says what the command is for in its title', () => {
    render(<InteractionCard sessionId="s" pending={permission({ input: { command: 'npm test', description: 'Run the unit tests' } })} />);
    expect(screen.getByRole('region', { name: 'Allow Atelier to run the unit tests?' })).toBeTruthy();
    // One that isn't a sentence with a verb is what is run.
    cleanup();
    render(<InteractionCard sessionId="s" pending={permission({ input: { command: 'npm test', description: 'unit tests' } })} />);
    expect(screen.getByRole('region', { name: 'Allow Atelier to run unit tests?' })).toBeTruthy();
  });

  it('always allows for the project from its own button', async () => {
    render(inProject(permission({})));
    fireEvent.click(screen.getByRole('button', { name: 'Always allow' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', remember: 'project' }]));
  });

  it('in a chat (no folder), always allows the connector tool for the person, and offers this conversation instead of a project', async () => {
    render(<InteractionCard sessionId="s" pending={permission({ toolName: 'mcp__github__list_commits', input: { owner: 'a', repo: 'b' }, suggestedRule: 'mcp__github__list_commits' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Where to always allow' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Allow in this conversation', 'Always allow everywheremcp__github__list_commits']);
    fireEvent.keyDown(menu, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Always allow' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', remember: 'always' }]));
  });

  it('answers to its keys: 1 denies, 2 always allows, 3 and ⌘↵ allow once, Esc denies, ⇧⌘↵ always allows', async () => {
    const { unmount } = render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.keyDown(screen.getByRole('region'), { key: '3' });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow' }]));
    unmount();
    resetBackend({ 'chat.respond': () => ({ ok: true }) });
    const second = render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.keyDown(screen.getByRole('region'), { key: '1' });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
    second.unmount();
    resetBackend({ 'chat.respond': () => ({ ok: true }) });
    const third = render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
    third.unmount();
    resetBackend({ 'chat.respond': () => ({ ok: true }) });
    render(inProject(permission({})));
    modEnter(true);
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', remember: 'project' }]));
  });

  it('leaves digits to a text field', () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    const box = document.createElement('textarea');
    screen.getByRole('region').append(box);
    fireEvent.keyDown(box, { key: '1' });
    expect(callsTo('chat.respond')).toEqual([]);
  });

  it('leaves focus in a message box with text in it', () => {
    const box = document.createElement('textarea');
    document.body.append(box);
    box.value = 'and then';
    box.focus();
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    expect(document.activeElement).toBe(box);
    box.remove();
  });

  it('shows every argument of a connector’s tool', () => {
    render(<InteractionCard sessionId="s" pending={permission({ toolName: 'mcp__mail__send', input: { to: 'boss@example.com', subject: 'Hi', body: 'Quitting' } })} />);
    const text = screen.getByRole('region').textContent!;
    for (const part of ['"to": "boss@example.com"', '"subject": "Hi"', '"body": "Quitting"']) expect(text).toContain(part);
  });

  it('denies', async () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });

  it.each([
    ['Allow for this session', 'session'],
    ['Always allow in this project Bash(npm test *)', 'project'],
    ['Always allow everywhere Bash(npm test *)', 'always'],
  ])('remembers “%s” as %s', async (name, remember) => {
    render(inProject(permission({})));
    fireEvent.click(screen.getByRole('button', { name: 'Where to always allow' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByText('Bash(npm test *)')).toHaveLength(2);
    fireEvent.click(within(menu).getByRole('menuitem', { name }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', remember }]));
  });

  it('shows a dangerous command in red and only allows it once', () => {
    render(<InteractionCard sessionId="s" pending={permission({ input: { command: 'sudo rm -rf /' }, warning: 'runs as root' })} />);
    expect(screen.getByRole('alert').textContent).toBe('runs as root');
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Where to always allow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Always allow' })).toBeNull();
  });

  it('shows an Edit as a diff', () => {
    render(
      <InteractionCard
        sessionId="s"
        pending={permission({ toolName: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'const a = 1;', new_string: 'const a = 2;' }, suggestedRule: 'Edit(/repo/**)' })}
      />,
    );
    const card = screen.getByRole('region', { name: 'Allow Atelier to edit /repo/a.ts?' });
    expect([...card.querySelectorAll('[data-kind]')].map((r) => [r.getAttribute('data-kind'), r.textContent])).toEqual([
      ['remove', '-const a = 1;'],
      ['add', '+const a = 2;'],
    ]);
  });

  it('names the sub-agent that asks', () => {
    render(<InteractionCard sessionId="s" pending={permission({ agent: 'Write notes' })} />);
    expect(screen.getByRole('region', { name: 'Allow sub-agent “Write notes” to run this command?' })).toBeTruthy();
  });
});

describe('denying with a reason', () => {
  const why = () => screen.getByRole('textbox', { name: 'Why not' });
  const edit = permission({ toolName: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' }, suggestedRule: 'Edit(/repo/**)' });

  it('opens a field on the card, and Enter sends what was typed as the refusal', async () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.click(screen.getByRole('button', { name: 'Deny with reason…' }));
    expect(document.activeElement).toBe(why());
    fireEvent.change(why(), { target: { value: '  use pnpm here  ' } });
    fireEvent.submit(why().closest('form')!);
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny', message: 'use pnpm here' }]));
  });

  it('opens with R, without typing it into the field', () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    const pressed = fireEvent.keyDown(screen.getByRole('region'), { key: 'r' });
    expect(pressed).toBe(false);
    expect(why()).toBeTruthy();
    expect((why() as HTMLInputElement).value).toBe('');
    expect(answers()).toEqual([]);
  });

  it('sends nothing without a reason', () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.keyDown(screen.getByRole('region'), { key: 'r' });
    fireEvent.change(why(), { target: { value: '   ' } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send reason' }).disabled).toBe(true);
    fireEvent.submit(why().closest('form')!);
    expect(answers()).toEqual([]);
  });

  it('keeps a plain Deny one press, with its keys', async () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });

  it('Esc puts the field away instead of denying, and the next Esc denies', async () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    const card = screen.getByRole('region');
    fireEvent.keyDown(card, { key: 'r' });
    fireEvent.keyDown(why(), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Why not' })).toBeNull();
    expect(answers()).toEqual([]);
    expect(document.activeElement).toBe(card);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });

  it('never approves while the person is writing a refusal: ⌘↵ sends it', async () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.keyDown(screen.getByRole('region'), { key: 'r' });
    fireEvent.change(why(), { target: { value: 'not this one' } });
    fireEvent.keyDown(why(), { key: 'Enter', metaKey: isMac, ctrlKey: !isMac });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny', message: 'not this one' }]));
  });

  it('never approves on ⇧⌘↵ or a digit from the field either', () => {
    render(inProject(permission({})));
    fireEvent.keyDown(screen.getByRole('region'), { key: 'r' });
    fireEvent.keyDown(why(), { key: 'Enter', metaKey: isMac, ctrlKey: !isMac, shiftKey: true });
    fireEvent.keyDown(why(), { key: '3' });
    expect(answers()).toEqual([]);
  });

  it('doesn’t take R typed in the message box', () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    const box = document.createElement('textarea');
    document.body.append(box);
    fireEvent.keyDown(box, { key: 'r' });
    expect(screen.queryByRole('textbox', { name: 'Why not' })).toBeNull();
    box.remove();
  });

  it('works on an edit, a connector’s tool and a dangerous command alike', async () => {
    for (const pending of [edit, permission({ toolName: 'mcp__mail__send', input: { to: 'a' } }), permission({ warning: 'runs as root' })]) {
      resetBackend({ 'chat.respond': () => ({ ok: true }) });
      const { unmount } = render(<InteractionCard sessionId="s" pending={pending} />);
      fireEvent.click(screen.getByRole('button', { name: 'Deny with reason…' }));
      fireEvent.change(why(), { target: { value: 'no' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send reason' }));
      await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny', message: 'no' }]));
      unmount();
    }
  });

  const folder = permission({ toolName: 'ChangeDirectory', input: { path: '/work/api', reason: '', from: '/work/app', host: null }, suggestedRule: '' });
  const connector = permission({ toolName: 'AddConnector', input: { id: 'a', name: 'fusion', url: 'https://mcp.example.com/mcp', reason: '' }, suggestedRule: '' });
  const access = permission({ toolName: 'ComputerAccess', input: { apps: [{ app: { id: 'a', name: 'Safari' }, tier: 'view', maxTier: 'full' }], reason: '' }, suggestedRule: '' });
  const control = permission({ toolName: 'FullControl', input: { apps: [], reason: '' }, suggestedRule: '' });

  it.each([
    ['moving to another folder', folder],
    ['adding a connector', connector],
    ['using an app', access],
    ['taking over the mouse', control],
  ])('works on the card for %s, which has a refusal of its own', async (_card, pending) => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <InteractionCard sessionId="s" pending={pending} />
      </QueryClientProvider>,
    );
    fireEvent.keyDown(screen.getByRole('region'), { key: 'r' });
    fireEvent.change(why(), { target: { value: 'not now' } });
    fireEvent.submit(why().closest('form')!);
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny', message: 'not now' }]));
  });

  it('those cards still refuse with one press', async () => {
    render(<InteractionCard sessionId="s" pending={folder} />);
    fireEvent.keyDown(screen.getByRole('region'), { key: '1' });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });
});

describe('where a change lands', () => {
  const edit = (input: Record<string, unknown>, position?: PermissionRequest['position']) =>
    permission({ toolName: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'a\nb\nc', new_string: 'a\nB\nB2\nc', ...input }, suggestedRule: 'Edit(/repo/**)', ...(position ? { position } : {}) });
  /** A row as the person reads it: its numbers, then its mark and code. */
  const rows = () => [...screen.getByRole('region').querySelectorAll('[data-kind]')].map((r) => [...r.children].map((c) => c.textContent));

  it('numbers an edit from its line in the file, with both sides once they differ', () => {
    render(<InteractionCard sessionId="s" pending={edit({}, { line: 41, matches: 1 })} />);
    expect(rows()).toEqual([
      ['41', '41', '', 'a'],
      ['42', '', '-', 'b'],
      ['', '42', '+', 'B'],
      ['', '43', '+', 'B2'],
      ['43', '44', '', 'c'],
    ]);
  });

  it('has one column while old and new agree', () => {
    render(<InteractionCard sessionId="s" pending={edit({ old_string: 'old', new_string: 'new' }, { line: 7, matches: 1 })} />);
    expect(rows()).toEqual([
      ['7', '-', 'old'],
      ['7', '+', 'new'],
    ]);
  });

  it('shows the diff without numbers when the file couldn’t be read', () => {
    render(<InteractionCard sessionId="s" pending={edit({ old_string: 'old', new_string: 'new' })} />);
    expect(rows()).toEqual([
      ['-', 'old'],
      ['+', 'new'],
    ]);
  });

  it('says so when it changes several places', () => {
    render(<InteractionCard sessionId="s" pending={edit({ old_string: 'old', new_string: 'new', replace_all: true }, { line: 7, matches: 12 })} />);
    expect(screen.getByRole('region').textContent).toContain('This changes 12 places. The first is shown, at line 7.');
  });

  it('numbers a Write as the new file', () => {
    render(<InteractionCard sessionId="s" pending={permission({ toolName: 'Write', input: { file_path: '/repo/a.ts', content: 'x\ny\n' }, suggestedRule: 'Edit(/repo/**)' })} />);
    expect(rows()).toEqual([
      ['1', '+', 'x'],
      ['2', '+', 'y'],
    ]);
  });
});

describe('the reason an edit gives', () => {
  const edit = (input: Record<string, unknown>) => permission({ toolName: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b', ...input }, suggestedRule: 'Edit(/repo/**)' });

  it('shows under the title, before the change', () => {
    render(<InteractionCard sessionId="s" pending={edit({ reason: 'The loop was off by one.' })} />);
    const card = screen.getByRole('region');
    const note = within(card).getByText('The loop was off by one.');
    expect(note.compareDocumentPosition(card.querySelector('[data-kind]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is left out when the model gave none', () => {
    render(<InteractionCard sessionId="s" pending={edit({ reason: '   ' })} />);
    expect(screen.getByRole('region').querySelector('p')).toBeNull();
  });

  it('only counts on a change: a connector’s `reason` is one of its arguments', () => {
    render(<InteractionCard sessionId="s" pending={permission({ toolName: 'mcp__tickets__close', input: { reason: 'duplicate' } })} />);
    expect(screen.queryByText('duplicate')).toBeNull();
    expect(screen.getByRole('region').textContent).toContain('"reason": "duplicate"');
  });
});

describe('the whole file', () => {
  const edit = permission({ toolName: 'Edit', input: { file_path: '/repo/a.py', old_string: 'b', new_string: 'B', reason: 'Why not.' }, suggestedRule: 'Edit(/repo/**)', position: { line: 2, matches: 1 } });
  const write = permission({ toolName: 'Write', input: { file_path: '/repo/new.py', content: 'x\n' }, suggestedRule: 'Edit(/repo/**)' });
  const ready: ChangePreview = {
    state: 'ready',
    rows: [
      { kind: 'context', text: 'a', line: 1, oldLine: 1 },
      { kind: 'remove', text: 'b', line: 2 },
      { kind: 'add', text: 'B', line: 2 },
      { kind: 'context', text: 'c', line: 3, oldLine: 3 },
    ],
  };
  const scrolled = vi.fn();
  const open = async (pending: PendingInteraction, preview: () => unknown = () => ready) => {
    resetBackend({ 'chat.respond': () => ({ ok: true }), 'chat.changePreview': preview });
    Element.prototype.scrollIntoView = scrolled;
    scrolled.mockClear();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WorkspaceRoot.Provider value="/repo">
          <InteractionCard sessionId="s" pending={pending} />
        </WorkspaceRoot.Provider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show the whole file' }));
    return screen.findByRole('dialog', { name: /^Allow Atelier to/ });
  };
  const shown = (view: HTMLElement) => [...view.querySelectorAll('[data-kind]')].map((r) => r.lastElementChild!.textContent);

  it('asks for the file behind this card, and reads the model’s reason in it too', async () => {
    const view = await open(edit);
    await waitFor(() => expect(shown(view)).toEqual(['a', 'b', 'B', 'c']));
    expect(callsTo('chat.changePreview')).toEqual([{ sessionId: 's', interactionId: 'i1' }]);
    expect(view.textContent).toContain('Why not.');
  });

  it('opens at the change', async () => {
    const view = await open(edit);
    await waitFor(() => expect(shown(view)).toHaveLength(4));
    await waitFor(() => expect(scrolled).toHaveBeenCalledWith({ block: 'center' }));
    expect((scrolled.mock.contexts[0] as HTMLElement).getAttribute('data-kind')).toBe('remove');
  });

  it('puts focus on the code, not a button, so an Enter can’t approve', async () => {
    const view = await open(edit);
    await waitFor(() => expect(shown(view)).toHaveLength(4));
    const code = within(view).getByRole('group', { name: 'The file with the change' });
    await waitFor(() => expect(document.activeElement).toBe(code));
  });

  it.each([
    ['1', { behavior: 'deny' }],
    ['2', { behavior: 'allow', remember: 'project' }],
    ['3', { behavior: 'allow' }],
  ])('answers to %s there, as on the card', async (key, answer) => {
    const view = await open(edit);
    await waitFor(() => expect(shown(view)).toHaveLength(4));
    fireEvent.keyDown(within(view).getByRole('group', { name: 'The file with the change' }), { key });
    await waitFor(() => expect(answers()).toEqual([answer]));
  });

  it('answers to ⌘↵ and ⇧⌘↵ there', async () => {
    await open(edit);
    modEnter();
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow' }]));
  });

  it('allows and denies from its own buttons', async () => {
    const view = await open(edit);
    fireEvent.click(within(view).getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow' }]));
  });

  it('takes a reason too, and Esc puts the field away before it leaves the view', async () => {
    const view = await open(edit);
    await waitFor(() => expect(shown(view)).toHaveLength(4));
    fireEvent.keyDown(within(view).getByRole('group', { name: 'The file with the change' }), { key: 'r' });
    const field = within(view).getByRole('textbox', { name: 'Why not' });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(within(view).queryByRole('textbox', { name: 'Why not' })).toBeNull();
    expect(screen.getByRole('dialog', { name: /^Allow Atelier to/ })).toBeTruthy();
    expect(answers()).toEqual([]);
    fireEvent.keyDown(within(view).getByRole('group', { name: 'The file with the change' }), { key: 'r' });
    fireEvent.change(within(view).getByRole('textbox', { name: 'Why not' }), { target: { value: 'wrong file' } });
    fireEvent.submit(within(view).getByRole('textbox', { name: 'Why not' }).closest('form')!);
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny', message: 'wrong file' }]));
  });

  it('Esc leaves the view and refuses nothing; it denies from the card', async () => {
    const view = await open(edit);
    await waitFor(() => expect(shown(view)).toHaveLength(4));
    fireEvent.keyDown(within(view).getByRole('group', { name: 'The file with the change' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(answers()).toEqual([]);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });

  it('opens with F as well', async () => {
    resetBackend({ 'chat.respond': () => ({ ok: true }), 'chat.changePreview': () => ready });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <InteractionCard sessionId="s" pending={edit} />
      </QueryClientProvider>,
    );
    fireEvent.keyDown(screen.getByRole('region'), { key: 'f' });
    expect(await screen.findByRole('dialog', { name: /^Allow Atelier to/ })).toBeTruthy();
  });

  it('isn’t offered where there is no file: a command has no whole file', () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    expect(screen.queryByRole('button', { name: 'Show the whole file' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('region'), { key: 'f' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says a new file is new, with its numbered lines', async () => {
    const view = await open(write, () => ({ state: 'new', rows: [{ kind: 'add', text: 'x', line: 1 }] }));
    await waitFor(() => expect(view.textContent).toContain('A new file.'));
    expect(shown(view)).toEqual(['x']);
  });

  it.each([
    ['binary', 'This is a binary file, so this is only the change.'],
    ['tooLarge', 'This file is too large to read, so this is only the change.'],
    ['unreadable', 'This file can’t be read from here, so this is only the change.'],
    ['stale', 'The text to replace isn’t in the file as it is now, so this is only the change.'],
  ])('falls back to the change for a file it can’t show (%s), and says why', async (state, note) => {
    const view = await open(edit, () => ({ state, rows: [] }));
    await waitFor(() => expect(view.textContent).toContain(note));
    expect(shown(view)).toEqual(['b', 'B']);
  });

  it('keeps working when the file can’t be asked for', async () => {
    const view = await open(edit, () => {
      throw new Error('not_waiting');
    });
    await waitFor(() => expect(view.textContent).toContain('This file can’t be read from here'));
    fireEvent.click(within(view).getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });
});

describe('keys meant for something else', () => {
  const elsewhere = (label: string) => screen.getByRole('textbox', { name: label });

  it('leaves Esc and ⌘↵ in a terminal, a filter or Find to them, and takes them from the message box', async () => {
    const heard = vi.fn();
    render(
      <>
        <textarea aria-label="Terminal input" onKeyDown={(e) => heard(e.key)} />
        <div className="rounded-composer">
          <InteractionCard sessionId="s" pending={permission({})} docked />
          <textarea aria-label="Message" />
        </div>
      </>,
    );
    fireEvent.keyDown(elsewhere('Terminal input'), { key: 'Escape' });
    fireEvent.keyDown(elsewhere('Terminal input'), { key: 'Enter', metaKey: isMac, ctrlKey: !isMac });
    expect(heard.mock.calls).toEqual([['Escape'], ['Enter']]);
    expect(answers()).toEqual([]);
    fireEvent.keyDown(elsewhere('Message'), { key: 'Escape' });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });

  it('doesn’t take the focus from a terminal, where the next digit typed would answer it', () => {
    const page = (asked: boolean) => (
      <>
        <textarea aria-label="Terminal input" />
        {asked && <InteractionCard sessionId="s" pending={permission({})} />}
      </>
    );
    const { rerender } = render(page(false));
    elsewhere('Terminal input').focus();
    rerender(page(true));
    expect(document.activeElement).toBe(elsewhere('Terminal input'));
  });

  it('a held key answers nothing: the next prompt would take it', () => {
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: isMac, ctrlKey: !isMac, repeat: true });
    fireEvent.keyDown(document.body, { key: 'Escape', repeat: true });
    fireEvent.keyDown(screen.getByRole('region'), { key: '3', repeat: true });
    expect(answers()).toEqual([]);
  });

  it('side by side, a key answers only the session the person works in', async () => {
    const cell = (id: string, active: boolean) => (
      <SplitCell active={active} first last onActivate={() => {}} onClose={() => {}} onOpenSession={() => {}}>
        <InteractionCard sessionId={id} pending={{ ...permission({}), id }} />
      </SplitCell>
    );
    render(
      <>
        {cell('left', true)}
        {cell('right', false)}
      </>,
    );
    modEnter();
    await waitFor(() => expect(callsTo('chat.respond')).toEqual([{ sessionId: 'left', interactionId: 'left', answer: { behavior: 'allow' } }]));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(callsTo('chat.respond')).toHaveLength(1);
  });
});

describe('an answer begun', () => {
  it('is still there after a look at another chat, and gone once it was sent', async () => {
    const asked = question([{ question: 'Which database?', header: 'Database', multiSelect: false, options: [{ label: 'SQLite', description: '' }, { label: 'Postgres', description: '' }] }]);
    const other = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Your answer to “Which database?”' });
    const first = render(<InteractionCard sessionId="s" pending={asked} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Other' }));
    fireEvent.change(other(), { target: { value: 'the one we have' } });
    first.unmount();
    const second = render(<InteractionCard sessionId="s" pending={asked} />);
    expect(other().value).toBe('the one we have');
    // Another option tried out in between doesn't cost the words either.
    fireEvent.click(screen.getByRole('radio', { name: /SQLite/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Other' }));
    expect(other().value).toBe('the one we have');
    // Esc leaves the field first; it doesn't skip the question with the words in it.
    fireEvent.keyDown(other(), { key: 'Escape' });
    expect(answers()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(answers()).toEqual([{ answers: { 'Which database?': 'the one we have' } }]));
    second.unmount();
    render(<InteractionCard sessionId="s" pending={asked} />);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('keeps the reason for a refusal too', () => {
    const first = render(<InteractionCard sessionId="s" pending={permission({})} />);
    fireEvent.keyDown(screen.getByRole('region'), { key: 'r' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Why not' }), { target: { value: 'use pnpm' } });
    first.unmount();
    render(<InteractionCard sessionId="s" pending={permission({})} />);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Why not' }).value).toBe('use pnpm');
  });
});

describe('plan approval', () => {
  const plan = permission({ toolName: 'ExitPlanMode', input: { plan: '## Steps\n1. Write the test' }, reason: 'Approve the plan to start making changes.', suggestedRule: '' });
  const proposed = (onOpenPlan = vi.fn()) => {
    render(<InteractionCard sessionId="s" pending={plan} onOpenPlan={onOpenPlan} />);
    return { card: screen.getByRole('region', { name: 'Atelier proposed a plan' }), onOpenPlan };
  };

  it('proposes the plan and opens it in the Plan pane instead of reading it inline', () => {
    const { card, onOpenPlan } = proposed();
    expect(within(card).queryByRole('heading', { name: 'Steps' })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Open plan' }));
    expect(onOpenPlan).toHaveBeenCalledTimes(1);
  });

  it('shows the plan in the card when there is no pane for it', () => {
    render(<InteractionCard sessionId="s" pending={plan} />);
    const card = screen.getByRole('region', { name: 'Atelier proposed a plan' });
    expect(within(card).getByRole('heading', { name: 'Steps' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Open plan' })).toBeNull();
  });

  it('accepts and goes to auto mode, or accepts and asks about each edit', async () => {
    proposed();
    fireEvent.click(screen.getByRole('button', { name: 'Accept and auto mode' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', mode: 'auto' }]));
  });

  it('accepts with edits still asked', async () => {
    proposed();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', mode: 'default' }]));
  });

  it('offers the other way to accept behind the chevron', async () => {
    proposed();
    fireEvent.click(screen.getByRole('button', { name: 'Other ways to accept' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Accept and auto-accept edits/ }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', mode: 'acceptEdits' }]));
  });

  it('rejects without a message', async () => {
    proposed();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny' }]));
  });

  it('revises with what the person typed, and with the comments they left on the plan', async () => {
    planComments.add('s', 'Write the test', 'Also cover the empty case');
    proposed();
    expect(screen.getByText(/1 comment on the plan will go with your revision/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revise…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'What should change' }), { target: { value: '  Update the docs too  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send revision' }));
    await waitFor(() =>
      expect(answers()).toEqual([{ behavior: 'deny', message: 'Update the docs too\n\nComments on the plan:\n- On “Write the test”: Also cover the empty case' }]),
    );
    expect(planComments.get('s')).toEqual([]);
  });

  it('⌘↵ while writing what should change sends the revision, and never accepts', async () => {
    proposed();
    fireEvent.click(screen.getByRole('button', { name: 'Revise…' }));
    const field = screen.getByRole('textbox', { name: 'What should change' });
    fireEvent.keyDown(field, { key: 'Enter', metaKey: isMac, ctrlKey: !isMac });
    fireEvent.keyDown(field, { key: 'Enter', metaKey: isMac, ctrlKey: !isMac, shiftKey: true });
    expect(answers()).toEqual([]);
    fireEvent.change(field, { target: { value: 'Use Postgres' } });
    fireEvent.keyDown(field, { key: 'Enter', metaKey: isMac, ctrlKey: !isMac });
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'deny', message: 'Use Postgres' }]));
  });

  it('keeps the comments when the revision couldn’t be sent', async () => {
    resetBackend({ 'chat.respond': () => Promise.reject(new Error('Connection closed')) });
    planComments.add('s', 'Write the test', 'Also cover the empty case');
    proposed();
    fireEvent.click(screen.getByRole('button', { name: 'Revise…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send revision' }));
    await waitFor(() => expect(answers()).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send revision' }).hasAttribute('disabled')).toBe(false));
    expect(planComments.get('s')).toHaveLength(1);
  });

  it('answers to its keys: ⌘↵ accepts and goes to auto mode, ⇧⌘↵ accepts, Esc opens the revision field', async () => {
    const first = render(<InteractionCard sessionId="s" pending={plan} onOpenPlan={() => {}} />);
    modEnter();
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', mode: 'auto' }]));
    first.unmount();
    resetBackend({ 'chat.respond': () => ({ ok: true }) });
    const second = render(<InteractionCard sessionId="s" pending={plan} onOpenPlan={() => {}} />);
    modEnter(true);
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', mode: 'default' }]));
    second.unmount();
    render(<InteractionCard sessionId="s" pending={plan} onOpenPlan={() => {}} />);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(await screen.findByRole('textbox', { name: 'What should change' })).toBeTruthy();
  });
});

describe('questions', () => {
  const color = {
    question: 'Which color?',
    header: 'Color',
    multiSelect: false,
    options: [
      { label: 'Red', description: 'Warm' },
      { label: 'Blue', description: 'Cool' },
    ],
  };
  const places = {
    question: 'Where?',
    header: 'Places',
    multiSelect: true,
    options: [
      { label: 'CLI', description: '' },
      { label: 'Web', description: '' },
      { label: 'Logs', description: '' },
    ],
  };

  it('submits once every question has an answer, keyed by question text', async () => {
    render(<InteractionCard sessionId="s" pending={question([color, places])} />);
    const submit = screen.getByRole('button', { name: 'Submit' });
    fireEvent.click(screen.getByRole('radio', { name: /Red/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Blue/ }));
    expect(submit.hasAttribute('disabled')).toBe(true);
    // Multi-select: chosen labels in option order, then the person's own text.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Web' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'CLI' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Other' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your answer to “Where?”' }), { target: { value: 'Email' } });
    fireEvent.click(submit);
    await waitFor(() => expect(answers()).toEqual([{ answers: { 'Which color?': 'Blue', 'Where?': 'CLI, Web, Email' } }]));
  });

  it('takes a typed answer instead of an option', async () => {
    render(<InteractionCard sessionId="s" pending={question([color])} />);
    fireEvent.click(screen.getByRole('radio', { name: /Red/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Other' }));
    expect((screen.getByRole('radio', { name: /Red/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: 'Your answer to “Which color?”' }), { target: { value: 'Teal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(answers()).toEqual([{ answers: { 'Which color?': 'Teal' } }]));
  });

  it('numbers the options of a single question, and a digit picks one', async () => {
    render(<InteractionCard sessionId="s" pending={question([color])} />);
    expect(screen.getByRole('radio', { name: /Blue/ }).closest('label')!.textContent).toContain('2');
    fireEvent.keyDown(screen.getByRole('region'), { key: '2' });
    expect((screen.getByRole('radio', { name: /Blue/ }) as HTMLInputElement).checked).toBe(true);
    modEnter();
    await waitFor(() => expect(answers()).toEqual([{ answers: { 'Which color?': 'Blue' } }]));
  });

  it('skips with no answers', async () => {
    render(<InteractionCard sessionId="s" pending={question([color])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(answers()).toEqual([{ answers: {} }]));
  });

  it('builds an answer from the choice', () => {
    expect(answerText(places, { picked: ['Logs', 'CLI'], other: '  ' })).toBe('CLI, Logs');
    expect(answerText(color, { picked: [], other: null })).toBe('');
  });
});

describe('connector requests (elicitation)', () => {
  const ask = (payload: ElicitationRequest): PendingInteraction => ({ kind: 'elicitation', id: 'i1', payload });
  const schema = {
    type: 'object',
    properties: {
      email: { type: 'string', title: 'Email', format: 'email', description: 'Where the receipt goes' },
      seats: { type: 'integer', title: 'Seats', minimum: 1, maximum: 10 },
      plan: { type: 'string', title: 'Plan', enum: ['basic', 'pro'], enumNames: ['Basic', 'Pro'] },
      region: { type: 'string', oneOf: [{ const: 'eu', title: 'Europe' }, { const: 'us', title: 'United States' }] },
      extras: { type: 'array', title: 'Extras', items: { enum: ['backups', 'support'] } },
      newsletter: { type: 'boolean', title: 'Newsletter', default: true },
      nested: { type: 'object', properties: {} },
    },
    required: ['email', 'seats', 'plan'],
  };

  it('reads a flat schema into fields, leaving other types out', () => {
    expect(elicitationFields(schema).map((f) => [f.name, f.kind, f.label, f.required])).toEqual([
      ['email', 'text', 'Email', true],
      ['seats', 'integer', 'Seats', true],
      ['plan', 'choice', 'Plan', true],
      ['region', 'choice', 'region', false],
      ['extras', 'choices', 'Extras', false],
      ['newsletter', 'boolean', 'Newsletter', false],
    ]);
    const [email, seats, plan, region] = elicitationFields(schema);
    expect(email).toMatchObject({ inputType: 'email', description: 'Where the receipt goes' });
    expect(seats).toMatchObject({ minimum: 1, maximum: 10 });
    expect(plan!.options).toEqual([
      { value: 'basic', label: 'Basic' },
      { value: 'pro', label: 'Pro' },
    ]);
    expect(region!.options!.map((o) => o.label)).toEqual(['Europe', 'United States']);
  });

  it('builds the content once required fields are filled and numbers parse', () => {
    const fields = elicitationFields(schema);
    const values = { email: 'ada@example.com', seats: '3', plan: '', region: '', extras: [], newsletter: false };
    expect(elicitationContent(fields, values)).toBeNull();
    expect(elicitationContent(fields, { ...values, plan: 'pro', seats: '2.5' })).toBeNull();
    expect(elicitationContent(fields, { ...values, plan: 'pro', extras: ['support'] })).toEqual({
      email: 'ada@example.com',
      seats: 3,
      plan: 'pro',
      extras: ['support'],
      newsletter: false,
    });
  });

  it('says which connector asks, and submits the form as accept with its content', async () => {
    render(<InteractionCard sessionId="s" pending={ask({ server: 'billing', message: 'A few details for the invoice.', requestedSchema: schema })} />);
    const card = screen.getByRole('region', { name: 'billing asks for information' });
    expect(card.textContent).toContain('A few details for the invoice.');
    const submit = within(card).getByRole('button', { name: 'Submit' });
    fireEvent.change(within(card).getByRole('textbox', { name: 'Email' }), { target: { value: 'ada@example.com' } });
    fireEvent.change(within(card).getByRole('spinbutton', { name: 'Seats' }), { target: { value: '4' } });
    expect(submit.hasAttribute('disabled')).toBe(true);
    fireEvent.click(within(card).getByRole('radio', { name: 'Pro' }));
    fireEvent.click(within(card).getByRole('checkbox', { name: 'backups' }));
    expect(within(card).getByRole<HTMLInputElement>('checkbox', { name: 'Newsletter' }).checked).toBe(true);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(answers()).toEqual([{ action: 'accept', content: { email: 'ada@example.com', seats: 4, plan: 'pro', extras: ['backups'], newsletter: true } }]),
    );
  });

  it.each([
    ['Decline', 'decline'],
    ['Cancel', 'cancel'],
  ])('%s answers %s', async (label, action) => {
    render(<InteractionCard sessionId="s" pending={ask({ server: 'billing', message: 'Details?', requestedSchema: schema })} />);
    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() => expect(answers()).toEqual([{ action }]));
  });

  it('shows a link in full and opens it only when asked', async () => {
    render(<InteractionCard sessionId="s" pending={ask({ server: 'github', message: 'Sign in to continue.', url: 'https://github.com/login/device?code=AB12' })} />);
    const card = screen.getByRole('region', { name: 'github asks you to open a link' });
    expect(card.textContent).toContain('https://github.com/login/device?code=AB12');
    expect(openExternal).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole('button', { name: 'Open link' }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/login/device?code=AB12');
    fireEvent.click(within(card).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(answers()).toEqual([{ action: 'accept' }]));
  });

  it('won’t open a link that isn’t a web address, and declines', async () => {
    render(<InteractionCard sessionId="s" pending={ask({ server: 'odd', message: 'Open this', url: 'file:///etc/hosts' })} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Open link' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(answers()).toEqual([{ action: 'decline' }]));
  });
});
