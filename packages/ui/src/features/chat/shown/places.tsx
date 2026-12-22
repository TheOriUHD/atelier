/** Places on a map (OpenStreetMap, whose squares come through the backend), numbered as in the list beside it. */
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowUpRight, Minus, Navigation, Plus } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { IconButton, cn } from '../../../components/ui/index.ts';
import { rpc } from '../../../lib/rpc.ts';
import { siteOf } from '../source-link.ts';
import { Card, WebLink } from './frame.tsx';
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

export function Places({ shown }: { shown: ShownOf<'places'> }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<{ center: Point; zoom: number } | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; center: Point } | null>(null);
  const points = shown.items.map((i) => project(i.lat, i.lon));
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
    const from = v ?? (size.width ? fit(shown.items.map((i) => project(i.lat, i.lon)), size.width, size.height) : null);
    return from && { ...from, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, from.zoom + by)) };
  }), [shown, size]);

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
  const choose = (i: number) => {
    setChosen(i);
    if (at) setView({ center: points[i]!, zoom: Math.max(at.zoom, 15) });
  };

  return (
    <Card label="Map" title={shown.title} className={shown.title ? '[&>h4]:pb-3' : ''}>
      <div className="flex flex-col @xl/card:h-80 @xl/card:flex-row">
        <div className="relative h-64 min-w-0 shrink-0 overflow-hidden bg-fill-ghost-hover @xl/card:h-full @xl/card:flex-1">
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
            {at &&
              points.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={shown.items[i]!.name}
                  title={shown.items[i]!.name}
                  onClick={() => choose(i)}
                  className={cn('absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-[#fff] text-footnote font-medium text-[#fff] shadow-md outline-none focus-ring', chosen === i ? 'z-10 scale-125 bg-[#000]' : 'bg-[#c2410c]')}
                  style={{ left: (p.x - at.center.x) * world + size.width / 2, top: (p.y - at.center.y) * world + size.height / 2 }}
                >
                  {i + 1}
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
        <ol className="m-0 flex min-h-0 list-none flex-col overflow-y-auto p-1.5 @xl/card:w-64 @xl/card:shrink-0 @xl/card:border-l @xl/card:border-line">
          {shown.items.map((item, i) => (
            <li key={i} className={cn('group/place relative rounded-xl', chosen === i && 'bg-fill-ghost-hover')}>
              <button type="button" aria-pressed={chosen === i} onClick={() => choose(i)} className="flex w-full gap-2.5 rounded-xl px-2 py-2 pr-9 text-left outline-none hover:bg-fill-ghost-hover focus-ring">
                <span aria-hidden="true" className="w-4 shrink-0 text-right text-fg-muted tabular-nums">{i + 1}</span>
                <span className="min-w-0">
                  <span className="block font-medium">{item.name}</span>
                  {item.note && <span className="block text-footnote text-fg-secondary">{item.note}</span>}
                  {item.address && <span className="block truncate text-footnote text-fg-muted">{item.address}</span>}
                </span>
              </button>
              <span className="absolute top-2 right-2 flex flex-col gap-1.5 text-fg-muted">
                <WebLink href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([item.name, item.address].filter(Boolean).join(', '))}`} label={`Directions to ${item.name}`} className="rounded-sm hover:text-fg">
                  <Navigation className="size-3.5" />
                </WebLink>
                {item.url && (
                  <WebLink href={item.url} label={`Website: ${siteOf(item.url)}`} className="rounded-sm hover:text-fg">
                    <ArrowUpRight className="size-3.5" />
                  </WebLink>
                )}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
