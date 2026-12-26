import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../../components/ui/index.ts';
import { backend, callsTo, model, resetBackend } from '../settings/test-backend.ts';
import { Composer } from './composer.tsx';
import type { SlashCommand } from './composer-menu.tsx';
import { loopCommand } from './session-view.tsx';
import { QuoteTile } from './quote.tsx';
import { useAttachments } from './use-attachments.ts';

vi.mock('../../components/ui/index.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../components/ui/index.ts')>();
  return { ...original, toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }) };
});
vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const ref = { id: 'f', name: 'shot.png', mime: 'image/png', size: 1, blob: 'b1', kind: 'upload', tokens: null, createdAt: 0 };
const picture = (name = 'shot.png') => new File(['x'], name, { type: 'image/png' });

/** The box with its real attachments. */
function setup(streaming = false, commands: SlashCommand[] = []) {
  const onSubmit = vi.fn();
  const onStop = vi.fn();
  function Box() {
    const attachments = useAttachments();
    return <Composer variant="reply" attachments={attachments} model={model('fake', 'm')} streaming={streaming} commands={commands} onSubmit={onSubmit} onStop={onStop} />;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Box />
    </QueryClientProvider>,
  );
  const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
  /** Whether the box left the paste to the browser. */
  const paste = (files: File[], text = '') => {
    const event = createEvent.paste(box, { clipboardData: { files, getData: (type: string) => (type === 'text/plain' ? text : '') } });
    fireEvent(box, event);
    return !event.defaultPrevented;
  };
  return { box, onSubmit, onStop, paste };
}

beforeEach(() => {
  resetBackend({ 'files.upload': () => ref });
  vi.mocked(toast.error).mockClear();
});

describe('a command that fails', () => {
  it('is back in the box, and one that worked is not', async () => {
    backend.handlers['loops.start'] = () => {
      throw new Error('No connection');
    };
    const { box } = setup(false, [loopCommand('s1', () => undefined)]);
    const run = (text: string) => {
      fireEvent.change(box, { target: { value: text } });
      fireEvent.keyDown(box, { key: 'Enter' });
    };
    run('/loop 5m look at the build');
    expect(box.value).toBe('');
    await waitFor(() => expect(box.value).toBe('/loop 5m look at the build'));
    backend.handlers['loops.start'] = () => ({ intervalMs: 300_000 });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(box.value).toBe('');
  });
});

describe('sending with a file', () => {
  it('Enter during the upload sends once it is done; the button is not Stop while there is something in the box', async () => {
    let done!: () => void;
    backend.handlers['files.upload'] = () => new Promise((resolve) => (done = () => resolve(ref)));
    const { box, onSubmit, onStop, paste } = setup(true);
    paste([picture()]);
    fireEvent.change(box, { target: { value: 'what is this?' } });
    await waitFor(() => expect(done).toBeTypeOf('function'));
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => done());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledExactlyOnceWith('what is this?'));
    expect(onStop).not.toHaveBeenCalled();
    expect(box.value).toBe('');
  });

  it('a picture that failed says why, holds the message back and can be tried again', async () => {
    backend.handlers['files.upload'] = () => {
      throw new Error('No room left');
    };
    const { box, onSubmit, paste } = setup();
    paste([picture()]);
    expect(await screen.findByText('No room left')).toBeTruthy();
    fireEvent.change(box, { target: { value: 'what is this?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box.value).toBe('what is this?');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('“shot.png” couldn’t be attached'));
    backend.handlers['files.upload'] = () => ref;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('No room left')).toBeNull());
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('what is this?'));
  });

  it('can be removed without a mouse to point with', async () => {
    const { paste } = setup();
    paste([picture()]);
    expect((await screen.findByRole('button', { name: 'Remove shot.png' })).className).toContain('[@media(hover:none)]:flex');
    await waitFor(() => expect(callsTo('files.upload')).toHaveLength(1));
    render(<QuoteTile text="a passage" onRemove={() => {}} />);
    expect(screen.getByRole('button', { name: 'Remove quoted text' }).className).toContain('[@media(hover:none)]:flex');
  });
});

describe('pasting', () => {
  it('takes the text of copied cells, not the picture Excel puts beside it', () => {
    const { paste } = setup();
    expect(paste([picture('image.png')], 'Name\tPrice\nLamp\t20')).toBe(true);
    expect(callsTo('files.upload')).toEqual([]);
  });

  it('takes a copied picture or file, also when its name or address comes along', async () => {
    const { paste } = setup();
    expect(paste([picture()])).toBe(false);
    expect(paste([picture()], 'shot.png')).toBe(false);
    expect(paste([picture('image.png')], 'https://example.com/a.png')).toBe(false);
    await waitFor(() => expect(callsTo('files.upload')).toHaveLength(3));
  });
});

describe('Enter while a word is being composed', () => {
  it('takes the word and sends nothing, also in Safari, which says the composition is over', () => {
    const { box, onSubmit } = setup();
    fireEvent.change(box, { target: { value: 'にほん' } });
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 13 });
    expect(onSubmit).toHaveBeenCalledWith('にほん');
  });
});
