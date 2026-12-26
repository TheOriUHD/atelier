import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { InlineText } from './project-view.tsx';

vi.mock('../../components/ui/toaster.tsx', async (importOriginal) => ({ ...(await importOriginal<object>()), toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const field = () => screen.getByLabelText('Project name') as HTMLTextAreaElement;

it('keeps a project’s name as typed when saving it failed, and what is typed while it saves', async () => {
  const answers: { resolve(): void; reject(e: Error): void }[] = [];
  const onSave = vi.fn(() => new Promise<void>((resolve, reject) => answers.push({ resolve, reject })));
  render(<InlineText label="Project name" value="Garden" maxLength={120} required onSave={onSave} className="" />);
  fireEvent.focus(field());
  fireEvent.change(field(), { target: { value: 'Garden shed' } });
  fireEvent.blur(field());
  await act(async () => answers[0]!.reject(new Error('The connection was lost')));
  expect(field().value).toBe('Garden shed');

  fireEvent.focus(field());
  fireEvent.blur(field());
  expect(onSave).toHaveBeenLastCalledWith('Garden shed');
  fireEvent.focus(field());
  fireEvent.change(field(), { target: { value: 'Garden shed plans' } });
  await act(async () => answers[1]!.resolve());
  expect(field().value).toBe('Garden shed plans');
});
