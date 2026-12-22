/** A trip by days: a map with the way between the stops, the weather, and stops the person can reorder and take along. */
import { useMemo, useRef, useState } from 'react';
import { ArrowUpRight, CalendarPlus, GripVertical, Navigation } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { Button, SegmentedControl, cn } from '../../../components/ui/index.ts';
import { siteOf } from '../source-link.ts';
import { Card, WebLink } from './frame.tsx';
import { MapView } from './map-view.tsx';
import { useMessageBox } from './message-box.ts';
import { calendarOf, move, routeUrl } from './trip-plan.ts';
import { degrees, SkyIcon } from './weather.tsx';

type Days = ShownOf<'trip'>['days'];

/** The order a person gave the stops, kept while the app is open. */
const kept = new Map<string, Days>();

const dayName = (date: string | undefined, i: number, length: 'short' | 'long' = 'short') =>
  date ? new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: length, month: 'short', day: 'numeric', timeZone: 'UTC' }) : `Day ${i + 1}`;

export function Trip({ shown, id }: { shown: ShownOf<'trip'>; id: string }) {
  const tell = useMessageBox();
  const [days, setDays] = useState<Days>(() => kept.get(id) ?? shown.days);
  const [day, setDay] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const [dragged, setDragged] = useState<number | null>(null);
  const today = days[day]!;
  const spots = useMemo(() => today.stops.map(({ name, lat, lon }) => ({ name, lat, lon })), [today]);
  const changed = days !== shown.days;
  const order = (from: number, to: number) => {
    const stops = move(today.stops, from, to);
    if (stops === today.stops) return;
    const next = days.map((d, i) => (i === day ? { ...d, stops } : d));
    kept.set(id, next);
    setDays(next);
    setChosen(null);
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([calendarOf(shown.title ?? 'Trip', days)], { type: 'text/calendar' }));
    Object.assign(document.createElement('a'), { href: url, download: `${(shown.title ?? 'Trip').replace(/[^\p{L}\p{N} -]+/gu, '').trim() || 'Trip'}.ics` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const dated = days.some((d) => d.date);
  return (
    <Card label="Trip" title={shown.title}>
      {days.length > 1 && (
        <div className="overflow-x-auto px-4 pt-3">
          <SegmentedControl aria-label="Day" items={days.map((d, i) => ({ value: String(i), label: dayName(d.date, i) }))} value={String(day)} onValueChange={(v: string) => (setDay(Number(v)), setChosen(null))} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 pb-3 text-footnote text-fg-secondary">
        {days.length === 1 && today.date && <span>{dayName(today.date, 0, 'long')}</span>}
        {today.weather && (
          <span className="flex items-center gap-1.5 tabular-nums">
            <SkyIcon sky={today.weather.sky} className="size-4.5" /> {degrees(today.weather.max)} <span className="text-fg-muted">{degrees(today.weather.min)}</span>
          </span>
        )}
        {today.stops.length > 1 && (
          <WebLink href={routeUrl(today.stops)} className="flex items-center gap-1 rounded-sm hover:text-fg">
            <Navigation className="size-3.5" /> Whole route
          </WebLink>
        )}
      </div>
      <div className="flex flex-col border-t border-line @xl/card:h-80 @xl/card:flex-row">
        <MapView key={day} spots={spots} chosen={chosen} onChoose={setChosen} route className="h-56 shrink-0 @xl/card:h-full @xl/card:flex-1" />
        <ol className="m-0 flex min-h-0 list-none flex-col overflow-y-auto p-1.5 @xl/card:w-72 @xl/card:shrink-0 @xl/card:border-l @xl/card:border-line">
          {today.stops.map((stop, i) => (
            <li
              key={`${stop.name}:${stop.lat}`}
              ref={(el) => void (rows.current[i] = el)}
              className={cn('flex items-start rounded-xl', chosen === i && 'bg-fill-ghost-hover', dragged === i && 'bg-surface shadow-md inset-ring inset-ring-line')}
            >
              <button
                type="button"
                aria-label={`Move ${stop.name}: arrow up or down`}
                className="mt-2 cursor-grab touch-none rounded-sm px-0.5 text-fg-muted outline-none focus-ring hover:text-fg active:cursor-grabbing"
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                  e.preventDefault();
                  const to = i + (e.key === 'ArrowUp' ? -1 : 1);
                  order(i, to);
                  requestAnimationFrame(() => rows.current[to]?.querySelector('button')?.focus());
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDragged(i);
                }}
                onPointerMove={(e) => {
                  if (dragged === null) return;
                  const to = rows.current.findIndex((el) => {
                    const box = el?.getBoundingClientRect();
                    return box && e.clientY >= box.top && e.clientY <= box.bottom;
                  });
                  if (to < 0 || to === dragged) return;
                  order(dragged, to);
                  setDragged(to);
                }}
                onPointerUp={() => setDragged(null)}
                onPointerCancel={() => setDragged(null)}
              >
                <GripVertical className="size-4" />
              </button>
              <button type="button" aria-pressed={chosen === i} onClick={() => setChosen(chosen === i ? null : i)} className="flex min-w-0 flex-1 gap-2 rounded-lg px-1.5 py-2 text-left outline-none focus-ring">
                <span aria-hidden="true" className="w-3.5 shrink-0 text-right text-fg-muted tabular-nums">{i + 1}</span>
                <span className="min-w-0">
                  <span className="block font-medium">
                    {stop.time && <span className="mr-1.5 font-normal text-fg-secondary tabular-nums">{stop.time}</span>}
                    {stop.name}
                  </span>
                  {stop.note && <span className="block text-footnote text-fg-secondary">{stop.note}</span>}
                  {stop.address && <span className="block truncate text-footnote text-fg-muted">{stop.address}</span>}
                </span>
              </button>
              {stop.url && (
                <WebLink href={stop.url} label={`Website: ${siteOf(stop.url)}`} className="mt-2.5 mr-2 rounded-sm text-fg-muted hover:text-fg">
                  <ArrowUpRight className="size-3.5" />
                </WebLink>
              )}
            </li>
          ))}
        </ol>
      </div>
      {(dated || (changed && tell)) && (
        <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
          {dated && (
            <Button size="sm" leadingIcon={CalendarPlus} onClick={save}>
              Add to calendar
            </Button>
          )}
          {changed && tell && (
            <Button size="sm" variant="ghost" onClick={() => tell(`I changed the order:\n${days.map((d, i) => `- ${dayName(d.date, i)}: ${d.stops.map((s) => s.name).join(', ')}`).join('\n')}`)}>
              Put changes in my message
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
