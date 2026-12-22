/** Web Mercator, as every tiled map uses it: the world is a square of 256 · 2^zoom pixels. */
export const TILE = 256;
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 18;

export interface Point {
  x: number;
  y: number;
}

/** Where a place is on the world square, from 0 to 1. */
export function project(lat: number, lon: number): Point {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: (lon + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
}

/** The middle and the closest zoom at which all points are in view, with room around them. */
export function fit(points: readonly Point[], width: number, height: number, margin = 48): { center: Point; zoom: number } {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const room = (px: number, part: number) => (part > 0 ? Math.log2(Math.max(40, px - margin * 2) / (part * TILE)) : 16);
  const zoom = Math.max(MIN_ZOOM, Math.min(16, Math.floor(Math.min(room(width, x1 - x0), room(height, y1 - y0)))));
  return { center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, zoom };
}

/** The squares a view shows, each with where its corner goes in the view. */
export function tilesIn(center: Point, zoom: number, width: number, height: number): { key: string; z: number; x: number; y: number; left: number; top: number }[] {
  const n = 2 ** zoom;
  const left = center.x * n * TILE - width / 2;
  const top = center.y * n * TILE - height / 2;
  const out = [];
  for (let y = Math.max(0, Math.floor(top / TILE)); y <= Math.min(n - 1, Math.floor((top + height) / TILE)); y++)
    for (let x = Math.floor(left / TILE); x <= Math.floor((left + width) / TILE); x++) {
      const wrapped = ((x % n) + n) % n;
      out.push({ key: `${zoom}/${x}/${y}`, z: zoom, x: wrapped, y, left: Math.round(x * TILE - left), top: Math.round(y * TILE - top) });
    }
  return out;
}
