/** Scheduled (Chat sidebar): what Atelier does later by itself, and what it did. */
import { usePageTitle } from '../../lib/page-title.ts';
import { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { BellRing, CalendarClock, Eye, Newspaper } from 'lucide-react';
import type { ScheduledDraft } from '@atelier/protocol';
import { Button, Icon, Spinner } from '../../components/ui/index.ts';
import { PracticeBox } from './practice.tsx';
import { PushOffer } from './push-offer.tsx';
import { ScheduledDialog } from './scheduled-dialog.tsx';
import { ScheduledRow } from './scheduled-row.tsx';
import { useScheduled } from './scheduled.ts';

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
const IDEAS: { icon: LucideIcon; label: string; detail: string; draft: ScheduledDraft }[] = [
  {
    icon: Newspaper,
    label: 'Morning briefing',
    detail: 'AI, markets and politics, every day at 7',
    draft: { kind: 'task', title: 'Morning briefing', prompt: 'Search the web for what happened since yesterday morning in AI, in the financial markets and in politics. Give me the three most important stories of each, two sentences per story, with a link.', when: { type: 'weekly', days: EVERY_DAY, time: '07:00' } },
  },
  {
    icon: CalendarClock,
    label: 'Weekly review',
    detail: 'The week’s news on a topic, Fridays at 5',
    draft: { kind: 'task', title: 'Weekly review', prompt: 'Sum up this week’s most important developments in …: what changed, why it matters, and what to watch next week. One page at most, with links.', when: { type: 'weekly', days: [5], time: '17:00' } },
  },
  {
    icon: Eye,
    label: 'Watch a price or a page',
    detail: 'Checks every few hours, tells you when it changes',
    draft: { kind: 'watch', title: 'Price watch', prompt: 'Check the price of … and tell me when it is below … €, with the link.', when: { type: 'interval', minutes: 360 } },
  },
  { icon: BellRing, label: 'Reminder', detail: 'Just a nudge at the right time', draft: { kind: 'reminder', title: '', prompt: '', when: { type: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' } } },
];

export function ScheduledPage() {
  usePageTitle('Scheduled');
  const items = useScheduled();
  const [dialog, setDialog] = useState<{ open: boolean; preset?: ScheduledDraft }>({ open: false });
  const current = items?.filter((i) => i.status !== 'done') ?? [];
  const done = items?.filter((i) => i.status === 'done') ?? [];
  return (
    <>
      <div className="app-drag h-(--at-layout-header-height) shrink-0" />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10 max-md:px-4">
        <div className="@container mx-auto max-w-180">
          <div className="mt-1.5 flex items-center gap-2">
            <h1 className="flex-1 font-serif text-page-title text-fg">Scheduled</h1>
            <Button variant="primary" onClick={() => setDialog({ open: true })}>
              New
            </Button>
          </div>
          <p className="mt-1 text-body text-fg-muted">Reminders and work Atelier does by itself. You can also just ask for it in a chat: “remind me at 6” or “every morning, sum up the AI news”.</p>
          <PushOffer />
          <PracticeBox />
          {!items ? (
            <Spinner className="mx-auto mt-24" />
          ) : (
            <>
              {current.length > 0 && (
                <ul className="mt-6 flex flex-col gap-2">
                  {current.map((i) => (
                    <li key={i.id}>
                      <ScheduledRow item={i} />
                    </li>
                  ))}
                </ul>
              )}
              <h2 className="mt-8 text-section-heading text-fg">{current.length ? 'Ideas' : 'Start with one of these'}</h2>
              <ul className="mt-3 grid grid-cols-1 gap-2 @xl:grid-cols-2">
                {IDEAS.map(({ icon, label, detail, draft }) => (
                  <li key={label}>
                    <button type="button" onClick={() => setDialog({ open: true, preset: draft })} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left outline-none inset-ring inset-ring-line transition-colors duration-(--at-duration-fast) focus-ring hover:bg-fill-ghost-hover">
                      <Icon icon={icon} className="shrink-0 text-fg-secondary" />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-body-strong text-fg">{label}</span>
                        <span className="truncate text-caption text-fg-muted">{detail}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {done.length > 0 && (
                <>
                  <h2 className="mt-8 text-section-heading text-fg">Done</h2>
                  <ul className="mt-3 flex flex-col gap-2">
                    {done.slice(0, 30).map((i) => (
                      <li key={i.id}>
                        <ScheduledRow item={i} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      </div>
      <ScheduledDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} preset={dialog.preset} />
    </>
  );
}
