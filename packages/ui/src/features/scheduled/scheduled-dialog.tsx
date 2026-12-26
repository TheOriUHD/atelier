/** Making or changing a reminder, a task or a watch by hand. */
import { useState } from 'react';
import { SCHEDULED_MIN_INTERVAL_MINUTES, WATCH_MIN_INTERVAL_MINUTES, SCHEDULED_PROMPT_MAX, SCHEDULED_TITLE_MAX, type ScheduledDraft, type ScheduledItem, type ScheduledKind, type When } from '@atelier/protocol';
import { Button, cn, Dialog, DialogContent, DialogFooter, Field, SegmentedControl, Select, Switch, TextArea, TextField, useUnsaved } from '../../components/ui/index.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { askToNotify } from '../work/notifications.ts';
import { dayName } from './scheduled.ts';

type Repeat = 'once' | 'daily' | 'weekly' | 'monthly' | 'interval';

const KINDS: { value: ScheduledKind; label: string }[] = [
  { value: 'reminder', label: 'Reminder' },
  { value: 'task', label: 'Task' },
  { value: 'watch', label: 'Watch' },
];
const ABOUT: Record<ScheduledKind, string> = {
  reminder: 'Atelier just notifies you.',
  task: 'Atelier does it at that time and notifies you with the result.',
  watch: 'Atelier checks again and again, shows the latest value, and only notifies you when there is something to tell.',
};
const REPEATS: { value: Repeat; label: string }[] = [
  { value: 'once', label: 'Once' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'On some weekdays' },
  { value: 'monthly', label: 'Every month' },
  { value: 'interval', label: 'Every few hours' },
];
const INTERVALS = [5, 15, 30, 60, 120, 180, 360, 720];

const two = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

function repeatOf(when: When): Repeat {
  return when.type === 'weekly' && when.days.length === 7 ? 'daily' : when.type;
}

