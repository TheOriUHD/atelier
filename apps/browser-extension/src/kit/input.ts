// Input inside the page. Part of the page kit (kit/index.ts). Firefox, whose extensions have no debugger, uses all of it;
// Chrome sends its clicks, keys and drags through the debugger and uses only what works on fields and scroll positions.
//
// Events made by a script are "untrusted": the page's own listeners get them (React, Vue and plain handlers alike), but the
// browser does nothing by itself for them, so the default actions a person's click or key would have (following a link,
// ticking a box, submitting a form, typing, moving the focus, scrolling) are done here as well. Typing goes through the
// browser's own edit command, which the page sees as real typing.
import { byRef, elementAt, holds } from './elements.ts';

/** Where the keys go when a tab in the background may not take the focus: what was clicked last. */
let clicked: Element | null = null;

const deepActive = (): Element | null => {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
};

/** A chord as pagePress takes it (keys.ts `Chord`, the modifier bits spelled out). */
export interface PageChord {
  key: string;
  code: string;
  keyCode: number;
  text?: string;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

export interface Modifiers {
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

/**
 * Where to act: the middle of an element (scrolled into the window first) or a point, in this frame's CSS pixels; null
 * when the page no longer has it. An element cut by the window's edge is taken where it shows.
 */
export function locate(target: { ref?: number | undefined; x?: number | undefined; y?: number | undefined }): { x: number; y: number } | null {
  if (target.ref === undefined) return target.x === undefined || target.y === undefined ? null : { x: target.x, y: target.y };
  const el = byRef(target.ref);
  if (!el) return null;
  const seen = el.getBoundingClientRect();
  // Where it is already: a page that jumps for every click is hard to follow, and a menu that closes on scroll would.
  if (seen.top < 0 || seen.left < 0 || seen.bottom > innerHeight || seen.right > innerWidth) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  // A link broken over two lines has its middle beside it: its first piece.
  const pieces = [...el.getClientRects()].filter((b) => b.width > 0 && b.height > 0);
  const box = pieces.length > 1 ? pieces[0]! : el.getBoundingClientRect();
  const within = (from: number, to: number, max: number) => Math.round((Math.max(0, from) + Math.min(max, to)) / 2);
  return { x: within(box.left, box.right, innerWidth), y: within(box.top, box.bottom, innerHeight) };
}

/**
 * Clicks like a person: pointer and mouse events where the click lands, the focus, then the element's own click (which
 * follows a link, ticks a box, opens a menu or submits a form). By ref (scrolled into view first) or at a point in the
 * viewport. Where it clicked, or null when there is nothing there.
 */
export function pageClick(target: { ref?: number | undefined; x?: number | undefined; y?: number | undefined; count: number; button?: 'left' | 'right' | 'middle' | undefined; modifiers?: Modifiers | undefined }): { x: number; y: number } | null {
  const place = locate(target);
  if (!place) return null;
  const { x, y } = place;
  const named = target.ref !== undefined ? byRef(target.ref) : null;
  // What is on top there gets the events, as for a real click (a span inside the button), unless it is something else
  // covering the element (a banner): then the element itself, which is what was asked for.
  const top = elementAt(x, y);
  const el = named ? (top && (holds(named, top) || holds(top, named)) ? top : named) : top;
  if (!el) return null;
  const button = { left: 0, middle: 1, right: 2 }[target.button ?? 'left'];
  const held = { left: 1, middle: 4, right: 2 }[target.button ?? 'left'];
  const at = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, view: window, button, ...target.modifiers };
  const pointer = (type: string, buttons: number) => el!.dispatchEvent(new PointerEvent(type, { ...at, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  const mouse = (type: string, buttons: number, detail: number) => el!.dispatchEvent(new MouseEvent(type, { ...at, buttons, detail }));
  pointer('pointerover', 0);
  mouse('mouseover', 0, 0);
  pointer('pointermove', 0);
  mouse('mousemove', 0, 0);
  const count = Math.max(1, target.count);
  for (let n = 1; n <= count; n++) {
    const down = pointer('pointerdown', held) && mouse('mousedown', held, n);
    // A page that cancels mousedown keeps the focus where it was, as with a real click.
    if (down) {
      const focusable = el.closest('input, textarea, select, button, a[href], summary, [tabindex], [contenteditable=""], [contenteditable="true"]') as HTMLElement | null;
      focusable?.focus({ preventScroll: true });
      // A tab in the background may not take the focus: what was clicked is where typing and keys go next.
      clicked = focusable ?? el;
    }
    pointer('pointerup', 0);
    mouse('mouseup', 0, n);
    if (button === 2) mouse('contextmenu', 0, n);
    else if (button === 1) mouse('auxclick', 0, n);
    else if (el instanceof HTMLElement && !target.modifiers) el.click();
    else mouse('click', 0, n);
  }
  if (count >= 2) mouse('dblclick', 0, 2);
  return { x, y };
}

/**
 * Types `text` where the focus is: through the browser's edit command, which the page sees as typing (beforeinput and
 * input events, its undo history), else by setting a field's value the way frameworks notice. False when the focus is not
 * in a field or an editable area.
 */
export function pageInsertText(text: string, ref: number | null = null): boolean {
  const editable = (e: Element | null | undefined): e is HTMLElement => !!e && e.isConnected && (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || (e as HTMLElement).isContentEditable);
  // The element named, else where the focus is, else what was clicked last (a background tab may not take the focus).
  const named = ref !== null ? byRef(ref) : null;
  const el = [named, deepActive(), clicked].find(editable);
  if (!el) return false;
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
  if (deepActive() !== el) el.focus({ preventScroll: true });
  const before = field ? field.value : el.textContent;
  // A line break in a field is Enter, which pagePress handles: here only the text of the line.
  if (deepActive() === el && document.execCommand('insertText', false, text) && (field ? field.value : el.textContent) !== before) return true;
  if (!field) {
    // An editable area that didn't take the focus: the text goes in at the end (or over its selection), as input.
    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text }));
    const selection = getSelection();
    const range = selection && selection.rangeCount && el.contains(selection.getRangeAt(0).commonAncestorContainer) ? selection.getRangeAt(0) : null;
    if (range) {
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      range.collapse(false);
    } else el.append(document.createTextNode(text));
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    return true;
  }
  const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const setValue = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  let start = field.value.length;
  let end = start;
  try {
    start = field.selectionStart ?? start;
    end = field.selectionEnd ?? end;
  } catch {
    // Fields without a selection (number, email) take the text at the end.
  }
  const next = field.value.slice(0, start) + text + field.value.slice(end);
  field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text }));
  // The prototype's setter, not the property: React keeps its own copy of the value and only notices a change made this way.
  if (setValue) setValue.call(field, next);
  else field.value = next;
  try {
    field.setSelectionRange(start + text.length, start + text.length);
  } catch {
    // See above.
  }
  field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
  return true;
}

