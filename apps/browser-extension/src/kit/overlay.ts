// The glow, the step pill and the cursor in a tab while Atelier works in it. Part of the page kit (kit/index.ts).
//
// The pill shows one line: what Atelier is doing this moment ("Reading page…", "Clicking “Sign in”…"), "Thinking…"
// between steps, then "Done". The cursor glides to where the next click, drag or word lands. Everything sits in a closed
// shadow root on one element under <html> (not in <body>, so the page's text as read leaves it out), and nothing in it
// takes the pointer: clicks, Atelier's own included, go through to the page. The text is only ever set with textContent,
// so a step can't put markup in the page.

export interface Point {
  x: number;
  y: number;
}

/** What the pill shows. */
export interface OverlayView {
  /** The step under way (while working); the other states have their own words. */
  step: string;
  /** working: a step is under way; thinking: between steps; waiting: on the person; done: the turn ended. */
  state: 'working' | 'thinking' | 'waiting' | 'done';
  /** Where the cursor was on the page before this one: it is there again on the new page. */
  cursor?: Point;
}

type Parts = { glow: HTMLElement; pill: HTMLElement; line: HTMLElement; cursor: HTMLElement; ring: HTMLElement; at: Point | null; shown: string; timer?: number; stale?: number };
let host: HTMLElement | null = null;
let parts: Parts | null = null;

/**
 * Not the system's pointer, so nobody takes it for their own: a short, thick arrow in Atelier's orange with round corners
 * and a light edge that keeps it apart from any page. Its tip is the point it stands for.
 */
const ARROW = 'M5 4.6 L22.4 11.6 L14.9 14.9 L11.6 22.4 Z';
const TIP = { x: 3.4, y: 3 };

/** Shows the glow and the pill, or brings them up to date. `done` fades both out and removes them after a moment. */
const TAG = 'atelier-overlay';

