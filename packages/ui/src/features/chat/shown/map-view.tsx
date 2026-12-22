/** A map (OpenStreetMap, whose squares come through the backend) with numbered pins, for a list of places or a trip. */
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Minus, Plus } from 'lucide-react';
import { IconButton, cn } from '../../../components/ui/index.ts';
import { rpc } from '../../../lib/rpc.ts';
import { WebLink } from './frame.tsx';
import { fit, MAX_ZOOM, MIN_ZOOM, project, TILE, tilesIn, type Point } from './map-math.ts';

/** Squares already fetched, for every map of the page. */
const squares = new Map<string, Promise<string>>();
function square(z: number, x: number, y: number): Promise<string> {
  const key = `${z}/${x}/${y}`;
  let found = squares.get(key);
  if (!found) {
    found = rpc().call('maps.tile', { z, x, y }).then((r) => `data:image/png;base64,${r.dataBase64}`);
    if (squares.size > 400) squares.clear();
    squares.set(key, found);
    found.catch(() => squares.delete(key));
  }
  return found;
}

function Square({ z, x, y, left, top }: { z: number; x: number; y: number; left: number; top: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    square(z, x, y).then((s) => live && setSrc(s), () => {});
    return () => {
      live = false;
    };
  }, [z, x, y]);
  // Dark theme: the same map with its light turned over, streets and parks keeping their hue.
  return src ? <img src={src} alt="" draggable={false} className="absolute max-w-none dark:[filter:invert(1)_hue-rotate(180deg)_brightness(0.9)_contrast(0.85)]" style={{ left, top, width: TILE, height: TILE }} /> : null;
}

export interface MapSpot {
  name: string;
  lat: number;
  lon: number;
  /** What its pin says; its place in the list otherwise. */
  pin?: string;
}

/** `spots` on a map with numbered pins; `route` joins them with a line in their order. The chosen one is moved to the middle. */
export function MapView({ spots, chosen, onChoose, route, className }: { spots: readonly MapSpot[]; chosen: number | null; onChoose(i: number): void; route?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<{ center: Point; zoom: number } | null>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; center: Point } | null>(null);
  const points = spots.map((i) => project(i.lat, i.lon));
  const at = view ?? (size.width ? fit(points, size.width, size.height) : null);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(([e]) => e && setSize({ width: Math.round(e.contentRect.width), height: Math.round(e.contentRect.height) }));
    sizes.observe(el);
    // The map's squares are asked for only once it is about to be seen.
    const seen = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([e]) => e?.isIntersecting && setNear(true), { rootMargin: '300px' });
    seen?.observe(el);
    return () => {
      sizes.disconnect();
      seen?.disconnect();
    };
  }, []);

  const zoomBy = useCallback((by: number) => setView((v) => {
    const from = v ?? (size.width ? fit(spots.map((i) => project(i.lat, i.lon)), size.width, size.height) : null);
    return from && { ...from, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, from.zoom + by)) };
  }), [spots, size]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let last = 0;
    // Plain scrolling goes through the conversation; with ⌘ or Ctrl (and a pinch, which browsers report so) it zooms.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.timeStamp - last < 160 || Math.abs(e.deltaY) < 2) return;
      last = e.timeStamp;
      zoomBy(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomBy]);

  // Chosen from the list or on the map: it comes to the middle, near enough to see its street.
  const target = chosen === null ? undefined : spots[chosen];
  const [seenTarget, setSeenTarget] = useState(target);
  if (target !== seenTarget) {
    setSeenTarget(target);
    if (target && at) setView({ center: project(target.lat, target.lon), zoom: Math.max(at.zoom, 15) });
    else if (!target) setView(null);
  }

  const world = at ? 2 ** at.zoom * TILE : 1;
  const move = (e: PointerEvent) => {
    if (!drag.current || !at) return;
    const { x, y, center } = drag.current;
    setView({ zoom: at.zoom, center: { x: center.x - (e.clientX - x) / world, y: Math.max(0, Math.min(1, center.y - (e.clientY - y) / world)) } });
  };
  const drop = () => {
    drag.current = null;
    setDragging(false);
  };

  return (
    <div className={cn('relative min-w-0 overflow-hidden bg-fill-ghost-hover', className)}>
      <div
        ref={box}
        role="application"
        aria-label="Map; drag to move"
        className={cn('absolute inset-0 touch-pan-y', dragging ? 'cursor-grabbing' : 'cursor-grab')}
        onPointerDown={(e) => {
          if (!at || e.button !== 0 || (e.target as Element).closest('button')) return;
          drag.current = { x: e.clientX, y: e.clientY, center: at.center };
          setDragging(true);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
        onDoubleClick={() => zoomBy(1)}
      >
        {at && near && tilesIn(at.center, at.zoom, size.width, size.height).map(({ key, ...tile }) => <Square key={key} {...tile} />)}
        {at && route && points.length > 1 && (
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
            <polyline points={points.map((p) => `${(p.x - at.center.x) * world + size.width / 2},${(p.y - at.center.y) * world + size.height / 2}`).join(' ')} fill="none" stroke="#c2410c" strokeWidth="2.5" strokeDasharray="1 6" strokeLinecap="round" />
          </svg>
        )}
        {at &&
          points.map((p, i) => (
            <button
              key={i}
              type="button"
              aria-label={spots[i]!.name}
              title={spots[i]!.name}
              onClick={() => onChoose(i)}
              className={cn('absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-[#fff] text-footnote font-medium text-[#fff] shadow-md outline-none focus-ring', chosen === i ? 'z-10 scale-125 bg-[#000]' : 'bg-[#c2410c]')}
              style={{ left: (p.x - at.center.x) * world + size.width / 2, top: (p.y - at.center.y) * world + size.height / 2 }}
            >
              {spots[i]!.pin ?? i + 1}
            </button>
          ))}
      </div>
      <div className="absolute top-2 right-2 flex flex-col rounded-lg bg-popover shadow-sm inset-ring inset-ring-line">
        <IconButton icon={Plus} label="Zoom in" size="sm" onClick={() => zoomBy(1)} />
        <IconButton icon={Minus} label="Zoom out" size="sm" onClick={() => zoomBy(-1)} />
      </div>
      <WebLink href="https://www.openstreetmap.org/copyright" className="absolute right-0 bottom-0 rounded-tl-md bg-popover/85 px-1.5 py-0.5 text-caption text-fg-secondary hover:underline">
        © OpenStreetMap contributors
      </WebLink>
    </div>
  );
}