export function ScheduledDialog({ open, onOpenChange, item, preset }: { open: boolean; onOpenChange(open: boolean): void; item?: ScheduledItem | undefined; preset?: ScheduledDraft | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={item ? 'Edit' : 'Schedule something'} width={480}>
        <Form item={item} preset={preset} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function Form({ item, preset, onDone }: { item: ScheduledItem | undefined; preset: ScheduledDraft | undefined; onDone(): void }) {
  const from = item ?? preset;
  const when = from?.when;
  const [soon] = useState(() => new Date(Date.now() + 3_600_000));
  const [kind, setKind] = useState<ScheduledKind>(from?.kind ?? 'reminder');
  const [title, setTitle] = useState(from?.title ?? '');
  const [prompt, setPrompt] = useState(from && !(from.kind === 'reminder' && from.prompt === from.title) ? from.prompt : '');
  const [repeat, setRepeat] = useState<Repeat>(when ? repeatOf(when) : 'once');
  const [date, setDate] = useState(when?.type === 'once' ? when.date : localDate(soon));
  const [time, setTime] = useState(when && when.type !== 'interval' ? when.time : `${two(soon.getHours())}:00`);
  const [days, setDays] = useState<number[]>(when?.type === 'weekly' && when.days.length < 7 ? when.days : [1, 2, 3, 4, 5]);
  const [day, setDay] = useState(String(when?.type === 'monthly' ? when.day : 1));
  const [minutes, setMinutes] = useState(String(when?.type === 'interval' ? when.minutes : 60));
  const [notify, setNotify] = useState(item?.notify ?? true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useUnsaved([title, prompt]);

  const chosen = (): When =>
    repeat === 'once'
      ? { type: 'once', date, time }
      : repeat === 'monthly'
        ? { type: 'monthly', day: Number(day), time }
        : repeat === 'interval'
          ? { type: 'interval', minutes: Number(minutes) }
          : { type: 'weekly', days: repeat === 'daily' ? [1, 2, 3, 4, 5, 6, 7] : days, time };
  const ready = !!title.trim() && (kind === 'reminder' || !!prompt.trim()) && (repeat === 'interval' || !!time) && (repeat !== 'once' || !!date) && (repeat !== 'weekly' || days.length > 0);

  const save = async () => {
    setSaving(true);
    setError(null);
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    const draft: ScheduledDraft = { kind, title: title.trim(), prompt: prompt.trim() || title.trim(), when: chosen(), notify };
    try {
      if (item) {
        // The time only when it was changed: a done item given a new title stays done.
        const same = JSON.stringify(draft.when) === JSON.stringify(item.when);
        const { when: next, ...rest } = draft;
        await rpc().call('scheduled.update', { id: item.id, patch: same ? rest : { ...rest, when: next }, timeZone });
      } else await rpc().call('scheduled.create', { item: draft, timeZone });
      onDone();
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || saving) return;
        // A click, so the browser may ask.
        if (notify) askToNotify({ notifications: { taskFinished: true, permissionNeeded: true } });
        void save();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <SegmentedControl aria-label="Kind" items={KINDS} value={kind} onValueChange={(v: ScheduledKind) => (setKind(v), v !== 'watch' || repeat !== 'once' || setRepeat('interval'))} />
        <p className="text-caption text-fg-muted">{ABOUT[kind]}</p>
      </div>
      <Field label="Title">
        <TextField autoFocus value={title} maxLength={SCHEDULED_TITLE_MAX} placeholder={kind === 'reminder' ? 'Call the dentist' : kind === 'task' ? 'Morning AI news' : 'Headphones below 80 €'} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={kind === 'reminder' ? 'Details (optional)' : 'What to do'}>
        <TextArea rows={3} value={prompt} maxLength={SCHEDULED_PROMPT_MAX} placeholder={kind === 'reminder' ? '' : kind === 'task' ? 'The five most important AI stories since yesterday, two sentences each, with links.' : 'Check the price of … and tell me when it is below 80 €.'} onChange={(e) => setPrompt(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Repeat" className="min-w-40 flex-1">
          <Select options={REPEATS} value={repeat} onValueChange={(v: Repeat) => setRepeat(v)} />
        </Field>
        {repeat === 'once' && (
          <Field label="Date">
            <TextField type="date" value={date} min={localDate(new Date())} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
        {repeat === 'monthly' && (
          <Field label="Day">
            <Select options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: i === 30 ? '31 (or last)' : String(i + 1) }))} value={day} onValueChange={setDay} />
          </Field>
        )}
        {repeat === 'interval' ? (
          <Field label="Every">
            <Select options={[...new Set([...INTERVALS, Number(minutes)])].sort((a, b) => a - b).filter((m) => m >= (kind === 'task' ? SCHEDULED_MIN_INTERVAL_MINUTES : WATCH_MIN_INTERVAL_MINUTES)).map((m) => ({ value: String(m), label: m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours` }))} value={minutes} onValueChange={setMinutes} />
          </Field>
        ) : (
          <Field label="Time">
            <TextField type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
        )}
      </div>
      {repeat === 'weekly' && (
        <div role="group" aria-label="Weekdays" className="flex gap-1.5">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => {
            const on = days.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={dayName(d, 'long')}
                onClick={() => setDays(on ? days.filter((x) => x !== d) : [...days, d].sort((a, b) => a - b))}
                className={cn('flex h-8 flex-1 items-center justify-center rounded-lg text-caption outline-none transition-colors duration-(--at-duration-fast) focus-ring', on ? 'bg-fg text-bg' : 'bg-fill-ghost-hover text-fg-secondary hover:text-fg')}
              >
                {dayName(d)}
              </button>
            );
          })}
        </div>
      )}
      {kind !== 'reminder' && (
        <div className="flex items-center justify-between gap-4 text-body text-fg">
          <span id="scheduled-notify">Notify me</span>
          <Switch aria-labelledby="scheduled-notify" checked={notify} onCheckedChange={setNotify} />
        </div>
      )}
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
      <DialogFooter className="mt-1">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!ready || saving}>
          {item ? 'Save' : 'Schedule'}
        </Button>
      </DialogFooter>
    </form>
  );
}
