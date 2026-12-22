/** A trip's stops: moved about, as a route, and as a calendar file. */
import type { ShownOf } from '@atelier/protocol';

type Days = ShownOf<'trip'>['days'];
type Stop = Days[number]['stops'][number];

/** The stops with one moved. The times stay where they were: the first stop is still at nine. */
export function move(stops: Stop[], from: number, to: number): Stop[] {
  if (from === to || to < 0 || to >= stops.length) return stops;
  const next = [...stops];
  next.splice(to, 0, ...next.splice(from, 1));
  return next.map(({ time: _, ...stop }, i) => (stops[i]!.time ? { ...stop, time: stops[i]!.time } : stop));
}

const point = (s: Stop) => `${s.lat},${s.lon}`;

/** The whole way on Google Maps, which takes nine places between the first and the last. */
export function routeUrl(stops: readonly Stop[]): string {
  const url = new URL('https://www.google.com/maps/dir/?api=1');
  url.searchParams.set('origin', point(stops[0]!));
  url.searchParams.set('destination', point(stops.at(-1)!));
  if (stops.length > 2) url.searchParams.set('waypoints', stops.slice(1, -1).slice(0, 9).map(point).join('|'));
  return url.href;
}

const escaped = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
/** Lines of at most 75 bytes, as calendars ask (RFC 5545). */
const folded = (line: string): string => {
  const out: string[] = [];
  let now = '';
  let size = 0;
  for (const char of line) {
    const bytes = new TextEncoder().encode(char).length;
    if (size + bytes > 73) {
      out.push(now);
      [now, size] = [' ', 1];
    }
    now += char;
    size += bytes;
  }
  return [...out, now].join('\r\n');
};

/** An iCalendar file: a stop with a time takes until the next one (at most two hours), one without is for the whole day. Times are those of the place. */
export function calendarOf(title: string, days: Days, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const clock = (date: string, minutes: number) => `${date.replaceAll('-', '')}T${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}00`;
  const mins = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const events = days.flatMap((day, d) =>
    !day.date
      ? []
      : day.stops.map((s, i) => {
          const date = day.date!;
          const from = s.time ? mins(s.time) : null;
          const next = day.stops.slice(i + 1).find((x) => x.time)?.time;
          const until = from === null ? null : Math.min(from + 120, 24 * 60 - 1, next && mins(next) > from ? mins(next) : Infinity);
          return [
            'BEGIN:VEVENT',
            `UID:${date}-${d}-${i}-${Math.abs(Math.round(s.lat * 1e4))}@atelierhq.dev`,
            `DTSTAMP:${stamp}`,
            ...(from === null ? [`DTSTART;VALUE=DATE:${date.replaceAll('-', '')}`] : [`DTSTART:${clock(date, from)}`, `DTEND:${clock(date, until!)}`]),
            `SUMMARY:${escaped(s.name)}`,
            ...(s.address ? [`LOCATION:${escaped(s.address)}`] : []),
            `GEO:${s.lat};${s.lon}`,
            ...(s.note || s.url ? [`DESCRIPTION:${escaped([s.note, s.url].filter(Boolean).join('\n'))}`] : []),
            'END:VEVENT',
          ].map(folded);
        }),
  );
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Atelier//Trip//EN', folded(`X-WR-CALNAME:${escaped(title)}`), ...events.flat(), 'END:VCALENDAR', ''].join('\r\n');
}