export function showOverlay(view: OverlayView): void {
  /** A working overlay with no news for this long goes by itself (a turn that ended without telling the extension). */
  const STALE_MS = 10 * 60_000;
  const GLYPH =
    'M12 2.5a9.5 9.5 0 1 0 0 19c1.2 0 1.9-.85 1.9-1.8 0-.5-.2-.95-.55-1.3-.33-.33-.55-.78-.55-1.3 0-1 .8-1.8 1.8-1.8h1.9a5 5 0 0 0 5-5c0-4.3-4.1-7.8-9.5-7.8ZM7.5 12.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2Zm3.3-4.2a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2Zm4.6.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2Z';
  const CSS = `
    :host { all: initial; }
    .glow {
      position: fixed; inset: 0; pointer-events: none;
      box-shadow: inset 0 0 0 2px rgba(217, 119, 87, 0.9), inset 0 0 24px 4px rgba(217, 119, 87, 0.42), inset 0 0 110px 24px rgba(217, 119, 87, 0.14);
      animation: breathe 2.6s ease-in-out infinite alternate;
      transition: opacity 0.5s ease;
    }
    .glow.off { opacity: 0; animation: none; }
    @keyframes breathe { from { opacity: 0.62; } to { opacity: 1; } }
    .pill {
      position: fixed; left: 14px; bottom: 14px; box-sizing: border-box; pointer-events: none;
      display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 14px 0 8px;
      max-width: min(440px, calc(100vw - 28px)); border-radius: 999px;
      background: rgba(252, 252, 251, 0.94); color: #1c1c1b; border: 1px solid rgba(198, 97, 63, 0.3);
      box-shadow: 0 10px 28px -10px rgba(0, 0, 0, 0.3), 0 2px 6px rgba(0, 0, 0, 0.08);
      -webkit-backdrop-filter: blur(14px) saturate(1.2); backdrop-filter: blur(14px) saturate(1.2);
      font: 500 13px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      letter-spacing: normal; text-align: left; direction: ltr; white-space: nowrap; -webkit-font-smoothing: antialiased;
      animation: rise 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
      transition: opacity 0.4s ease, transform 0.4s ease;
    }
    .pill.gone { opacity: 0; transform: translateY(6px); }
    @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
    .mark { flex: none; width: 20px; height: 20px; border-radius: 6px; background: #c6613f; display: grid; place-items: center; }
    .mark svg { width: 14px; height: 14px; fill: #fbf8f2; }
    .pill[data-state="working"] .mark, .pill[data-state="thinking"] .mark { animation: pulse 1.6s ease-in-out infinite; }
    @keyframes pulse { 50% { transform: scale(0.86); opacity: 0.8; } }
    .line { flex: 1 1 auto; min-width: 0; overflow: hidden; }
    .text { display: block; overflow: hidden; text-overflow: ellipsis; padding: 1px 0; }
    .text.enter { animation: swap 0.2s cubic-bezier(0.2, 0.8, 0.2, 1); }
    @keyframes swap { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: none; } }
    /* A light that runs over the words while something is under way. */
    .pill[data-state="working"] .text, .pill[data-state="thinking"] .text {
      color: transparent; -webkit-background-clip: text; background-clip: text;
      background-image: linear-gradient(90deg, #1c1c1b 0%, #1c1c1b 38%, #d97757 50%, #1c1c1b 62%, #1c1c1b 100%);
      background-size: 250% 100%; animation: shimmer 2.4s linear infinite;
    }
    .pill[data-state="working"] .text.enter, .pill[data-state="thinking"] .text.enter { animation: swap 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), shimmer 2.4s linear infinite; }
    .pill[data-state="thinking"] .text { opacity: 0.75; }
    @keyframes shimmer { from { background-position: 100% 0; } to { background-position: -150% 0; } }
    .pill[data-state="waiting"] .text, .pill[data-state="done"] .text { color: rgba(28, 28, 27, 0.72); }
    .cursor {
      position: fixed; left: 0; top: 0; width: 30px; height: 30px; pointer-events: none; opacity: 0;
      transform-origin: 3.4px 3px; transition: opacity 0.25s ease; will-change: transform;
    }
    .cursor.on { opacity: 1; }
    .cursor svg { display: block; width: 30px; height: 30px; overflow: visible; transform-origin: 3.4px 3px; transition: transform 0.14s cubic-bezier(0.2, 0.8, 0.2, 1); filter: drop-shadow(0 2px 3px rgba(60, 25, 10, 0.34)); }
    .cursor.down svg { transform: scale(0.84); }
    .cursor .edge { fill: #fffaf5; stroke: #fffaf5; stroke-width: 7; stroke-linejoin: round; }
    .cursor .body { fill: #e07a4f; stroke: #e07a4f; stroke-width: 3.6; stroke-linejoin: round; }
    .ring { position: fixed; left: -16px; top: -16px; width: 32px; height: 32px; box-sizing: border-box; border-radius: 50%; border: 2.5px solid #e07a4f; opacity: 0; pointer-events: none; }
    @media (prefers-color-scheme: dark) {
      .pill { background: rgba(30, 30, 29, 0.93); color: #f2efe9; border-color: rgba(222, 132, 99, 0.34); box-shadow: 0 10px 28px -10px rgba(0, 0, 0, 0.6), 0 2px 6px rgba(0, 0, 0, 0.3); }
      .pill[data-state="working"] .text, .pill[data-state="thinking"] .text {
        background-image: linear-gradient(90deg, #f2efe9 0%, #f2efe9 38%, #e48f6e 50%, #f2efe9 62%, #f2efe9 100%);
      }
      .pill[data-state="waiting"] .text, .pill[data-state="done"] .text { color: rgba(242, 239, 233, 0.72); }
    }
    @media (prefers-reduced-motion: reduce) {
      .glow, .pill, .mark, .text, .text.enter { animation: none !important; }
      .pill[data-state="working"] .text, .pill[data-state="thinking"] .text { color: inherit; background: none; }
    }
  `;
  const root = document.documentElement;
  if (!root) return;
  if (!host || !parts) {
    // One from before the extension was updated has nobody left who could move it.
    document.querySelector(TAG)?.remove();
    host = document.createElement(TAG);
    host.style.cssText = 'all: initial !important; display: block !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    const glow = document.createElement('div');
    glow.className = 'glow';
    const pill = document.createElement('div');
    pill.className = 'pill';
    pill.setAttribute('role', 'status');
    pill.setAttribute('aria-live', 'polite');
    const mark = document.createElement('span');
    mark.className = 'mark';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', GLYPH);
    svg.append(path);
    mark.append(svg);
    const line = document.createElement('span');
    line.className = 'line';
    pill.append(mark, line);
    const cursor = document.createElement('div');
    cursor.className = 'cursor';
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrow.setAttribute('viewBox', '0 0 30 30');
    for (const layer of ['edge', 'body']) {
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      shape.setAttribute('d', ARROW);
      shape.setAttribute('class', layer);
      arrow.append(shape);
    }
    cursor.append(arrow);
    const ring = document.createElement('div');
    ring.className = 'ring';
    shadow.append(style, glow, pill, ring, cursor);
    parts = { glow, pill, line, cursor, ring, at: null, shown: '' };
    root.append(host);
  } else if (host.parentNode !== root) root.append(host);

  const { cursor, glow, pill } = parts;
  if (view.cursor && !parts.at) stand(view.cursor);
  cursor.classList.toggle('on', !!parts.at && view.state !== 'waiting' && view.state !== 'done');
  clearTimeout(parts.timer);
  clearTimeout(parts.stale);
  pill.classList.remove('gone');
  pill.dataset.state = view.state;
  glow.classList.toggle('off', view.state === 'waiting' || view.state === 'done');

  const words = view.state === 'thinking' ? 'Thinking…' : view.state === 'waiting' ? 'Waiting for you' : view.state === 'done' ? 'Done' : view.step.trim() || 'Working…';
  // Only new words come in with a movement; the same step painted again (a new page in the tab) stays still.
  if (words !== parts.shown) {
    const text = document.createElement('span');
    text.className = parts.shown ? 'text enter' : 'text';
    text.textContent = words;
    parts.line.replaceChildren(text);
    parts.shown = words;
  }

  const now = parts;
  const fadeAndGo = (after: number) => {
    now.timer = window.setTimeout(() => {
      glow.classList.add('off');
      pill.classList.add('gone');
      cursor.classList.remove('on');
      now.timer = window.setTimeout(removeOverlay, 450);
    }, after);
  };
  if (view.state === 'done') fadeAndGo(2_500);
  else parts.stale = window.setTimeout(() => fadeAndGo(0), STALE_MS);
}

