/** A recipe: what it takes for how many, and cooking along with one large step at a time, the screen kept awake. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ChevronLeft, ChevronRight, Minus, Pause, Play, Plus, RotateCcw } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { Button, Dialog, DialogContent, IconButton, cn } from '../../../components/ui/index.ts';
import { blobUrl } from '../../../lib/platform.ts';
import { Card } from './frame.tsx';
import { stepAt, timerFor } from './timer-engine.ts';
import { minuteOf } from './video.tsx';

type Shown = ShownOf<'recipe'>;
const PARTS: [number, string][] = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];

/** An amount as a cook would say it: 1½, 0.3 kg, 335 g. */
export function amountText(n: number, unit?: string): string {
  const whole = Math.floor(n + 0.02);
  const metric = /^(g|kg|ml|cl|dl|l|mg)$/i.test(unit ?? '');
  if (n >= 100) return String(Math.round(n / 5) * 5);
  if (n >= 10) return String(Math.round(n));
  if (Math.abs(n - Math.round(n)) < 0.05 && n >= 1) return String(Math.round(n));
  if (metric) return String(Math.round(n * 100) / 100);
  const part = PARTS.reduce((a, b) => (Math.abs(b[0] - (n - whole)) < Math.abs(a[0] - (n - whole)) ? b : a));
  return Math.abs(part[0] - (n - whole)) < 0.07 ? `${whole || ''}${part[1]}` : String(Math.round(n * 10) / 10 || 0.1);
}

/** Servings chosen while the app is open. */
const chosen = new Map<string, number>();

export function Recipe({ shown, id }: { shown: Shown; id: string }) {
  const [servings, setServings] = useState(() => chosen.get(id) ?? shown.servings);
  const [cooking, setCooking] = useState(false);
  const change = (n: number) => {
    chosen.set(id, n);
    setServings(n);
  };
  return (
    <Card label="Recipe">
      {shown.photo && <img src={blobUrl(shown.photo.blob)} alt="" className="block h-48 w-full object-cover" />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3.5">
        <h4 className="min-w-0 flex-1 text-title font-medium">{shown.title ?? 'Recipe'}</h4>
        <div role="group" aria-label="Servings" className="flex items-center gap-1 rounded-lg inset-ring inset-ring-line">
          <IconButton icon={Minus} label="Fewer servings" size="sm" disabled={servings <= 1} onClick={() => change(servings - 1)} />
          <span aria-live="polite" className="min-w-16 text-center tabular-nums">for {servings}</span>
          <IconButton icon={Plus} label="More servings" size="sm" disabled={servings >= 100} onClick={() => change(servings + 1)} />
        </div>
      </div>
      <Ingredients shown={shown} servings={servings} className="px-4 pt-3 @md/card:columns-2" />
      <ol className="m-0 flex list-none flex-col gap-2 px-4 pt-3.5">
        {shown.steps.map((s, i) => (
          <li key={i} className="flex gap-3">
            <span aria-hidden="true" className="w-4 shrink-0 text-right text-fg-muted tabular-nums">{i + 1}</span>
            <span className="min-w-0">{s.text}</span>
          </li>
        ))}
      </ol>
      <div className="px-4 pt-4 pb-4">
        <Button variant="primary" leadingIcon={Play} onClick={() => setCooking(true)}>
          Start cooking
        </Button>
      </div>
      <Dialog open={cooking} onOpenChange={setCooking}>
        <DialogContent title={shown.title ?? 'Cooking'} width={860} className="h-[min(92dvh,720px)]">
          <Cook shown={shown} id={id} servings={servings} onDone={() => setCooking(false)} />
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Ingredients({ shown, servings, className }: { shown: Shown; servings: number; className?: string }) {
  return (
    <ul className={cn('m-0 list-none gap-x-8 p-0', className)}>
      {shown.ingredients.map((x, i) => (
        <li key={i} className="flex break-inside-avoid gap-2 py-0.5">
          <span className="min-w-14 shrink-0 text-right font-medium tabular-nums">{x.amount ? `${amountText((x.amount * servings) / shown.servings, x.unit)}${x.unit ? ` ${x.unit}` : ''}` : ''}</span>
          <span className="min-w-0 text-fg-secondary">{x.name}</span>
        </li>
      ))}
    </ul>
  );
}

/** The screen stays on while hands are busy; a browser that can't simply doesn't. */
function useAwake(): void {
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    let over = false;
    const hold = () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      navigator.wakeLock.request('screen').then((l) => (over ? void l.release() : (lock = l)), () => {});
    };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', hold);
      void lock?.release().catch(() => {});
    };
  }, []);
}

