/** The forecast: now, the days ahead, and the hours of the day that is chosen. */
import { useState } from 'react';
import { Cloud, CloudFog, CloudHail, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, CloudSunRain, Droplet, Moon, Sun, Wind, type LucideIcon } from 'lucide-react';
import type { ShownOf, Sky } from '@atelier/protocol';
import { cn } from '../../../components/ui/index.ts';
import { Card, WebLink } from './frame.tsx';

const ICONS: Record<Sky, LucideIcon> = { clear: Sun, partly: CloudSun, cloudy: Cloud, fog: CloudFog, rain: CloudRain, showers: CloudSunRain, sleet: CloudHail, snow: CloudSnow, thunder: CloudLightning };
const WORDS: Record<Sky, string> = { clear: 'Clear', partly: 'Partly cloudy', cloudy: 'Cloudy', fog: 'Fog', rain: 'Rain', showers: 'Showers', sleet: 'Sleet', snow: 'Snow', thunder: 'Thunderstorms' };
const TINT: Partial<Record<Sky, string>> = { clear: 'text-[#e39b0b]', partly: 'text-[#e39b0b]', rain: 'text-[#2f8fd8]', showers: 'text-[#2f8fd8]', sleet: 'text-[#5aa9e0]', snow: 'text-[#7fbfe8]', thunder: 'text-[#8b6be0]' };

export function SkyIcon({ sky, night, className }: { sky: Sky; night?: boolean | undefined; className: string }) {
  const Icon = night && sky === 'clear' ? Moon : night && sky === 'partly' ? CloudMoon : ICONS[sky];
  return <Icon role="img" aria-label={night && sky === 'clear' ? 'Clear night' : WORDS[sky]} className={cn(className, night && (sky === 'clear' || sky === 'partly') ? 'text-fg-muted' : (TINT[sky] ?? 'text-fg-muted'))} strokeWidth={1.75} />;
}

/** Fahrenheit for someone in the United States; an English-speaking browser elsewhere says nothing about that. */
const fahrenheitHere = () => /-US$/i.test(navigator.language) && /^(America|Pacific\/Honolulu)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone);
let fahrenheit: boolean | null = null;
/** A temperature as this person reads it. */
export const degrees = (c: number): string => {
  fahrenheit ??= fahrenheitHere();
  return `${Math.round(fahrenheit ? (c * 9) / 5 + 32 : c)}°`;
};

export function Weather({ shown }: { shown: ShownOf<'weather'> }) {
  const [f, setF] = useState(() => (fahrenheit ??= fahrenheitHere()));
  const [chosen, setChosen] = useState(0);
  const deg = (c: number) => `${Math.round(f ? (c * 9) / 5 + 32 : c)}°`;
  const day = shown.days[chosen] ?? shown.days[0]!;
  const low = Math.min(...shown.days.map((d) => d.min));
  const span = Math.max(1, Math.max(...shown.days.map((d) => d.max)) - low);
  const named = (date: string, weekday: 'short' | 'long') => new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { weekday, timeZone: 'UTC' });
  // Every other hour is plenty where there is one for each.
  const hours = day.hours.length > 13 ? day.hours.filter((_, i) => i % 2 === 0) : day.hours;
  return (
    <Card label={`Weather in ${shown.place}`}>
      <div className="flex items-start gap-3 px-4 pt-3.5 pb-2">
        <SkyIcon sky={shown.now.sky} night={shown.now.night} className="mt-1 size-9" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{shown.place}</p>
          <p className="text-footnote text-fg-secondary">
            {WORDS[shown.now.sky]}
            {shown.now.wind !== undefined && (
              <span className="ml-2 inline-flex items-center gap-1">
                <Wind aria-label="Wind" className="size-3.5" />
                {f ? `${Math.round(shown.now.wind * 2.237)} mph` : `${Math.round(shown.now.wind * 3.6)} km/h`}
              </span>
            )}
          </p>
        </div>
        <button type="button" onClick={() => { fahrenheit = !f; setF(!f); }} aria-label={`${deg(shown.now.temperature)}${f ? 'F' : 'C'}, show in ${f ? 'Celsius' : 'Fahrenheit'}`} className="rounded-md px-1 text-[28px] leading-9 font-medium tabular-nums outline-none hover:bg-fill-ghost-hover focus-ring">
          {deg(shown.now.temperature)}
          <span className="text-body text-fg-muted">{f ? 'F' : 'C'}</span>
        </button>
      </div>
      <div role="group" aria-label="Days" className="flex overflow-x-auto px-2 pb-2">
        {shown.days.map((d, i) => (
          <button key={d.date} type="button" aria-pressed={i === chosen} aria-label={`${named(d.date, 'long')}: ${WORDS[d.sky]}, ${deg(d.min)} to ${deg(d.max)}`} onClick={() => setChosen(i)} className={cn('flex min-w-14 flex-1 flex-col items-center gap-1 rounded-xl py-2 text-footnote outline-none focus-ring', i === chosen ? 'bg-fill-ghost-hover text-fg' : 'text-fg-secondary hover:bg-fill-ghost-hover')}>
            <span className="font-medium">{named(d.date, 'short')}</span>
            <SkyIcon sky={d.sky} className="size-5" />
            <span className="text-fg tabular-nums">{deg(d.max)}</span>
            <span aria-hidden="true" className="relative h-8 w-1 rounded-full bg-line">
              <span className="absolute inset-x-0 rounded-full bg-fg-muted" style={{ top: `${((low + span - d.max) / span) * 100}%`, bottom: `${((d.min - low) / span) * 100}%`, minHeight: 4 }} />
            </span>
            <span className="text-fg-muted tabular-nums">{deg(d.min)}</span>
          </button>
        ))}
      </div>
      <div aria-label={`Hours of ${named(day.date, 'long')}`} role="group" className="flex overflow-x-auto border-t border-line px-2 py-2">
        {hours.map((h) => (
          <div key={h.time} className="flex min-w-12 flex-1 flex-col items-center gap-1 text-footnote">
            <span className="text-fg-muted tabular-nums">{h.time}</span>
            <SkyIcon sky={h.sky} night={h.night} className="size-4" />
            <span className="tabular-nums">{deg(h.temperature)}</span>
            <span className="flex h-4 items-center gap-0.5 text-caption text-[#1f74b5] tabular-nums dark:text-[#5aa9e0]">{h.rain >= 0.1 && <><Droplet aria-label="Rain" className="size-2.5" />{h.rain.toFixed(1)}</>}</span>
          </div>
        ))}
      </div>
      <p className="px-4 pb-2.5 text-caption text-fg-muted">
        {hours.length > 0 && day.rain >= 0.1 && `${day.rain} mm on ${named(day.date, 'long')} · `}
        <WebLink href="https://www.yr.no" className="hover:underline">Forecast from MET Norway</WebLink>
      </p>
    </Card>
  );
}
