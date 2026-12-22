/** When scheduled work is due: wall-clock times in the person's time zone, so 07:00 stays 07:00 when the clocks change. */
import type { When } from '@atelier/protocol';

const DAY_MS = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();

export function isTimeZone(name: string): boolean {
  try {
    format(name);
    return true;
  } catch {
    return false;
  }
}

function format(timeZone: string): Intl.DateTimeFormat {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' });
    formats.set(timeZone, f);
  }
  return f;
}

/** The wall clock at a moment, as if it were UTC. */
function wall(at: number, timeZone: string): number {
  const p = Object.fromEntries(format(timeZone).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}

const offset = (at: number, timeZone: string) => wall(at, timeZone) - Math.floor(at / 1000) * 1000;

/** The moment a wall clock shows this. Skipped by the clocks going forward: as long after the jump. Shown twice: the first. */
function moment(year: number, month: number, day: number, time: string, timeZone: string): number {
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  const before = offset(target - DAY_MS, timeZone);
  const after = offset(target + DAY_MS, timeZone);
  const real = [target - before, target - after].filter((t) => wall(t, timeZone) === target);
  return real.length ? Math.min(...real) : target - before;
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A calendar date that exists (not 30 February). */
export function dateExists(date: string): boolean {
  const [y, m, d] = date.split('-').map(Number);
  return d! <= lastDay(y!, m!);
}

/** The first time after `after` that it is due; null when there is none. An interval counts on from `anchor`. */
export function nextRun(when: When, timeZone: string, after: number, anchor = after): number | null {
  if (when.type === 'once') {
    const [y, m, d] = when.date.split('-').map(Number);
    const at = moment(y!, m!, d!, when.time, timeZone);
    return at > after ? at : null;
  }
  if (when.type === 'interval') {
    const step = when.minutes * 60_000;
    return anchor + Math.max(1, Math.floor((after - anchor) / step) + 1) * step;
  }
  const today = new Date(wall(after, timeZone));
  if (when.type === 'weekly') {
    for (let i = 0; i <= 7; i++) {
      const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
      if (!when.days.includes(day.getUTCDay() || 7)) continue;
      const at = moment(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), when.time, timeZone);
      if (at > after) return at;
    }
    return null;
  }
  for (let i = 0; i <= 2; i++) {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + i, 1));
    const [y, m] = [first.getUTCFullYear(), first.getUTCMonth() + 1];
    const at = moment(y, m, Math.min(when.day, lastDay(y, m)), when.time, timeZone);
    if (at > after) return at;
  }
  return null;
}
