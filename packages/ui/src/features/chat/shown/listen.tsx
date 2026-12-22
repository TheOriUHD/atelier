/** Something to hear: chapters, one large button, and the words being read. */
import { useMemo, useSyncExternalStore } from 'react';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { Button, IconButton, cn } from '../../../components/ui/index.ts';
import { Card } from './frame.tsx';
import { speechFor } from './speech-player.ts';

const RATES = [1, 1.25, 1.5, 0.8];
const minutes = (text: string, rate: number) => Math.max(1, Math.round(text.length / 900 / rate));

export function Listen({ shown, id }: { shown: ShownOf<'listen'>; id: string }) {
  const { chapters } = shown;
  const voice = typeof speechSynthesis !== 'undefined';
  const player = useMemo(() => speechFor(id, chapters), [id, chapters]);
  const state = useSyncExternalStore(player.subscribe, player.get);
  const chapter = chapters[state.chapter]!;
  const pieces = player.pieces[state.chapter] ?? [];
  const begun = state.playing || state.chapter > 0 || state.piece > 0;
  const total = chapters.reduce((n, c) => n + c.text.length, 0);
  const past = chapters.slice(0, state.chapter).reduce((n, c) => n + c.text.length, 0) + pieces.slice(0, state.piece).join(' ').length;
  return (
    <Card label="Listen">
      <div className="flex items-center gap-3.5 px-4 pt-4 pb-3">
        {voice && (
          <button type="button" aria-label={state.playing ? 'Pause' : 'Play'} onClick={state.playing ? player.pause : player.play} className="grid size-12 shrink-0 place-items-center rounded-full bg-interactive text-on-interactive outline-none focus-ring">
            {state.playing ? <Pause className="size-5 fill-current" /> : <Play className="ml-0.5 size-5 fill-current" />}
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{shown.title ?? chapter.name}</p>
          <p className="truncate text-footnote text-fg-muted">{voice ? (begun ? chapter.name : `${chapters.length} chapter${chapters.length === 1 ? '' : 's'}, about ${minutes('x'.repeat(total), state.rate)} min`) : 'This browser has no voice to read with.'}</p>
        </div>
        {voice && (
          <div className="flex shrink-0 items-center">
            <IconButton icon={SkipBack} label="Chapter back" size="sm" onClick={() => player.go(state.piece > 0 ? state.chapter : state.chapter - 1)} />
            <IconButton icon={SkipForward} label="Next chapter" size="sm" disabled={state.chapter >= chapters.length - 1} onClick={() => player.go(state.chapter + 1)} />
            <Button size="sm" variant="ghost" aria-label={`Pace ${state.rate} times; change`} onClick={() => player.pace(RATES[(RATES.indexOf(state.rate) + 1) % RATES.length]!)} className="min-w-12 tabular-nums">
              {state.rate}×
            </Button>
          </div>
        )}
      </div>
      <div aria-hidden="true" className="mx-4 h-1 overflow-hidden rounded-full bg-line">
        <span className="block h-full bg-interactive transition-[width] duration-(--at-duration-base) motion-reduce:transition-none" style={{ width: `${(past / total) * 100}%` }} />
      </div>
      {begun && (
        <p className="px-4 pt-3 leading-relaxed text-fg-muted">
          {pieces.slice(Math.max(0, state.piece - 1), state.piece + 2).map((piece, i) => {
            const at = Math.max(0, state.piece - 1) + i;
            return (
              <span key={at} className={cn(at === state.piece && 'text-fg')}>
                {piece}{' '}
              </span>
            );
          })}
        </p>
      )}
      <ol className="m-0 flex list-none flex-col p-1.5 pt-2.5">
        {chapters.map((c, i) => (
          <li key={i}>
            <button type="button" disabled={!voice} aria-current={begun && i === state.chapter ? 'true' : undefined} onClick={() => player.go(i)} className={cn('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left outline-none focus-ring enabled:hover:bg-fill-ghost-hover', begun && i === state.chapter ? 'font-medium text-fg' : 'text-fg-secondary')}>
              <span aria-hidden="true" className="w-4 shrink-0 text-right text-fg-muted tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className="shrink-0 text-footnote font-normal text-fg-muted tabular-nums">{minutes(c.text, state.rate)} min</span>
            </button>
          </li>
        ))}
      </ol>
    </Card>
  );
}