/**
 * Presses a key or a chord where the focus is: keydown, keypress and keyup for the page's own handlers, and, unless the page
 * cancelled the keydown, what the key does by itself: Enter submits a form, follows a link or presses a button, Space
 * presses a button or ticks a box, Tab moves the focus, Backspace and Delete delete, arrows and Page keys scroll or move
 * the cursor, Ctrl/⌘ with A, Z, Y, X and C select all, undo, redo, cut and copy. What it did, for the result.
 */
export function pagePress(chord: PageChord): string {
  // Where the focus is, else what was clicked last (a background tab may not take the focus), else the page.
  const active = deepActive();
  const el = (active && active !== document.body ? active : clicked?.isConnected ? clicked : document.body) as HTMLElement;
  const init = {
    key: chord.key,
    code: chord.code,
    keyCode: chord.keyCode,
    which: chord.keyCode,
    altKey: chord.alt,
    ctrlKey: chord.ctrl,
    metaKey: chord.meta,
    shiftKey: chord.shift,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
  const proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
  let did = proceed ? '' : 'the page handled it';
  if (proceed) {
    const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
    const editable = !!field || el.isContentEditable;
    const shortcut = chord.ctrl || chord.meta;
    const edit = (command: string, value?: string) => document.execCommand(command, false, value);
    // Text into the focused field: the edit command, else the value set the way frameworks notice (as pageInsertText).
    const insert = (text: string) => {
      const before = field ? field.value : el.textContent;
      if (edit('insertText', text) && (field ? field.value : el.textContent) !== before) return;
      if (!field) return;
      const setValue = Object.getOwnPropertyDescriptor(field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value')?.set;
      let start = field.value.length;
      let end = start;
      try {
        start = field.selectionStart ?? start;
        end = field.selectionEnd ?? end;
      } catch {
        // No cursor in this kind of field: at the end.
      }
      const next = field.value.slice(0, start) + text + field.value.slice(end);
      if (setValue) setValue.call(field, next);
      else field.value = next;
      try {
        field.setSelectionRange(start + text.length, start + text.length);
      } catch {
        // See above.
      }
      field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    };
    const press = () => {
      el.click();
      did = 'pressed';
    };
    const scroll = (top: number) => {
      let box: HTMLElement | null = el === document.body ? null : el;
      while (box && !(box.scrollHeight > box.clientHeight && /(auto|scroll|overlay)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      (box ?? window).scrollBy({ top, behavior: 'instant' });
      did = 'scrolled';
    };
    const page = Math.round(innerHeight * 0.85);
    const key = chord.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    if (shortcut && lower === 'a') {
      if (field) field.select();
      else edit('selectAll');
      did = 'selected all';
    } else if (shortcut && (lower === 'z' || lower === 'y')) {
      edit(lower === 'z' && !chord.shift ? 'undo' : 'redo');
      did = lower === 'z' && !chord.shift ? 'undone' : 'redone';
    } else if (shortcut && (lower === 'x' || lower === 'c')) {
      edit(lower === 'x' ? 'cut' : 'copy');
      did = lower === 'x' ? 'cut' : 'copied';
    } else if (shortcut) {
      did = 'sent to the page';
    } else if (key === 'Enter') {
      if (field instanceof HTMLInputElement) {
        // A form's implicit submission: as if its submit button were pressed (its own submit handlers run).
        const form = field.form;
        if (form) {
          const submitter = form.querySelector('button:not([type]), button[type=submit], input[type=submit], input[type=image]') as HTMLElement | null;
          if (submitter) form.requestSubmit(submitter as HTMLButtonElement);
          else form.requestSubmit();
          did = 'submitted the form';
        }
      } else if (editable) {
        el.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode: 13 }));
        if (field) insert('\n');
        else edit('insertParagraph');
        did = 'new line';
      } else if (el.matches('a[href], button, summary, [role=button], [role=link], [role=menuitem], [role=tab], input[type=submit], input[type=button]')) press();
    } else if (key === ' ' && !editable) {
      if (el.matches('button, summary, input[type=checkbox], input[type=radio], [role=button], [role=checkbox], [role=switch], [role=menuitem], [role=tab]')) press();
      else scroll(chord.shift ? -page : page);
    } else if (key === 'Tab') {
      const order = [...document.querySelectorAll<HTMLElement>('a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable="true"]')].filter(
        (e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && e.getClientRects().length > 0,
      );
      const at = order.indexOf(el);
      const next = order[(at + (chord.shift ? -1 : 1) + order.length) % order.length];
      next?.focus();
      did = 'moved the focus';
    } else if (key === 'Backspace' || key === 'Delete') {
      if (editable) {
        edit(key === 'Backspace' ? 'delete' : 'forwardDelete');
        did = 'deleted';
      }
    } else if (editable && field && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) {
      try {
        const position = key === 'Home' ? 0 : key === 'End' ? field.value.length : Math.max(0, Math.min(field.value.length, (field.selectionStart ?? 0) + (key === 'ArrowLeft' ? -1 : 1)));
        field.setSelectionRange(position, position);
        did = 'moved the cursor';
      } catch {
        // A field without a cursor.
      }
    } else if (!editable && ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(key)) {
      const amount = { ArrowDown: 60, ArrowUp: -60, PageDown: page, PageUp: -page, Home: -1e9, End: 1e9 }[key] ?? 0;
      scroll(amount);
    } else if (chord.text && editable) {
      el.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode: chord.text.charCodeAt(0) }));
      insert(chord.text);
      did = 'typed';
    }
  }
  el.dispatchEvent(new KeyboardEvent('keyup', init));
  return did;
}

