/** Where Atelier's window opens: where it was left, as long as that is still on a screen. */
import type { Rectangle } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';

const Side = z.number().int().min(-100_000).max(100_000);
const Place = z.object({ x: Side, y: Side, width: Side.positive(), height: Side.positive(), maximized: z.boolean().default(false) });
export type WindowPlace = z.infer<typeof Place>;

const DEFAULT = { width: 1440, height: 900 };
export const MIN_WINDOW = { width: 760, height: 520 };
/** This much of the top edge has to be on a screen: what a person drags a window by. */
const GRIP = { width: 120, height: 32 };
/** A further window doesn't lie exactly over the last one. */
const STEP = 28;

export function readPlace(path: string): WindowPlace | null {
  try {
    return Place.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
}

export function writePlace(path: string, place: WindowPlace): void {
  try {
    writeFileSync(path, JSON.stringify(place));
  } catch {
    // A full disk: it opens at the usual size next time.
  }
}

const shared = (a: Rectangle, b: Rectangle) => ({
  width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
});

/** `areas`: the screens without their Dock or taskbar, the main one first. No `x` and `y`: in the middle. */
export function placeWindow(saved: WindowPlace | null, areas: readonly Rectangle[], beside?: Rectangle): { width: number; height: number; x?: number; y?: number } {
  const main = areas[0];
  if (!main) return DEFAULT;
  const fit = (size: { width: number; height: number }, area: Rectangle) => ({
    width: Math.max(MIN_WINDOW.width, Math.min(size.width, area.width)),
    height: Math.max(MIN_WINDOW.height, Math.min(size.height, area.height)),
  });
  const from = beside ? { ...beside, x: beside.x + STEP, y: beside.y + STEP } : saved;
  if (!from) return fit(DEFAULT, main);
  const top = { x: from.x, y: from.y, width: from.width, height: GRIP.height };
  const area = areas.find((a) => {
    const on = shared(top, a);
    return on.width >= GRIP.width && on.height >= GRIP.height;
  });
  // Its screen is gone, or it lay outside.
  if (!area) return fit(from, main);
  return { ...fit(from, area), x: from.x, y: from.y };
}
