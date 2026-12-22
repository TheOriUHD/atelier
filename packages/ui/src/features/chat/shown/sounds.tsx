/**
 * Sounds to compare: one position for all of them, so switching from one to another goes on at the same moment, which
 * is how a difference is heard. Blind, the names stay hidden until one is picked.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Pause, Play } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { Button, cn } from '../../../components/ui/index.ts';
import { blobUrl } from '../../../lib/platform.ts';
import { Bars, playAlone, useBarCount } from '../generated-audio.tsx';
import { formatClock } from '../video-view.ts';
import { loadPeaks, resample } from '../waveform.ts';
import { Card } from './frame.tsx';
import { useMessageBox } from './message-box.ts';

type Sound = ShownOf<'sounds'>['items'][number];

export function Sounds({ shown }: { shown: ShownOf<'sounds'> }) {
  const tell = useMessageBox();
  const audios = useRef<(HTMLAudioElement | null)[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [second, setSecond] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  // Blind, the order says nothing either: by the files' hashes, the same every time the chat is opened.
  const items = useMemo(() => (shown.blind ? [...shown.items].sort((a, b) => (a.blob < b.blob ? -1 : 1)) : shown.items), [shown]);
  const hidden = !!shown.blind && picked === null;
  const letter = (i: number) => String.fromCharCode(65 + i);

  useEffect(() => {
    if (!playing || current === null) return;
    let frame = 0;
    const tick = () => {
      setSecond(audios.current[current]?.currentTime ?? 0);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, current]);
  useEffect(() => {
    const all = audios.current;
    return () => all.forEach((a) => a?.pause());
  }, []);

  const play = (i: number, at = second) => {
    const el = audios.current[i];
    if (!el) return;
    const length = Number.isFinite(el.duration) ? el.duration : (items[i]!.seconds ?? 0);
    // Past the end of a shorter one: from its start.
    el.currentTime = length && at >= length - 0.05 ? 0 : at;
    setCurrent(i);
    void playAlone(el).catch(() => setPlaying(false));
  };
  const press = (i: number) => {
    if (playing && current === i) audios.current[i]?.pause();
    else play(i);
  };

  return (
    <Card label="Sounds to compare" title={shown.title}>
      <ul className="m-0 flex list-none flex-col p-1.5">
        {items.map((item, i) => (
          <li key={item.blob + i} className={cn('rounded-xl px-2.5 py-2', current === i && 'bg-fill-ghost-hover')}>
            {/* eslint-disable-next-line jsx-a11y/media-has-caption -- a sound file of the person's; there are no words to caption. */}
            <audio
              ref={(el) => {
                audios.current[i] = el;
              }}
              src={blobUrl(item.blob)}
              preload="auto"
              crossOrigin="anonymous"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying((was) => (audios.current.some((a) => a && !a.paused) ? was : false))}
              onEnded={() => {
                setPlaying(false);
                setSecond(0);
              }}
            />
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => press(i)}
                aria-label={`${playing && current === i ? 'Pause' : 'Play'} ${hidden ? letter(i) : item.name}`}
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-fill-primary text-on-primary outline-none hover:bg-fill-primary-hover focus-ring"
              >
                {playing && current === i ? <Pause className="size-4" fill="currentColor" aria-hidden="true" /> : <Play className="size-4 translate-x-px" fill="currentColor" aria-hidden="true" />}
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="truncate font-medium">{hidden ? letter(i) : item.name}</span>
                  {!hidden && item.note && <span className="min-w-0 flex-1 truncate text-footnote text-fg-secondary">{item.note}</span>}
                  {picked === i && <span className="flex items-center gap-1 text-footnote text-success-text"><Check className="size-3.5" aria-hidden="true" />Your pick</span>}
                  <span className="ml-auto shrink-0 text-footnote text-fg-muted tabular-nums">{formatClock(current === i ? second : 0)}{item.seconds !== undefined && ` / ${formatClock(item.seconds)}`}</span>
                </div>
                <Wave item={item} at={current === i ? second : 0} label={hidden ? letter(i) : item.name} onSeek={(at) => play(i, at)} />
              </div>
              {hidden && (
                <Button size="sm" variant="ghost" onClick={() => setPicked(i)}>
                  Pick
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {(hidden || (picked !== null && tell)) && (
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-footnote text-fg-secondary">
          <span>{hidden ? 'Listen, then pick the one you like best to see which it is.' : `You picked ${items[picked!]!.name}.`}</span>
          {!hidden && tell && (
            <Button size="sm" variant="ghost" onClick={() => tell(`Listening blind, I picked ${items[picked!]!.name} over ${items.filter((_, i) => i !== picked).map((s) => s.name).join(' and ')}.`)}>
              Put in my message
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

function Wave({ item, at, label, onSeek }: { item: Sound; at: number; label: string; onSeek(second: number): void }) {
  const [ref, bars] = useBarCount();
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const src = blobUrl(item.blob);
  useEffect(() => {
    let live = true;
    void loadPeaks(src).then((p) => live && setPeaks(p));
    return () => {
      live = false;
    };
  }, [src]);
  const total = item.seconds ?? 0;
  const heights = resample(peaks ?? [0.16], bars);
  return (
    <div className="relative mt-0.5 h-7 rounded-sm has-focus-visible:ring-2 has-focus-visible:ring-focus-ring" ref={ref}>
      <Bars heights={heights} className="bg-line-stronger" />
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - (total ? Math.min(1, at / total) * 100 : 0)}% 0 0)` }}>
        <Bars heights={heights} className="bg-interactive" />
      </div>
      {total > 0 && <input type="range" min={0} max={total} step={0.05} value={Math.min(at, total)} onChange={(e) => onSeek(Number(e.target.value))} aria-label={`Position in ${label}`} aria-valuetext={`${formatClock(at)} of ${formatClock(total)}`} className="absolute inset-0 size-full cursor-pointer opacity-0" />}
    </div>
  );
}
