// Reading a page: its text, and the elements that can be used, each with a number.
import type { BrowserElement } from '@atelier/protocol';
import { clip, deepAll, elementAt, holds, isFileField, nameOf, refOf, roleOf, shadowRoots, shown, squash, valueOf } from './elements.ts';

/** What `snapshot` returns for one frame (the page part of a `BrowserPage`). */
export interface Snapshot {
  url: string;
  title: string;
  text?: string;
  truncated?: boolean;
  textLength?: number;
  elements?: BrowserElement[];
  scroll?: { y: number; height: number; view: number };
  /** The frame's window, to tell a part of the page from a tracking pixel. */
  width: number;
  height: number;
}

const USABLE = [
  'a[href]', 'button', 'input:not([type=hidden])', 'select', 'textarea', 'summary', '[contenteditable=""]', '[contenteditable=true]',
  '[role=button]', '[role=link]', '[role=checkbox]', '[role=radio]', '[role=switch]', '[role=tab]', '[role=menuitem]', '[role=menuitemradio]',
  '[role=menuitemcheckbox]', '[role=treeitem]', '[role=option]', '[role=combobox]', '[role=textbox]', '[role=searchbox]', '[role=slider]',
  '[role=spinbutton]', '[draggable=true]', '[tabindex]:not([tabindex="-1"])',
].join(',');
/** How many of a page's plain boxes are looked at for ones a person can click all the same. */
const MAX_LOOKED_AT = 2500;

/**
 * Boxes without a role or a tag that says so, which the page made clickable: the hand over them is what a person goes by.
 * Only in view, only the outermost of each, and only with a name.
 */
function clickable(known: Set<Element>): Element[] {
  const found: Element[] = [];
  let looked = 0;
  for (const el of deepAll('div, span, li, td, img, label, p, h2, h3, h4, article, section')) {
    if (looked >= MAX_LOOKED_AT) break;
    const box = el.getBoundingClientRect();
    if (box.width < 8 || box.height < 8 || box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) continue;
    looked++;
    if (getComputedStyle(el).cursor !== 'pointer') continue;
    const parent = el.parentElement;
    if (parent && getComputedStyle(parent).cursor === 'pointer') continue;
    if (known.has(el) || within(known, el) || el.querySelector(USABLE) || !shown(el)) continue;
    const name = nameOf(el);
    if (name && name.length <= 200) found.push(el);
  }
  return found;
}

function within(known: Set<Element>, el: Element): boolean {
  for (let at: Node | null = el; at; at = at instanceof ShadowRoot ? at.host : at.parentNode) if (known.has(at as Element)) return true;
  return false;
}

const inView = (el: Element): boolean => {
  const box = el.getBoundingClientRect();
  return box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
};

function describe(el: Element): BrowserElement {
  const element: BrowserElement = { ref: refOf(el), role: roleOf(el), name: clip(nameOf(el), 120), visible: inView(el) && (shown(el) || isFileField(el)) };
  const value = valueOf(el);
  if (value !== undefined && value !== '') element.value = clip(value, 120);
  if (el instanceof HTMLAnchorElement && el.href) element.href = clip(el.href, 200);
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') element.disabled = true;
  return element;
}

function pageText(): string {
  // Lines kept (a heading stays apart from its paragraph), runs of spaces and of empty lines squashed. What stands in
  // shadow roots isn't part of a page's innerText: it comes after.
  const inside = shadowRoots().flatMap((root) => [...root.children].filter((el) => !['style', 'script', 'slot', 'link'].includes(el.localName)).map((el) => (el as HTMLElement).innerText ?? ''));
  return [document.body?.innerText ?? '', ...inside]
    .join('\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The page's text and its usable elements. Elements in the window come first, then the rest in reading order. With
 * `query`, only elements whose role, name or value contain it.
 */
export function snapshot(options: { text: boolean; elements: boolean; maxChars: number; maxElements: number; query?: string | undefined; from?: number | undefined }): Snapshot {
  const out: Snapshot = { url: location.href, title: document.title, width: innerWidth, height: innerHeight, scroll: { y: Math.round(scrollY), height: document.documentElement.scrollHeight, view: innerHeight } };
  if (options.text) {
    const text = pageText();
    // A long page is read in parts: `from` is where the last part ended (its length is in `textLength`).
    const from = Math.max(0, Math.min(Math.floor(options.from ?? 0), text.length));
    out.text = text.slice(from, from + options.maxChars);
    out.textLength = text.length;
    if (text.length > from + options.maxChars) out.truncated = true;
  }
  if (options.elements || options.query) {
    // A file field is hidden as a rule, behind the button or the area drawn for it: it is what an upload goes to.
    const usable = deepAll(USABLE).filter((el) => shown(el) || (isFileField(el) && !el.disabled));
    const all = [...usable, ...clickable(new Set(usable))];
    const query = options.query?.toLowerCase();
    const described = all.map(describe);
    const wanted = query ? described.filter((e) => `${e.role} ${e.name} ${e.value ?? ''} ${e.href ?? ''}`.toLowerCase().includes(query)) : described;
    out.elements = [...wanted.filter((e) => e.visible), ...wanted.filter((e) => !e.visible)].slice(0, options.maxElements);
  }
  return out;
}

/** Whether the page shows this text now (any case, any spacing). */
export function hasText(text: string): boolean {
  return squash(pageText()).toLowerCase().includes(squash(text).toLowerCase());
}

/** What is on top of an element at a point, in a few words, when that isn't the element itself (a banner over it). */
export function covering(el: Element, x: number, y: number): string | undefined {
  const top = elementAt(x, y);
  if (!top || holds(el, top) || holds(top, el) || (top instanceof HTMLLabelElement && top.control === el)) return undefined;
  const named = top.closest('[role=dialog], dialog, [aria-label], [id]') ?? top;
  return clip(nameOf(named) || nameOf(top) || named.id || top.localName, 80);
}
