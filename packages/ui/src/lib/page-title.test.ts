import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { sessionPageTitle, usePageTitle } from './page-title.ts';

it('names the tab after the open chat, follows a new name, and gives it back', () => {
  document.title = 'Atelier';
  const { rerender, unmount } = renderHook(({ name }: { name: string | null }) => usePageTitle(name), { initialProps: { name: null as string | null } });
  expect(document.title).toBe('Atelier');
  rerender({ name: 'Heat pumps' });
  expect(document.title).toBe('Heat pumps — Atelier');
  rerender({ name: 'Heat pumps compared' });
  expect(document.title).toBe('Heat pumps compared — Atelier');
  unmount();
  expect(document.title).toBe('Atelier');
});

it('keeps a temporary chat’s name out of the browser’s history', () => {
  expect(sessionPageTitle({ mode: 'chat', title: 'Secret', temporary: 'private' } as never)).toBe('Temporary chat');
  expect(sessionPageTitle({ mode: 'chat', title: '' } as never)).toBe('New chat');
  expect(sessionPageTitle({ mode: 'code', title: '' } as never)).toBe('New session');
  expect(sessionPageTitle(null)).toBeNull();
});
