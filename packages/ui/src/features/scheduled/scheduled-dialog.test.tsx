import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { ScheduledDialog } from './scheduled-dialog.tsx';

function Page() {
  const [open, setOpen] = useState(true);
  return <ScheduledDialog open={open} onOpenChange={setOpen} />;
}

it('asks before Escape throws away a task being written, and not for an untouched form', async () => {
  const { unmount } = render(<Page />);
  fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Morning news' } });
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(await screen.findByRole('alertdialog', { name: 'Discard your changes?' })).toBeTruthy();
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Morning news');
  unmount();

  render(<Page />);
  await screen.findByLabelText('Title');
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