/** Takes the glow, the pill and the cursor away at once (the chat moved on to another tab). */
export function removeOverlay(): void {
  clearTimeout(parts?.timer);
  clearTimeout(parts?.stale);
  (host ?? document.querySelector(TAG))?.remove();
  host = null;
  parts = null;
}

/** Hides it all for a screenshot, so the model sees the page as it is; `false` shows it again. */
export function hideOverlay(hidden: boolean): void {
  if (hidden) host?.style.setProperty('visibility', 'hidden', 'important');
  else host?.style.removeProperty('visibility');
}

// ---------------------------------------------------------------- the cursor

const transformAt = (p: Point, tilt = 0) => `translate(${(p.x - TIP.x).toFixed(1)}px, ${(p.y - TIP.y).toFixed(1)}px) rotate(${tilt.toFixed(1)}deg)`;

function stand(at: Point): void {
  if (!parts) return;
  parts.at = at;
  parts.cursor.style.transform = transformAt(at);
}

/** How long the way takes: short ones are quick, and no way is slow. */
export const travelTime = (from: Point, to: Point): number => Math.round(Math.min(560, 170 + 0.42 * Math.hypot(to.x - from.x, to.y - from.y)));

/**
 * The way from one point to the other, as an arm makes it: a slight curve, always to the same side of the direction, and
 * a lean into it that is gone at the end. Points spaced evenly in time; the speed is the animation's.
 */
export function path(from: Point, to: Point, straight = false): { at: Point; tilt: number }[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const far = Math.hypot(dx, dy);
  const bow = straight || far < 24 ? 0 : Math.min(70, far * 0.13);
  const mid = { x: from.x + dx / 2 + (far ? (dy / far) * bow : 0), y: from.y + dy / 2 - (far ? (dx / far) * bow : 0) };
  const lean = straight ? 0 : Math.max(-9, Math.min(9, dx / 45));
  return Array.from({ length: 17 }, (_, i) => {
    const t = i / 16;
    const u = 1 - t;
    return { at: { x: u * u * from.x + 2 * u * t * mid.x + t * t * to.x, y: u * u * from.y + 2 * u * t * mid.y + t * t * to.y }, tilt: lean * Math.sin(Math.PI * t) };
  });
}

/**
 * Glides to a point, and resolves once it is there. In a tab nobody sees (or with reduced motion) it is there at once, so
 * work in the background doesn't wait for a show. `ms`: a drag, which keeps pace with the hand: straight and even.
 */
export async function moveCursor(to: Point, ms?: number): Promise<void> {
  if (!parts) return;
  const { cursor } = parts;
  // It comes out of the pill the first time.
  if (!parts.at) stand({ x: 24, y: innerHeight - 31 });
  const from = parts.at!;
  cursor.classList.add('on');
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches || !cursor.animate) return stand(to);
  const frames = path(from, to, ms !== undefined).map((f) => ({ transform: transformAt(f.at, f.tilt) }));
  const moving = cursor.animate(frames, { duration: ms ?? travelTime(from, to), easing: ms === undefined ? 'cubic-bezier(0.35, 0.05, 0.15, 1)' : 'linear' });
  stand(to);
  // A tab that goes to the back stops its animations: never wait longer than the way takes.
  await Promise.race([moving.finished.catch(() => undefined), new Promise((r) => setTimeout(r, (ms ?? travelTime(from, to)) + 80))]);
}

/** Down (a click, or the start of a drag) or up again; a ring runs out from the tip as it goes down. */
export function pressCursor(down: boolean): void {
  if (!parts?.at) return;
  const { cursor, ring, at } = parts;
  cursor.classList.toggle('down', down);
  if (!down || document.hidden || !ring.animate) return;
  ring.style.transform = `translate(${at.x}px, ${at.y}px)`;
  const place = ring.style.transform;
  ring.animate([{ transform: `${place} scale(0.3)`, opacity: 0.9 }, { transform: `${place} scale(1.25)`, opacity: 0 }], { duration: 420, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
}

export const cursorAt = (): Point | null => parts?.at ?? null;
