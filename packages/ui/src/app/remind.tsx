/** "Remind me": puts a chat away until a time, when it comes back with a yellow dot and a notification. */
import { useState } from 'react';
import { AlarmClock } from 'lucide-react';
import { remindTimes, type SessionSummary } from '@atelier/protocol';
import { Button, Dialog, DialogContent, DialogFooter, Field, MenuItem, MenuSeparator, MenuSubmenu, TextField, toast } from '../components/ui/index.ts';
import { clockTime } from '../lib/dates.ts';
import { describeError, rpc } from '../lib/rpc.ts';

const DAY = 86_400_000;
const date = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/** "today 19:00", "tomorrow 09:00", "Mon, Dec 28, 09:00". */
export function backAt(at: number, now = Date.now()): string {
  const day = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY);
  return `${day === 0 ? 'today' : day === 1 ? 'tomorrow' : `${date.format(at)},`} ${clockTime(at)}`;
}

export function remind(session: SessionSummary, at: number | null): void {
  void rpc()
    .call('sessions.remind', { id: session.id, at })
    .then(() => {
      if (at !== null) toast(`Put away until ${backAt(at)}`, { action: { label: 'Undo', onClick: () => remind(session, null) } });
    })
    .catch((e: unknown) => toast.error(describeError(e).message));
}

export function RemindMenu({ session, onPickTime }: { session: SessionSummary; onPickTime(): void }) {
  return (
    <MenuSubmenu label="Remind me" icon={AlarmClock}>
      {session.remindAt != null && (
        <>
          <MenuItem onClick={() => remind(session, null)}>Bring back now</MenuItem>
          <MenuSeparator />
        </>
      )}
      {remindTimes().map((t) => (
        <MenuItem key={t.id} shortcut={t.id === 'week' ? date.format(t.at) : clockTime(t.at)} onClick={() => remind(session, t.at)}>
          {t.label}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onClick={onPickTime}>Pick a time…</MenuItem>
    </MenuSubmenu>
  );
}

const local = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function RemindDialog({ session, open, onOpenChange }: { session: SessionSummary; open: boolean; onOpenChange(open: boolean): void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Remind me about this chat" width={400}>
        <PickTime session={session} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PickTime({ session, onDone }: { session: SessionSummary; onDone(): void }) {
  const [value, setValue] = useState(() => local(session.remindAt ?? remindTimes().find((t) => t.id === 'tomorrow')!.at));
  const at = new Date(value).getTime();
  const [opened] = useState(() => Date.now());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!(at > Date.now())) return;
        remind(session, at);
        onDone();
      }}
    >
      <p className="mb-4 text-body text-fg-muted">It leaves your list and comes back then, marked as waiting for you.</p>
      <Field label="Date and time">
        <TextField type="datetime-local" value={value} min={local(opened)} autoFocus onChange={(e) => setValue(e.target.value)} />
      </Field>
      <DialogFooter>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!(at > opened)}>
          Remind me
        </Button>
      </DialogFooter>
    </form>
  );
}
