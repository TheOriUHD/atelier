/** Steps that run one after another: the time left large, what to do now and what is next. */
import { useMemo, useSyncExternalStore } from 'react';
import { Bell, BellOff, MessageCircle, MessageCircleOff, Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { Button, IconButton, cn } from '../../../components/ui/index.ts';
import { Card } from './frame.tsx';
import { stepAt, timerFor, totalMs } from './timer-engine.ts';

const clock = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};

export function StepTimer({ shown, id }: { shown: ShownOf<'timer'>; id: string }) {
  const { steps } = shown;
  const engine = useMemo(() => timerFor(id, steps), [id, steps]);
  const state = useSyncExternalStore(engine.subscribe, engine.get);
  const { index, left } = stepAt(steps, state.elapsed);
  const total = totalMs(steps);
  const done = index >= steps.length;
  const step = steps[index];
  const many = steps.length > 1;
  const next = steps[index + 1];
  return (
    <Card label="Timer">
      <div className="flex flex-col items-center px-4 pt-4 pb-3 text-center">
        <div className="flex w-full items-center justify-between text-footnote text-fg-muted tabular-nums">
          <span className="truncate">{shown.title ?? (many ? `Step ${Math.min(index + 1, steps.length)} of ${steps.length}` : '')}</span>
          <span className="flex shrink-0 items-center">
            {many && <IconButton icon={state.voice ? MessageCircle : MessageCircleOff} label={state.voice ? 'Stop saying the steps aloud' : 'Say the steps aloud'} size="sm" onClick={() => engine.toggle('voice')} />}
            <IconButton icon={state.sound ? Bell : BellOff} label={state.sound ? 'Turn the sound off' : 'Turn the sound on'} size="sm" onClick={() => engine.toggle('sound')} />
          </span>
        </div>
        <p aria-live="polite" className="mt-1 text-title font-medium">
          {done ? 'Done' : step!.name}
        </p>
        <p className="min-h-5 max-w-md text-fg-secondary">{!done && step!.note}</p>
        <p role="timer" className="my-2 text-[56px] leading-none font-medium tabular-nums">
          {clock(done ? 0 : left)}
        </p>
        <div aria-hidden="true" className="mt-2 flex w-full gap-1">
          {steps.map((s, i) => (
            <span key={i} className="h-1 min-w-0.5 overflow-hidden rounded-full bg-line" style={{ flexGrow: s.seconds, flexBasis: 0 }}>
              <span className="block h-full bg-interactive" style={{ width: `${i < index ? 100 : i === index ? (1 - left / (s.seconds * 1000)) * 100 : 0}%` }} />
            </span>
          ))}
        </div>
        <div className="mt-1.5 flex w-full justify-between gap-3 text-footnote text-fg-muted tabular-nums">
          <span className="truncate">{next ? `Next: ${next.name}` : ''}</span>
          <span className={cn('shrink-0', !many && 'invisible')}>{clock(total - state.elapsed)} left</span>
        </div>
        <div className="mt-2 flex items-center gap-2">
          {many && <IconButton icon={SkipBack} label="Step back" onClick={() => engine.go(step && left < step.seconds * 1000 - 2000 ? index : Math.max(0, index - 1))} />}
          <Button variant="primary" leadingIcon={state.running ? Pause : done ? RotateCcw : Play} onClick={() => (state.running ? engine.pause() : engine.start())} className="min-w-28">
            {state.running ? 'Pause' : done ? 'Again' : state.elapsed ? 'Resume' : 'Start'}
          </Button>
          {many && <IconButton icon={SkipForward} label="Next step" disabled={done} onClick={() => engine.go(index + 1)} />}
        </div>
      </div>
    </Card>
  );
}
