/** Find in this chat (⌘F): the matches light up in the conversation, Enter and Shift+Enter go through them. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { IconButton } from '../../components/ui/index.ts';
import { isComposing } from '../../lib/composing.ts';
import { useIsActiveCell } from '../../lib/split-cell.tsx';
import { useUi } from '../../lib/ui-store.ts';

const ALL = 'atelier-find';
const CURRENT = 'atelier-find-current';
/** Text on both sides of one of these belongs to different lines: a match doesn't run across. */
const BLOCKS = 'p,li,pre,h1,h2,h3,h4,h5,h6,td,th,blockquote,div,button,summary,dt,dd';
const UNSEEN = '[aria-hidden="true"],.sr-only,[data-find-skip]';
const MAX_MATCHES = 2000;

/** Every place `query` stands in the text a person sees under `root`, also across bold words and links. */
export function findRanges(root: Element, query: string): Range[] {
  const wanted = query.toLowerCase();
  if (!wanted.trim()) return [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const pieces: { node: Text; start: number }[] = [];
  let text = '';
  let block: Element | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!parent || !node.data || parent.closest(UNSEEN) || parent.checkVisibility?.() === false) continue;
    const own = parent.closest(BLOCKS);
    if (own !== block) text += '\n';
    block = own;
    pieces.push({ node, start: text.length });
    // A letter whose lower case is longer (İ) would move everything after it.
    const lower = node.data.toLowerCase();
    text += lower.length === node.data.length ? lower : node.data;
  }
  const ranges: Range[] = [];
  let piece = 0;
  for (let at = text.indexOf(wanted); at >= 0 && ranges.length < MAX_MATCHES; at = text.indexOf(wanted, at + wanted.length)) {
    const end = at + wanted.length;
    while (piece + 1 < pieces.length && pieces[piece + 1]!.start <= at) piece++;
    let last = piece;
    while (last + 1 < pieces.length && pieces[last + 1]!.start < end) last++;
    const range = document.createRange();
    range.setStart(pieces[piece]!.node, at - pieces[piece]!.start);
    range.setEnd(pieces[last]!.node, end - pieces[last]!.start);
    ranges.push(range);
  }
  return ranges;
}

const highlights = () => (typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined' ? CSS.highlights : null);

const scrollBy = (el: HTMLElement, down: number) => {
  el.scrollTop += down;
};

/** `container`: the conversation's scroller; `onJump`: the page stops following the end of it. */
export function FindBar({ container, onJump }: { container: RefObject<HTMLElement | null>; onJump(el: HTMLElement): void }) {
  const open = useUi((s) => s.finding);
  const active = useIsActiveCell();
  if (!open || !active) return null;
  return <Bar container={container} onJump={onJump} />;
}

function Bar({ container, onJump }: { container: RefObject<HTMLElement | null>; onJump(el: HTMLElement): void }) {
  const setFinding = useUi((s) => s.setFinding);
  const [query, setQuery] = useState('');
  const [state, setState] = useState({ count: 0, at: 0 });
  const ranges = useRef<Range[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const before = useRef<Element | null>(null);

  // The page hands over a new function with every word of a reply; the search must not start over for that.
  const jumped = useRef(onJump);
  useLayoutEffect(() => {
    jumped.current = onJump;
  });

  const paint = useCallback((at: number) => {
    const marks = highlights();
    if (!marks) return;
    marks.delete(ALL);
    marks.delete(CURRENT);
    if (!ranges.current.length) return;
    marks.set(ALL, new Highlight(...ranges.current));
    const current = new Highlight(ranges.current[at]!);
    current.priority = 1;
    marks.set(CURRENT, current);
  }, []);

  const jump = useCallback(
    (el: HTMLElement | null, at: number) => {
      const range = ranges.current[at];
      if (!el || !range) return;
      jumped.current(el);
      const box = range.getBoundingClientRect();
      const view = el.getBoundingClientRect();
      if (box.top < view.top + 64 || box.bottom > view.bottom - 48) scrollBy(el, box.top - view.top - el.clientHeight / 3);
    },
    [],
  );

  const go = (step: number) => {
    const { length } = ranges.current;
    if (!length) return;
    const at = (state.at + step + length) % length;
    setState({ count: length, at });
    paint(at);
    jump(container.current, at);
  };

  // A new search starts at the newest match: that is what was just read. The matches follow the conversation as it changes.
  useEffect(() => {
    const page = container.current;
    if (!page) return;
    const scan = () => {
      // Looked up each time: the conversation may still be loading, or be drawn anew in another view.
      const root = page.querySelector('[data-transcript-turns]');
      ranges.current = root ? findRanges(root, query) : [];
      return ranges.current.length;
    };
    const count = scan();
    setState({ count, at: Math.max(0, count - 1) });
    paint(Math.max(0, count - 1));
    jump(container.current, count - 1);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      timer ??= setTimeout(() => {
        timer = undefined;
        const before = ranges.current.length;
        const now = scan();
        setState((s) => {
          // The first matches of a conversation that was still loading: at the newest, as a new search.
          const at = before ? Math.min(s.at, Math.max(0, now - 1)) : Math.max(0, now - 1);
          paint(at);
          return { count: now, at };
        });
      }, 250);
    });
    observer.observe(page, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [query, container, paint, jump]);

  useEffect(() => {
    before.current = document.activeElement;
    input.current?.focus();
    return () => {
      highlights()?.delete(ALL);
      highlights()?.delete(CURRENT);
    };
  }, []);
  // Another page: the search was for this one.
  useEffect(() => () => setFinding(false), [setFinding]);
  // ⌘F again: the text is selected, to type another.
  useEffect(() => useUi.subscribe((s, old) => s.finding && s.findAsked !== old.findAsked && input.current?.select()), []);

  const close = () => {
    setFinding(false);
    if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true });
  };

  return (
    <div role="search" className="absolute top-2 right-4 z-20 flex h-10 items-center gap-0.5 rounded-xl bg-popover pr-1.5 pl-3.5 text-body text-fg shadow-popover transition-[opacity,translate] duration-(--at-duration-snap) ease-snap starting:-translate-y-1 starting:opacity-0 max-md:right-3 max-md:left-3">
      <input
        ref={input}
        value={query}
        aria-label="Find in this chat"
        placeholder="Find in this chat"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close();
          } else if (e.key === 'Enter' && !isComposing(e)) {
            e.preventDefault();
            // Upwards, as the search begins at the newest.
            go(e.shiftKey ? 1 : -1);
          }
        }}
        className="w-48 min-w-0 flex-1 bg-transparent outline-none placeholder:text-fg-muted"
      />
      <span aria-live="polite" className="min-w-14 px-1.5 text-right text-footnote text-fg-muted tabular-nums">
        {query.trim() ? (state.count ? `${state.at + 1} of ${state.count}` : 'None') : ''}
      </span>
      <IconButton icon={ChevronUp} label="Previous match" size="xs" disabled={!state.count} onClick={() => go(-1)} />
      <IconButton icon={ChevronDown} label="Next match" size="xs" disabled={!state.count} onClick={() => go(1)} />
      <IconButton icon={X} label="Close" size="xs" onClick={close} />
    </div>
  );
}
