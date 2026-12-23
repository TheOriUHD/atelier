import { expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { missingIcons, renderWidget } from '../../../artifact-runtime/widget.tsx';

it('has a drawing for every icon a widget may use', () => expect(missingIcons()).toEqual([]));

it('loads, draws every size and answers taps', async () => {
  const root = document.body.appendChild(document.createElement('div'));
  const kept = vi.fn();
  const effect = vi.fn(async (kind: string, payload: unknown) => (kind === 'copy' ? (kept(payload), { state: '{"taps":3}', feed: null }) : { status: 200, body: '{"n":5}' }));
  const code = `widget({ hosts: ['a.example'], state: { taps: 0 }, async load() { return (await fetch('https://a.example/')).json(); },
    actions: { add(ctx, by) { ctx.state.taps += by; } },
    view: (ctx) => VStack(Text('n ' + (ctx.data ? ctx.data.n : '?')), Text('taps ' + ctx.state.taps), ctx.size === 'small' && Button({ do: 'add', with: 2 }, Text('Add'))) })`;
  act(() => void renderWidget(code, root, false, effect));
  await waitFor(() => expect(screen.getAllByText('n 5')).toHaveLength(5));
  const add = screen.getByRole('button', { name: 'Add' });
  add.click();
  add.click();
  await waitFor(() => expect(screen.getAllByText('taps 7')).toHaveLength(5));
  // Where the person's own widget stood, and what was tapped is kept for it.
  expect(kept.mock.calls.map(([p]) => p)).toEqual([{}, { state: '{"taps":5}' }, { state: '{"taps":7}' }]);
});
