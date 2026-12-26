/**
 * Atelier opened as `http://192.168.1.20:7340`, the address self-hosting sets up by default: browsers leave out there
 * what they keep to https and localhost, which is where every other test runs.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newId } from './new-id.ts';

const kept = { crypto: globalThis.crypto, exec: document.execCommand };
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('crypto', { getRandomValues: kept.crypto.getRandomValues.bind(kept.crypto) });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.execCommand = kept.exec;
});

it('the whole app loads', async () => {
  expect(crypto.randomUUID).toBeUndefined();
  const { router } = await import('../app/router.tsx');
  expect(router).toBeTruthy();
}, 60_000);

it('makes ids that are UUIDs, each its own', () => {
  const ids = Array.from({ length: 50 }, newId);
  for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(new Set(ids).size).toBe(50);
});

it('Copy copies, shows its check and leaves the focus where it was', async () => {
  const { CopyButton } = await import('../features/chat/copy-button.tsx');
  let copied = '';
  document.execCommand = () => {
    copied = (document.activeElement as HTMLTextAreaElement).value;
    return true;
  };
  render(<CopyButton text="npm test" />);
  const button = screen.getByRole('button', { name: 'Copy' });
  button.focus();
  fireEvent.click(button);
  expect(await screen.findByRole('button', { name: 'Copied' })).toBe(document.activeElement);
  expect(copied).toBe('npm test');
  expect(document.querySelector('textarea')).toBeNull();
});

it('Copy says so when the browser refuses', async () => {
  const { CopyButton } = await import('../features/chat/copy-button.tsx');
  const { Toaster } = await import('../components/ui/index.ts');
  document.execCommand = () => false;
  render(
    <>
      <CopyButton text="npm test" />
      <Toaster />
    </>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  expect(await screen.findByText('Couldn’t copy to the clipboard.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
});
