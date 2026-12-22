/** The forecast for the weather card, from MET Norway (yr.no): worldwide, free, no key; it asks for a User-Agent that names the application. */
import tzlookup from '@photostructure/tz-lookup';
import type { ShownOf, Sky } from '@atelier/protocol';
import { apiGet, json } from '../search/engines/science-shared.ts';
import type { Fetcher } from '../search/types.ts';

type Weather = Omit<ShownOf<'weather'>, 'kind' | 'place'>;

interface Ahead {
  summary?: { symbol_code?: string };
  details?: { precipitation_amount?: number; air_temperature_max?: number; air_temperature_min?: number };
}
interface Body {
  properties?: { timeseries?: { time: string; data: { instant: { details: { air_temperature?: number; wind_speed?: number } }; next_1_hours?: Ahead; next_6_hours?: Ahead } }[] };
}

/** MET's symbol ("lightrainshowers_day") in the card's few words. */
export function skyOf(symbol: string): Sky {
  if (symbol.includes('thunder')) return 'thunder';
  if (symbol.includes('sleet')) return 'sleet';
  if (symbol.includes('snow')) return 'snow';
  if (symbol.includes('showers')) return 'showers';
  if (symbol.includes('rain')) return 'rain';
  if (symbol.startsWith('fog')) return 'fog';
  if (symbol.startsWith('clearsky')) return 'clear';
  if (symbol.startsWith('fair') || symbol.startsWith('partlycloudy')) return 'partly';
  return 'cloudy';
}

/** What a day is remembered by: thunder and snow over rain over clouds, but only when it lasts more than a moment. */
const WEIGHT: Record<Sky, number> = { thunder: 3, snow: 2.5, sleet: 2.5, rain: 2, showers: 1.8, fog: 1, cloudy: 1, partly: 1, clear: 1 };

export function parseForecast(body: string, timeZone: string): Weather | null {
  const series = json<Body>(body)?.properties?.timeseries;
  const first = series?.[0];
  if (!first) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const local = (iso: string) => {
    const p = Object.fromEntries(parts.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
  };
  interface Day { temps: number[]; rain: number; sky: Map<Sky, number>; hours: Weather['days'][number]['hours']; covered: number }
  const days = new Map<string, Day>();
  for (const { time, data } of series) {
    const ahead = data.next_1_hours ?? data.next_6_hours;
    const temperature = data.instant.details.air_temperature;
    if (!ahead || temperature === undefined) continue;
    const span = data.next_1_hours ? 1 : 6;
    const { date, hour } = local(time);
    const day: Day = days.get(date) ?? { temps: [], rain: 0, sky: new Map(), hours: [], covered: 0 };
    days.set(date, day);
    const symbol = ahead.summary?.symbol_code ?? 'cloudy';
    const sky = skyOf(symbol);
    day.temps.push(temperature);
    if (span === 6) day.temps.push(...[ahead.details?.air_temperature_max, ahead.details?.air_temperature_min].filter((t) => t !== undefined));
    day.rain += ahead.details?.precipitation_amount ?? 0;
    day.covered += span;
    // The night's sky says little about the day people plan.
    if (hour + span > 7 && hour < 22) day.sky.set(sky, (day.sky.get(sky) ?? 0) + span * WEIGHT[sky]);
    day.hours.push({ time: `${String(hour).padStart(2, '0')}:00`, temperature, sky, ...(symbol.endsWith('_night') ? { night: true } : {}), rain: ahead.details?.precipitation_amount ?? 0 });
  }
  const symbol = (first.data.next_1_hours ?? first.data.next_6_hours)?.summary?.symbol_code ?? 'cloudy';
  /** The day's sky by how long each lasts; a day with real rain is a rainy one, however much sun is around it. */
  const skyFor = (d: Day): Sky => {
    const ranked = [...d.sky].sort((a, b) => b[1] - a[1]).map(([sky]) => sky);
    return (d.rain >= 3 ? ranked.find((s) => WEIGHT[s] > 1) : undefined) ?? ranked[0] ?? d.hours[0]!.sky;
  };
  const list = [...days].flatMap(([date, d], i): Weather['days'] =>
    // A last day that only has its first hours would claim a high it doesn't know.
    i > 0 && d.covered < 18
      ? []
      : [{ date, min: Math.min(...d.temps), max: Math.max(...d.temps), sky: skyFor(d), rain: Math.round(d.rain * 10) / 10, hours: d.hours }],
  );
  if (!list.length) return null;
  const { air_temperature: temperature = 0, wind_speed: wind } = first.data.instant.details;
  return { timeZone, now: { temperature, sky: skyOf(symbol), ...(symbol.endsWith('_night') ? { night: true } : {}), ...(wind !== undefined ? { wind } : {}) }, days: list };
}

export async function forecast(fetch: Fetcher, at: { lat: number; lon: number }, signal: AbortSignal): Promise<Weather> {
  const url = new URL('https://api.met.no/weatherapi/locationforecast/2.0/complete');
  // Four decimals at most: MET refuses more, as they defeat its cache.
  url.searchParams.set('lat', at.lat.toFixed(3));
  url.searchParams.set('lon', at.lon.toFixed(3));
  const got = await apiGet(fetch, url.href, 'MET Norway', signal);
  if ('failed' in got) throw new Error(got.failed.outcome === 'offline' ? "The weather service can't be reached from this computer." : 'reason' in got.failed ? got.failed.reason : 'The weather service did not answer.');
  const found = parseForecast(got.body, tzlookup(at.lat, at.lon));
  if (!found) throw new Error('The weather service sent no forecast for this place.');
  return found;
}