const reached = new Map<string, number>();

function Cook({ shown, id, servings, onDone }: { shown: Shown; id: string; servings: number; onDone(): void }) {
  const [at, setAt] = useState(() => reached.get(id) ?? 0);
  const [list, setList] = useState(false);
  useAwake();
  const last = shown.steps.length - 1;
  const go = (i: number) => {
    reached.set(id, i > last ? 0 : i);
    if (i > last) onDone();
    else setAt(Math.max(0, i));
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(Math.min(last, at + 1));
      else if (e.key === 'ArrowLeft') go(at - 1);
    };
    // On the way down: the dialog keeps key presses to itself.
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const step = shown.steps[at]!;
  return (
    <div className="flex h-[calc(min(92dvh,720px)-124px)] flex-col">
      <div className="flex items-center justify-between gap-3 text-body text-fg-muted tabular-nums">
        <span>
          Step {at + 1} of {shown.steps.length}
        </span>
        <Button size="sm" variant="ghost" aria-expanded={list} onClick={() => setList((l) => !l)}>
          {list ? 'Back to the step' : 'Ingredients'}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto py-4">
        {list ? (
          <Ingredients shown={shown} servings={servings} className="text-title sm:columns-2" />
        ) : (
          <p aria-live="polite" className="mx-auto max-w-2xl text-center text-[clamp(22px,4.2vw,34px)] leading-snug font-medium text-balance">
            {step.text}
          </p>
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-2 pb-4">
        {shown.steps.map((s, i) => s.seconds && <StepClock key={i} id={`${id}:${i}`} seconds={s.seconds} name={`Step ${i + 1}`} here={i === at} />)}
      </div>
      <div className="flex items-center justify-between gap-3">
        <Button size="lg" leadingIcon={ChevronLeft} disabled={at === 0} onClick={() => go(at - 1)}>
          Back
        </Button>
        <Button size="lg" variant="primary" trailingIcon={at === last ? undefined : ChevronRight} onClick={() => go(at + 1)}>
          {at === last ? 'Done' : 'Next step'}
        </Button>
      </div>
    </div>
  );
}

/** A step's own timer: large on its step, and small beside later ones for as long as it runs. */
function StepClock({ id, seconds, name, here }: { id: string; seconds: number; name: string; here: boolean }) {
  const steps = useMemo(() => [{ name, seconds }], [name, seconds]);
  const engine = useMemo(() => timerFor(id, steps), [id, steps]);
  const state = useSyncExternalStore(engine.subscribe, engine.get);
  const { left } = stepAt(steps, state.elapsed);
  const over = left <= 0;
  if (!here && !state.running && !(over && state.elapsed)) return null;
  return (
    <Button size={here ? 'lg' : 'sm'} leadingIcon={state.running ? Pause : over ? RotateCcw : Play} onClick={() => (state.running ? engine.pause() : engine.start())} aria-label={`${name} timer, ${minuteOf(Math.ceil(left / 1000))} left: ${state.running ? 'pause' : 'start'}`} className="tabular-nums">
      {here ? '' : `${name} · `}
      {over ? 'Time’s up' : minuteOf(Math.ceil(left / 1000))}
    </Button>
  );
}
