import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useUi } from '../../lib/ui-store.ts';
import { FindBar } from './find-bar.tsx';
import { useFollowScroll } from './session-view.tsx';

/** A conversation as the pages draw it: drawn again with every word of a reply. */
function Page({ words, loaded = true }: { words: number; loaded?: boolean }) {
  const { ref, onScroll, letGo } = useFollowScroll(words, true);
  return (
    <>
      <div ref={ref} onScroll={onScroll}>
        {loaded ? (
          <div data-transcript-turns>
            <p>cat one</p>
            <p>cat two</p>
            <p>cat three</p>
            <p>{'word '.repeat(words)}</p>
          </div>
        ) : (
          <p>Loading</p>
        )}
      </div>
      <FindBar container={ref} onJump={letGo} />
    </>
  );
}
const place = () => screen.getByRole('search').textContent;
afterEach(() => act(() => useUi.getState().setFinding(false)));

it('stays at the match the person went to while a reply is written', () => {
  useUi.getState().setFinding(true);
  const { rerender } = render(<Page words={1} />);
  const box = screen.getByRole('textbox', { name: 'Find in this chat' });
  fireEvent.change(box, { target: { value: 'cat' } });
  expect(place()).toBe('3 of 3');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(place()).toBe('2 of 3');
  rerender(<Page words={2} />);
  rerender(<Page words={3} />);
  expect(place()).toBe('2 of 3');
});

it('finds in a conversation that loads after the search was typed', async () => {
  useUi.getState().setFinding(true);
  const { rerender } = render(<Page words={1} loaded={false} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Find in this chat' }), { target: { value: 'cat' } });
  expect(place()).toBe('None');
  rerender(<Page words={1} />);
  await screen.findByText('3 of 3');
});