/**
 * Scrolls by `dy` pixels where the target is (an element by ref, a point, or the page): a wheel event first, for pages that
 * scroll by themselves (maps, carousels), then the nearest scrollable box (or the page) unless the page cancelled it.
 */
export function pageScroll(target: { ref?: number | undefined; x?: number | undefined; y?: number | undefined; dy: number; dx?: number | undefined }): boolean {
  let el: Element | null = null;
  if (target.ref !== undefined) el = byRef(target.ref);
  else if (target.x !== undefined && target.y !== undefined) el = elementAt(target.x, target.y);
  const point = el ? el.getBoundingClientRect() : null;
  const clientX = target.x ?? (point ? point.left + point.width / 2 : innerWidth / 2);
  const clientY = target.y ?? (point ? point.top + point.height / 2 : innerHeight / 2);
  const by = { top: target.dy, left: target.dx ?? 0 };
  const proceed = (el ?? document.documentElement).dispatchEvent(new WheelEvent('wheel', { deltaY: by.top, deltaX: by.left, deltaMode: 0, clientX, clientY, bubbles: true, cancelable: true, composed: true }));
  if (!proceed) return true;
  const scrolls = (box: HTMLElement) => {
    const style = getComputedStyle(box);
    return (by.top !== 0 && box.scrollHeight > box.clientHeight && /(auto|scroll|overlay)/.test(style.overflowY)) || (by.left !== 0 && box.scrollWidth > box.clientWidth && /(auto|scroll|overlay)/.test(style.overflowX));
  };
  let box = el as HTMLElement | null;
  while (box && box !== document.documentElement && !scrolls(box)) box = box.parentElement;
  if (box && box !== document.documentElement && box !== document.body) box.scrollBy({ ...by, behavior: 'instant' });
  else window.scrollBy({ ...by, behavior: 'instant' });
  return true;
}

