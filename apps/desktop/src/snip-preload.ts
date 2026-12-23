/** The see-through page over a display (snip.ts): the hint at the pointer, and the box being dragged. */
import { ipcRenderer } from 'electron';

const MIN = 6;
let from: { x: number; y: number } | null = null;
/** The pointer is on the question's bar. macOS tells this page of its moves there too. */
let covered = false;
const el = (id: string) => document.getElementById(id)!;

function hintAt(x: number, y: number): void {
  const hint = el('hint');
  hint.hidden = !!from || covered || x < 0 || y < 0 || x > innerWidth || y > innerHeight;
  if (hint.hidden) return;
  // Beside the pointer, on its other side at the edges.
  const left = x + 14 + hint.offsetWidth > innerWidth ? x - 14 - hint.offsetWidth : x + 14;
  const top = y + 18 + hint.offsetHeight > innerHeight ? y - 10 - hint.offsetHeight : y + 18;
  hint.style.transform = `translate(${left}px, ${top}px)`;
}
function boxTo(e: PointerEvent) {
  const x = Math.max(0, Math.min(from!.x, e.clientX));
  const y = Math.max(0, Math.min(from!.y, e.clientY));
  return { x, y, width: Math.min(innerWidth, Math.max(from!.x, e.clientX)) - x, height: Math.min(innerHeight, Math.max(from!.y, e.clientY)) - y };
}

addEventListener('DOMContentLoaded', () => {
  addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return ipcRenderer.send('snip:click');
    from = { x: e.clientX, y: e.clientY };
    document.body.setPointerCapture(e.pointerId);
    hintAt(-1, -1);
  });
  addEventListener('pointermove', (e) => {
    if (!from) return hintAt(e.clientX, e.clientY);
    const box = boxTo(e);
    const area = el('area');
    area.hidden = box.width < MIN && box.height < MIN;
    Object.assign(area.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` });
  });
  addEventListener('pointerup', (e) => {
    if (!from) return;
    const box = boxTo(e);
    from = null;
    el('area').hidden = true;
    if (box.width < MIN || box.height < MIN) return ipcRenderer.send('snip:click');
    // Once the box is off the screen, or it would be in the picture.
    requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send('snip:area', box)));
  });
  addEventListener('pointercancel', () => {
    from = null;
    el('area').hidden = true;
  });
});

ipcRenderer.on('snip:pointer', (_e, at: { x: number; y: number } | null) => {
  covered = !at;
  if (!from) hintAt(at?.x ?? -1, at?.y ?? -1);
});
ipcRenderer.on('snip:start', (_e, picture: string | null) => {
  from = null;
  el('area').hidden = true;
  el('hint').hidden = true;
  const img = el('picture') as HTMLImageElement;
  img.hidden = !picture;
  if (picture) img.src = picture;
});
