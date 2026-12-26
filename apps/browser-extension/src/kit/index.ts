// The page kit: everything the extension does inside a page, as one script (kit.js) that the worker puts into a frame the
// first time it needs something there. It lives in the extension's own world, apart from the page's scripts, for as long as
// the page does, so it remembers which element has which number and where the cursor is. The worker calls it by name.
import { byRef, deepAll, elementAt, isFileField, refOf, shown } from './elements.ts';
import { framesHeard, listenToFrames, speakToParent } from './frames.ts';
import { chooseOption, locate, pageClick, pageDrag, pageHover, pageInsertText, pagePress, pageScroll, selectAll, setValue, viewportSize } from './input.ts';
import { cursorAt, hideOverlay, moveCursor, pressCursor, removeOverlay, showOverlay } from './overlay.ts';
import { covering, hasText, snapshot } from './read.ts';

interface Aim {
  ref?: number;
  x?: number;
  y?: number;
}

/** Where to act, and what lies over it there. One covered where it is (a bar along the edge) is tried in the middle. */
function place(target: Aim): { x: number; y: number; covered?: string } | null {
  let at = locate(target);
  const el = target.ref !== undefined ? byRef(target.ref) : null;
  if (!at || !el) return at;
  let covered = covering(el, at.x, at.y);
  if (covered) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    at = locate(target)!;
    covered = covering(el, at.x, at.y);
  }
  return { ...at, ...(covered ? { covered } : {}) };
}

/** An element's box in the frame's window, scrolled into it first. */
function boxOf(ref: number): { x: number; y: number; width: number; height: number } | null {
  const el = byRef(ref);
  if (!el) return null;
  locate({ ref });
  const box = el.getBoundingClientRect();
  return { x: box.left, y: box.top, width: box.width, height: box.height };
}

/** The attribute that shows the page's own world, for one call, which file field is meant. */
const MARK = 'data-atelier-upload';
const mark = (el: Element, token: string) => {
  for (const old of deepAll(`[${MARK}]`)) old.removeAttribute(MARK);
  el.setAttribute(MARK, token);
};

/**
 * What an upload to this target means: its file field (marked with `token`), a button that opens the file picker, or an
 * area to drop files on. Without a target, the page's file field, if there is just one.
 */
function uploadTarget(target: Aim | null, token: string): { kind: 'field' | 'opens' | 'area' } | { kind: 'none'; fields: number } {
  if (!target) {
    const fields = deepAll('input[type=file]').filter((el) => !(el as HTMLInputElement).disabled);
    if (fields.length !== 1) return { kind: 'none', fields: fields.length };
    mark(fields[0]!, token);
    return { kind: 'field' };
  }
  const el = target.ref !== undefined ? byRef(target.ref) : elementAt(target.x!, target.y!);
  if (!el) return { kind: 'none', fields: 0 };
  const label = el.closest('label');
  const inside = isFileField(el) ? el : label?.control && isFileField(label.control) ? label.control : (el.querySelector('input[type=file]') as HTMLInputElement | null);
  if (inside && !inside.disabled) {
    mark(inside, token);
    return { kind: 'field' };
  }
  if (el.closest('button, a[href], [role=button], [role=link], [role=menuitem], label, input')) return { kind: 'opens' };
  return { kind: 'area' };
}

/** Where a link leads, by its element's number or that of something in it. */
function linkOf(ref: number): string | null {
  const link = byRef(ref)?.closest('a[href]') as HTMLAnchorElement | null | undefined;
  return link && /^https?:/.test(link.href) ? link.href : null;
}

/** The page's own menu may open on a right click; the browser's would come up over the person's screen. */
function noBrowserMenu(): void {
  window.addEventListener('contextmenu', (e) => e.preventDefault(), { once: true });
}

const kit = {
  snapshot, hasText,
  place, boxOf, uploadTarget, linkOf, noBrowserMenu, viewportSize,
  isFrameAt: (x: number, y: number) => ['iframe', 'frame'].includes(elementAt(x, y)?.localName ?? ''),
  scrollWindow: (dx: number, dy: number) => window.scrollBy({ left: dx, top: dy, behavior: 'instant' }),
  pageClick, pageHover, pageDrag, pageInsertText, pagePress, pageScroll, selectAll, chooseOption, setValue,
  listenToFrames, speakToParent, framesHeard,
  showOverlay, removeOverlay, hideOverlay, moveCursor, pressCursor, cursorAt,
  /** For the tests: an element's number, as a read gives it. */
  refOf: (selector: string) => deepAll(selector).filter(shown).map(refOf)[0] ?? null,
};

export type Kit = typeof kit;
(globalThis as unknown as { __atelierKit?: Kit }).__atelierKit ??= kit;