/** The window's size, where it is scrolled to, and the whole page's size, in CSS pixels. */
export function viewportSize(): { width: number; height: number; scrollX: number; scrollY: number; pageWidth: number; pageHeight: number } {
  const page = document.documentElement;
  return { width: innerWidth, height: innerHeight, scrollX: Math.round(scrollX), scrollY: Math.round(scrollY), pageWidth: Math.max(page.scrollWidth, innerWidth), pageHeight: Math.max(page.scrollHeight, innerHeight) };
}

/** Selects all of the focused field's text (or the element's with this ref), so typing replaces it. */
export function selectAll(ref: number | null): boolean {
  const el = (ref !== null ? byRef(ref) : (deepActive() ?? clicked)) as HTMLElement | null;
  if (!el) return false;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.focus();
    el.select();
    return true;
  }
  if (!el.isContentEditable) return false;
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  return true;
}

/** Chooses an option of a `<select>` by its text or value; the chosen option's text, or null. */
export function chooseOption(ref: number, option: string): string | null {
  const el = byRef(ref);
  if (!(el instanceof HTMLSelectElement)) return null;
  const wanted = option.trim().toLowerCase();
  const match =
    [...el.options].find((o) => o.text.trim().toLowerCase() === wanted || o.value.toLowerCase() === wanted) ??
    [...el.options].find((o) => o.text.trim().toLowerCase().includes(wanted));
  if (!match) return null;
  el.value = match.value;
  changed(el);
  return match.text;
}

function changed(el: Element): void {
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
}

/**
 * Sets a field that a person fills with a control of the browser's own (a date, a colour, a slider), or ticks a box. What
 * the field holds after, or why not in `problem`.
 */
export function setValue(ref: number, value: string): { value: string } | { problem: string } | null {
  const el = byRef(ref);
  if (!el) return null;
  if (el instanceof HTMLSelectElement) {
    const chosen = chooseOption(ref, value);
    return chosen === null ? { problem: `it has no option "${value}"` } : { value: chosen };
  }
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    const on = !/^(false|off|no|0|unchecked)$/i.test(value.trim());
    if (el.checked !== on) el.click();
    return { value: el.checked ? 'checked' : 'unchecked' };
  }
  if (el instanceof HTMLInputElement && el.type === 'file') return { problem: 'files go in with upload' };
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return { problem: 'it is not a field: click it, or type into it' };
  // The prototype's setter, not the property: React keeps its own copy of the value and only notices a change made this way.
  const set = Object.getOwnPropertyDescriptor(el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value')?.set;
  el.focus({ preventScroll: true });
  set?.call(el, value);
  changed(el);
  if (value && !el.value) return { problem: `"${value}" isn't a ${el.type} it takes (${{ date: '2027-03-31', time: '14:30', 'datetime-local': '2027-03-31T14:30', month: '2027-03', week: '2027-W13', color: '#d97757' }[el.type] ?? 'a number'})` };
  return { value: el.value };
}

