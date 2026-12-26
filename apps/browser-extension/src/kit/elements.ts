// Finding elements in a page and naming them by number. Part of the page kit (kit/index.ts), which runs in every frame of a
// page in the extension's own world and stays there while the page does.

/** The extension's API as a content script has it: closed shadow roots can be looked into. */
type WithRoots = Element & { openOrClosedShadowRoot?: ShadowRoot | null };
declare const chrome: { dom?: { openOrClosedShadowRoot(el: Element): ShadowRoot | null } } | undefined;

export function shadowOf(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot;
  // Ours (the glow, the pill, the cursor) is nobody's content.
  if (el.localName === 'atelier-overlay' || !el.localName.includes('-')) return null;
  try {
    return (el as WithRoots).openOrClosedShadowRoot ?? (typeof chrome !== 'undefined' ? (chrome?.dom?.openOrClosedShadowRoot(el) ?? null) : null);
  } catch {
    return null;
  }
}

/** Every shadow root in the page, those inside others too. */
export function shadowRoots(root: Document | ShadowRoot = document): ShadowRoot[] {
  const found: ShadowRoot[] = [];
  for (const el of root.querySelectorAll('*')) {
    const inner = shadowOf(el);
    if (inner) found.push(inner, ...shadowRoots(inner));
  }
  return found;
}

/** What the selector matches in reading order, also inside shadow roots (where their host stands). */
export function deepAll(selector: string, root: Document | ShadowRoot = document): Element[] {
  const found: Element[] = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.matches(selector)) found.push(el);
    const inner = shadowOf(el);
    if (inner) found.push(...deepAll(selector, inner));
  }
  return found;
}

const elements = new Map<number, WeakRef<Element>>();
const numbers = new WeakMap<Element, number>();
let last = 0;

/** The element's number, the same for as long as it is in the page. */
export function refOf(el: Element): number {
  let ref = numbers.get(el);
  if (!ref) {
    ref = ++last;
    numbers.set(el, ref);
    elements.set(ref, new WeakRef(el));
  }
  return ref;
}

export function byRef(ref: number): Element | null {
  const el = elements.get(ref)?.deref();
  return el?.isConnected ? el : null;
}

/** What is on top at a point of the frame's window, inside shadow roots too. */
export function elementAt(x: number, y: number): Element | null {
  let found = document.elementFromPoint(x, y);
  while (found) {
    const inner = shadowOf(found)?.elementFromPoint(x, y);
    if (!inner || inner === found) break;
    found = inner;
  }
  return found;
}

/** Whether `inner` is `outer` or anywhere under it, shadow roots included. */
export function holds(outer: Element, inner: Element | null): boolean {
  for (let at: Node | null = inner; at; at = at instanceof ShadowRoot ? at.host : (at.parentNode ?? null)) if (at === outer) return true;
  return false;
}

export function shown(el: Element): boolean {
  const box = el.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return false;
  const check = (el as Element & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  return check ? check.call(el, { checkOpacity: true, checkVisibilityCSS: true }) : true;
}

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const squash = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export const isFileField = (el: Element): el is HTMLInputElement & { type: 'file' } => el instanceof HTMLInputElement && el.type === 'file';

export function roleOf(el: Element): string {
  if (isFileField(el)) return 'file field';
  const explicit = el.getAttribute('role');
  if (explicit) return explicit.split(' ')[0]!;
  const tag = el.localName;
  if (tag === 'a') return 'link';
  if (tag === 'button' || tag === 'summary') return 'button';
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (el instanceof HTMLInputElement) {
    const { type } = el;
    if (type === 'checkbox' || type === 'radio') return type;
    if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') return 'button';
    if (type === 'range') return 'slider';
    if (['date', 'time', 'datetime-local', 'month', 'week', 'color'].includes(type)) return `${type === 'datetime-local' ? 'date and time' : type} field`;
    return type === 'search' ? 'searchbox' : 'textbox';
  }
  if ((el as HTMLElement).isContentEditable) return 'textbox';
  return 'clickable';
}

export function nameOf(el: Element): string {
  const root = el.getRootNode() as Document | ShadowRoot;
  const aria = squash(el.getAttribute('aria-label'));
  if (aria) return aria;
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const text = squash(by.split(/\s+/).map((id) => root.getElementById?.(id)?.textContent ?? '').join(' '));
    if (text) return text;
  }
  const id = el.getAttribute('id');
  const label = id ? squash(root.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent) : '';
  if (label) return label;
  const wrapping = el.closest('label');
  if (wrapping && wrapping !== el && squash(wrapping.textContent)) return squash(wrapping.textContent);
  const own = squash((el as HTMLElement).innerText ?? el.textContent);
  if (own) return own;
  for (const attr of ['placeholder', 'alt', 'title', 'value', 'name']) {
    const v = squash(el.getAttribute(attr));
    if (v) return v;
  }
  const inner = squash(el.querySelector('img[alt]')?.getAttribute('alt')) || squash(el.querySelector('svg title')?.textContent);
  if (inner || !isFileField(el)) return inner;
  // A file field is often hidden inside the area that says what goes there.
  for (let around = el.parentElement, i = 0; around && i < 4; around = around.parentElement, i++) {
    const text = squash(around.innerText);
    if (text) return clip(text, 120);
  }
  return '';
}

export function valueOf(el: Element): string | undefined {
  if (el instanceof HTMLInputElement) {
    if (isFileField(el)) {
      const chosen = [...(el.files ?? [])].map((f) => f.name).join(', ');
      return `${chosen || 'no file yet'}${el.accept ? ` (takes ${el.accept})` : ''}${el.multiple ? ' (several)' : ''}`;
    }
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked ? 'checked' : 'unchecked';
    if (el.type === 'password') return el.value ? '••••' : '';
    return el.value;
  }
  if (el instanceof HTMLTextAreaElement) return el.value;
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.text ?? '';
  return el.getAttribute('aria-checked') ?? el.getAttribute('aria-selected') ?? el.getAttribute('aria-pressed') ?? el.getAttribute('aria-expanded')?.replace(/^(true|false)$/, (v) => (v === 'true' ? 'open' : 'closed')) ?? undefined;
}
