import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScrollToBottom, useFollowScroll } from './session-view.tsx';

function Page({ content, streaming = false }: { content: number; streaming?: boolean }) {
  const { ref, atBottom, followSmooth, followSent, onScroll } = useFollowScroll(content, streaming);
  return (
    <div>
      <div ref={ref} data-testid="scroller" onScroll={onScroll}>
        <div data-testid="body" />
      </div>
      <span data-testid="at-bottom">{String(atBottom)}</span>
      <button type="button" onClick={followSent}>
        send
      </button>
      <button type="button" onClick={followSmooth}>
        arrow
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

  it('glides down to the end from anywhere with the arrow, following an end that moves meanwhile', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    const { rerender } = render(<Page content={1} />);
    const scroller = screen.getByTestId('scroller');
    geometry(scroller, 100);
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('false');

    fireEvent.click(screen.getByText('arrow'));
    act(() => vi.advanceTimersByTime(50));
    // On its way at once, not there yet; its own scroll events aren't the reader's.
    expect(scroller.scrollTop).toBeGreaterThan(100);
    expect(scroller.scrollTop).toBeLessThan(600);
    fireEvent.scroll(scroller);
    expect(screen.getByTestId('at-bottom').textContent).toBe('true');

    // The sent message is drawn: no jump, the glide goes on to the new end.
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1200 });
    const at = scroller.scrollTop;
    act(() => rerender(<Page content={2} />));
    expect(scroller.scrollTop).toBe(at);
    act(() => vi.advanceTimersByTime(500));
    expect(scroller.scrollTop).toBeGreaterThan(780);
    act(() => vi.advanceTimersByTime(1000));
    expect(scroller.scrollTop).toBe(1200);
  });

  it('stops the glide when the reader scrolls up', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    render(<Page content={1} />);
    const scroller = screen.getByTestId('scroller');
    geometry(scroller, 300);
    fireEvent.click(screen.getByText('arrow'));
    act(() => vi.advanceTimersByTime(50));
    fireEvent.wheel(scroller, { deltaY: -3 });
    const at = scroller.scrollTop;
    act(() => vi.advanceTimersByTime(2000));
    expect(scroller.scrollTop).toBe(at);
    expect(screen.getByTestId('at-bottom').textContent).toBe('false');
  });

  it('leaves a reader far up where they are when a message is sent, and takes one near the end down', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    render(<Page content={1} />);
    const scroller = screen.getByTestId('scroller');
    geometry(scroller, 100);
    fireEvent.scroll(scroller);
    fireEvent.click(screen.getByText('send'));
    act(() => vi.advanceTimersByTime(2000));
    expect(scroller.scrollTop).toBe(100);
    scroller.scrollTop = 300;
    fireEvent.scroll(scroller);
    fireEvent.click(screen.getByText('send'));
    act(() => vi.advanceTimersByTime(2000));
    expect(scroller.scrollTop).toBe(1000);
  });

  describe('height while a reply streams', () => {
    let resized = () => {};
    let height = 0;
    const setup = () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            resized = callback;
          }
          observe() {}
          disconnect() {}
        },
      );
      render(<Page content={1} streaming />);
      const body = screen.getByTestId('body');
      body.getBoundingClientRect = () => ({ height: Math.max(height, parseFloat(body.style.minHeight) || 0) }) as DOMRect;
      const to = (h: number) => {
        height = h;
        resized();
      };
      return { body, to };
    };
    afterEach(() => vi.unstubAllGlobals());

    it('is held for a moment when it draws shorter, then let go: no space stays under the reply', () => {
      const { body, to } = setup();
      to(800);
      to(500);
      expect(body.style.minHeight).toBe('800px');
      act(() => vi.advanceTimersByTime(600));
      expect(body.style.minHeight).toBe('');
      // What it lost is forgotten, too.
      resized();
      expect(body.style.minHeight).toBe('');
    });

    it('is not held when the reader closes steps', () => {
      const { body, to } = setup();
      to(800);
      fireEvent.pointerDown(body);
      to(500);
      expect(body.style.minHeight).toBe('');
      act(() => vi.advanceTimersByTime(2000));
      to(510);
      expect(body.style.minHeight).toBe('');
    });

    it('is let go at once when the conversation gets another width (a pane closed)', () => {
      const { body, to } = setup();
      to(800);
      to(500);
      expect(body.style.minHeight).toBe('800px');
      Object.defineProperty(screen.getByTestId('scroller'), 'clientWidth', { configurable: true, value: 900 });
      to(500);
      expect(body.style.minHeight).toBe('');
    });

    it('forgets a height from while the reader was scrolled up', () => {
      const { body, to } = setup();
      const scroller = screen.getByTestId('scroller');
      to(800);
      geometry(scroller, 600);
      fireEvent.wheel(scroller, { deltaY: -3 });
      to(500);
      scroller.scrollTop = 600;
      fireEvent.scroll(scroller);
      expect(screen.getByTestId('at-bottom').textContent).toBe('true');
      to(500);
      expect(body.style.minHeight).toBe('');
    });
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

  it('holds still while text is selected in a reply being written, and goes on after a plain click', () => {
    const { rerender } = render(<Page content={1} streaming />);
    const scroller = screen.getByTestId('scroller');
    geometry(scroller, 600);
    fireEvent.scroll(scroller);
    fireEvent.pointerDown(scroller);
    act(() => rerender(<Page content={2} streaming />));
    expect(scroller.scrollTop).toBe(600);
    // Only a click: the page catches up.
    fireEvent.pointerUp(window);
    expect(scroller.scrollTop).toBe(1000);

    const text = document.createTextNode('a sentence');
    screen.getByTestId('body').append(text);
    scroller.scrollTop = 600;
    fireEvent.pointerDown(scroller);
    act(() => {
      window.getSelection()!.setBaseAndExtent(text, 0, text, 5);
      document.dispatchEvent(new Event('selectionchange'));
    });
    fireEvent.pointerUp(window);
    act(() => rerender(<Page content={3} streaming />));
    expect(scroller.scrollTop).toBe(600);
    // The arrow is there to go on with.
    expect(screen.getByTestId('at-bottom').textContent).toBe('false');
    window.getSelection()!.removeAllRanges();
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