/** The pointer comes to rest there: menus that open on hover, tooltips. */
export function pageHover(target: { ref?: number | undefined; x?: number | undefined; y?: number | undefined }): boolean {
  const at = locate(target);
  const el = at && elementAt(at.x, at.y);
  if (!el) return false;
  const init = { clientX: at.x, clientY: at.y, bubbles: true, cancelable: true, composed: true, view: window };
  for (const type of ['pointerover', 'pointerenter', 'pointermove']) el.dispatchEvent(new PointerEvent(type, { ...init, bubbles: type !== 'pointerenter', pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  for (const type of ['mouseover', 'mouseenter', 'mousemove']) el.dispatchEvent(new MouseEvent(type, { ...init, bubbles: type !== 'mouseenter' }));
  return true;
}

interface Drag {
  start: Element;
  touch: boolean;
  /** What the page made `draggable`: it goes by the browser's own drag and drop, with this on board. */
  native: HTMLElement | null;
  data: DataTransfer | null;
  carried: boolean;
  over: Element | null;
  takes: boolean;
}
let drag: Drag | null = null;

/**
 * One moment of a drag, with the events a mouse (or a finger) makes: a slider, a sortable list, a carousel, a map; and for
 * something the page made `draggable`, the browser's own drag and drop. The worker calls it at a hand's pace: a page in
 * the background has timers that run once a second.
 */
export function pageDrag(moment: 'down' | 'lift' | 'move' | 'up', p: { x: number; y: number }, touch: boolean): boolean {
  const at = elementAt(p.x, p.y) ?? document.documentElement;
  const point = { clientX: p.x, clientY: p.y, screenX: p.x, screenY: p.y, bubbles: true, cancelable: true, composed: true, view: window };
  const pointer = (el: Element, type: string, buttons: number) => el.dispatchEvent(new PointerEvent(type, { ...point, buttons, pointerId: 1, pointerType: touch ? 'touch' : 'mouse', isPrimary: true }));
  const mouse = (el: Element, type: string, buttons: number) => el.dispatchEvent(new MouseEvent(type, { ...point, buttons }));
  const carry = (el: Element, type: string) => el.dispatchEvent(new DragEvent(type, { ...point, dataTransfer: drag!.data }));
  const finger = (type: string, down: boolean) => {
    // Desktop Firefox makes touch events only on a touch screen: there the pointer's events are all there is.
    if (typeof TouchEvent === 'undefined' || typeof Touch === 'undefined') return;
    const t = new Touch({ identifier: 1, target: drag!.start, clientX: p.x, clientY: p.y, pageX: p.x + scrollX, pageY: p.y + scrollY });
    drag!.start.dispatchEvent(new TouchEvent(type, { touches: down ? [t] : [], targetTouches: down ? [t] : [], changedTouches: [t], bubbles: true, cancelable: true, composed: true }));
  };
  if (moment === 'down') {
    const held = touch ? null : (at.closest('[draggable=true], a[href], img') as HTMLElement | null);
    const native = held?.draggable ? held : null;
    drag = { start: at, touch, native, data: native ? new DataTransfer() : null, carried: false, over: null, takes: false };
    pointer(at, 'pointerdown', 1);
    if (touch) finger('touchstart', true);
    else mouse(at, 'mousedown', 1);
    return true;
  }
  if (!drag) return false;
  if (moment === 'lift') {
    if (drag.native) drag.carried = carry(drag.native, 'dragstart');
    return drag.carried;
  }
  if (moment === 'move') {
    if (drag.carried) {
      carry(drag.native!, 'drag');
      if (at !== drag.over) {
        if (drag.over) carry(drag.over, 'dragleave');
        carry(at, 'dragenter');
        drag.over = at;
      }
      drag.takes = !carry(at, 'dragover');
      return true;
    }
    pointer(touch ? drag.start : at, 'pointermove', 1);
    if (touch) finger('touchmove', true);
    else mouse(at, 'mousemove', 1);
    return true;
  }
  if (drag.carried) {
    if (drag.takes) carry(at, 'drop');
    carry(drag.native!, 'dragend');
  } else {
    pointer(touch ? drag.start : at, 'pointerup', 0);
    if (touch) finger('touchend', false);
    else mouse(at, 'mouseup', 0);
  }
  drag = null;
  return true;
}
