// Where a frame stands in the page around it. A frame from another site can't look outside, and the page can't look into
// it: each frame says a word to its parent, and the parent sees which of its frames said it. Part of the page kit.
import { deepAll } from './elements.ts';
import type { Point } from './overlay.ts';

const heard = new Map<string, Element>();
let listening = '';

/** Listens for the frames' words of this round. */
export function listenToFrames(token: string): void {
  heard.clear();
  if (!listening)
    window.addEventListener('message', (event) => {
      const said = event.data as { atelierFrame?: unknown; id?: unknown } | null;
      if (!said || typeof said !== 'object' || said.atelierFrame !== listening || typeof said.id !== 'string') return;
      const frame = deepAll('iframe, frame').find((f) => (f as HTMLIFrameElement).contentWindow === event.source);
      if (frame) heard.set(said.id, frame);
    });
  listening = token;
}

/** This frame's word to its parent; its id. */
export function speakToParent(token: string): string {
  const id = Math.random().toString(36).slice(2);
  if (window !== window.parent) window.parent.postMessage({ atelierFrame: token, id }, '*');
  return id;
}

/** The frames heard, each with where its content begins in this frame's window. */
export function framesHeard(): Record<string, Point> {
  const found: Record<string, Point> = {};
  for (const [id, frame] of heard) {
    const box = frame.getBoundingClientRect();
    const style = getComputedStyle(frame);
    found[id] = { x: box.left + frame.clientLeft + Number.parseFloat(style.paddingLeft), y: box.top + frame.clientTop + Number.parseFloat(style.paddingTop) };
  }
  return found;
}
