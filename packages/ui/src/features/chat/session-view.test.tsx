import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScrollToBottom, useFollowScroll } from './session-view.tsx';

function Page({ content }: { content: number }) {
  const { ref, atBottom, followSmooth, onScroll } = useFollowScroll(content);
  return (
    <div>
      <div ref={ref} data-testid="scroller" onScroll={onScroll} />
      <span data-testid="at-bottom">{String(atBottom)}</span>
      <button type="button" onClick={followSmooth}>
        send
      </button>
    </div>
  );
}

/** A scroll container with room to scroll: jsdom has no layout, so its geometry is stated. */
function geometry(el: HTMLElement, scrollTop: number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 });
  el.scrollTop = scrollTop;
}

describe('ScrollToBottom', () => {
  it('says the model is still working while it is', () => {
    const { rerender } = render(<ScrollToBottom onClick={() => {}} />);
    expect(screen.getByRole('button', { name: 'Scroll to bottom' })).toBeTruthy();
    rerender(<ScrollToBottom onClick={() => {}} working />);
    expect(screen.getByRole('button', { name: 'Scroll to bottom, still working' })).toBeTruthy();
  });
});

describe('useFollowScroll', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('brings a reader who scrolled up down with a smooth scroll when a message is sent, and keeps following', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    const { rerender } = render(<Page content={1} />);
    const scroller = screen.getByTestId('scroller');
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;
    geometry(scroller, 100);
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('false');

    fireEvent.click(screen.getByText('send'));
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });
    expect(screen.getByTestId('at-bottom').textContent).toBe('true');

    // The scroll animation's own events don't count as the reader scrolling away.
    scroller.scrollTop = 300;
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('true');

    // New content during the animation doesn't start it again (a fast model sends a hundred pieces a second, and every
    // restart was a stutter); the end is reached once the animation is over.
    scrollTo.mockClear();
    act(() => rerender(<Page content={2} />));
    expect(scrollTo).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(800));
    expect(scroller.scrollTop).toBe(1000);
  });

  it('lets go at the first small scroll up while a reply streams, instead of pulling the page back down', () => {
    const { rerender } = render(<Page content={1} />);
    const scroller = screen.getByTestId('scroller');
    geometry(scroller, 600);
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('true');

    // A gentle scroll: 8 pixels up, well inside the margin that counts as "near the bottom".
    scroller.scrollTop = 592;
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('false');
    // The reply goes on: the page stays where the reader put it.
    act(() => rerender(<Page content={2} />));
    expect(scroller.scrollTop).toBe(592);
    scroller.scrollTop = 580;
    fireEvent.scroll(scroller);
    act(() => rerender(<Page content={3} />));
    expect(scroller.scrollTop).toBe(580);

    // Scrolling back down to near the end takes the following up again.
    scroller.scrollTop = 590;
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('true');
    act(() => rerender(<Page content={4} />));
    expect(scroller.scrollTop).toBe(1000);
  });

  it('lets go at the wheel’s first step up, before the page has moved', () => {
    const { rerender } = render(<Page content={1} />);
    const scroller = screen.getByTestId('scroller');
    geometry(scroller, 600);
    fireEvent.scroll(scroller);
    fireEvent.wheel(scroller, { deltaY: 3 });
    expect(screen.getByTestId('at-bottom').textContent).toBe('true');
    fireEvent.wheel(scroller, { deltaY: -3 });
    expect(screen.getByTestId('at-bottom').textContent).toBe('false');
    act(() => rerender(<Page content={2} />));
    expect(scroller.scrollTop).toBe(600);
  });

  it('keeps following when the content shrinks and the scroll position falls with it', () => {
    render(<Page content={1} />);
    const scroller = screen.getByTestId('scroller');
    geometry(scroller, 600);
    fireEvent.scroll(scroller);
    // A card above closed: 100 pixels less content, and the browser moved the position up to the new end.
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 900 });
    scroller.scrollTop = 500;
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('true');
  });

  it('stays where the reader is when they scroll up on their own', () => {
    render(<Page content={1} />);
    const scroller = screen.getByTestId('scroller');
    geometry(scroller, 100);
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('false');
  });
});
