import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { defaultUserPrefs, type SettingsPath } from '@atelier/protocol';
import { setPath } from '../../lib/json-path.ts';
import { InstructionsField } from './instructions-field.tsx';
import { emit, resetBackend } from './test-backend.ts';
import { useDraftText, usePref } from './use-setting.ts';

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('./test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

/** Answers waiting to be given, in the order they were asked for. */
let answers: { resolve(value: unknown): void; reject(error: Error): void }[] = [];
const wait = () => new Promise<unknown>((resolve, reject) => answers.push({ resolve, reject }));
const mount = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  answers = [];
  resetBackend({});
});

describe('a text that saves by itself', () => {
  /** A value that only the backend's answer changes, as the account's name. */
  function Name() {
    const [value, setValue] = useState('Ada');
    const draft = useDraftText({ value, set: () => wait().then((v) => (setValue(v as string), true), () => false) });
    return <input aria-label="Name" {...draft} />;
  }
  const field = () => screen.getByLabelText('Name') as HTMLInputElement;
  const leaveWith = (text: string) => {
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: text } });
    fireEvent.blur(field());
  };

  it('stays as typed while it is saved, then shows what was kept', async () => {
    render(<Name />);
    leaveWith('Ada Lovelace ');
    expect(field().value).toBe('Ada Lovelace ');
    await act(async () => answers[0]!.resolve('Ada Lovelace'));
    expect(field().value).toBe('Ada Lovelace');
  });

  it('stays as typed when the save failed, and leaving the field again tries again', async () => {
    render(<Name />);
    leaveWith('Ada Lovelace');
    await act(async () => answers[0]!.reject(new Error('The connection was lost')));
    expect(field().value).toBe('Ada Lovelace');
    fireEvent.focus(field());
    fireEvent.blur(field());
    expect(answers).toHaveLength(2);
  });
});

describe('two preferences changed quickly', () => {
  function Two() {
    const finished = usePref<boolean>(['notifications', 'taskFinished']);
    const needed = usePref<boolean>(['notifications', 'permissionNeeded']);
    return [finished, needed].map((s, i) => (
      <button key={i} onClick={() => void s.set(false)}>
        {String(s.value)}
      </button>
    ));
  }

  it('don’t take each other back while the answers come in', async () => {
    let kept = defaultUserPrefs();
    resetBackend({ 'prefs.get': () => kept, 'prefs.set': ({ path, value }: { path: SettingsPath; value: unknown }) => wait().then(() => (kept = setPath(kept, path, value))) });
    mount(<Two />);
    const states = () => screen.getAllByRole('button').map((b) => b.textContent);
    await waitFor(() => expect(states()).toEqual(['true', 'true']));
    fireEvent.click(screen.getAllByRole('button')[0]!);
    fireEvent.click(screen.getAllByRole('button')[1]!);
    await waitFor(() => expect(states()).toEqual(['false', 'false']));
    await act(async () => answers[0]!.resolve(null));
    expect(states()).toEqual(['false', 'false']);
    // A failed one is taken back, alone.
    await act(async () => answers[1]!.reject(new Error('no')));
    await waitFor(() => expect(states()).toEqual(['false', 'true']));
    emit('prefs.changed', kept);
  });
});

describe('instructions saved by hand', () => {
  function Instructions({ onSave }: { onSave(value: string): Promise<boolean> }) {
    const [saved, setSaved] = useState('old');
    return <InstructionsField label={{ 'aria-labelledby': 'x' }} draftKey="test" saved={saved} max={100} placeholder="Instructions" onSave={(v) => (setSaved(v), onSave(v))} />;
  }
  const box = () => screen.getByPlaceholderText('Instructions') as HTMLTextAreaElement;

  it('keep what is typed while they are being saved', async () => {
    mount(<Instructions onSave={() => wait().then(() => true)} />);
    fireEvent.change(box(), { target: { value: 'old one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.change(box(), { target: { value: 'old one two' } });
    await act(async () => answers[0]!.resolve(true));
    expect(box().value).toBe('old one two');
    expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
  });

  it('keep an unsaved draft when their page is left', async () => {
    function Pages() {
      const [on, setOn] = useState(true);
      return (
        <>
          <button onClick={() => setOn(!on)}>Other page</button>
          {on && <Instructions onSave={async () => true} />}
        </>
      );
    }
    mount(<Pages />);
    fireEvent.change(box(), { target: { value: 'half a thought' } });
    fireEvent.click(screen.getByText('Other page'));
    fireEvent.click(screen.getByText('Other page'));
    expect(box().value).toBe('half a thought');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(box().value).toBe('old');
  });
});
