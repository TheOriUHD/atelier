/**
 * Scheduled work (ARCHITECTURE › Scheduled): what Atelier does later by itself. A reminder only tells the person
 * something; a task has the assistant do something and tells them how it went; a watch looks again and again and speaks
 * up only when there is something to say.
 */
import { z } from 'zod';

/** A person's active scheduled items, at most. */
export const SCHEDULED_MAX_PER_USER = 50;
/** The shortest time between two runs that ask a model; a watch, whose value a card shows live, may look more often. */
export const SCHEDULED_MIN_INTERVAL_MINUTES = 15;
export const WATCH_MIN_INTERVAL_MINUTES = 5;
export const SCHEDULED_TITLE_MAX = 120;
export const SCHEDULED_PROMPT_MAX = 8_000;

/** Wall-clock time in the person's own time zone. */
export const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time looks like 07:30.');
export const CalendarDate = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'A date looks like 2026-12-24.');

export const When = z.discriminatedUnion('type', [
  z.object({ type: z.literal('once'), date: CalendarDate, time: ClockTime }),
  /** On these weekdays (1 Monday to 7 Sunday); every day is all seven. */
  z.object({ type: z.literal('weekly'), days: z.array(z.number().int().min(1).max(7)).min(1).max(7), time: ClockTime }),
  /** A month without that day uses its last one. */
  z.object({ type: z.literal('monthly'), day: z.number().int().min(1).max(31), time: ClockTime }),
  z.object({ type: z.literal('interval'), minutes: z.number().int().min(1).max(60 * 24 * 7) }),
]);
export type When = z.infer<typeof When>;

export const ScheduledKind = z.enum(['reminder', 'task', 'watch']);
export type ScheduledKind = z.infer<typeof ScheduledKind>;

/** What a watch last saw, as its card shows it: "79 €", "2 : 1", "Out for delivery". */
export const LiveValue = z.object({
  value: z.string(),
  note: z.string().optional(),
  at: z.number(),
  /** The values before it that differed, oldest first, with this one last. */
  history: z.array(z.object({ at: z.number(), value: z.string() })),
});
export type LiveValue = z.infer<typeof LiveValue>;

export const ScheduledItem = z.object({
  id: z.string(),
  kind: ScheduledKind,
  title: z.string(),
  /** What the assistant is asked each time; for a reminder, what to remind of. */
  prompt: z.string(),
  when: When,
  timeZone: z.string(),
  status: z.enum(['active', 'paused', 'done']),
  /** The chat its results go to; null until there is one. */
  sessionId: z.string().nullable(),
  model: z.string().nullable(),
  /** Whether it sends a notification. */
  notify: z.boolean(),
  nextAt: z.number().nullable(),
  lastAt: z.number().nullable(),
  /** `quiet`: a watch looked and had nothing to say. */
  lastResult: z.enum(['done', 'quiet', 'failed', 'running']).nullable(),
  lastError: z.string().nullable(),
  runs: z.number(),
  live: LiveValue.nullable(),
  createdAt: z.number(),
});
export type ScheduledItem = z.infer<typeof ScheduledItem>;

export const ScheduledDraft = z.object({
  kind: ScheduledKind,
  title: z.string().trim().min(1).max(SCHEDULED_TITLE_MAX),
  prompt: z.string().trim().min(1).max(SCHEDULED_PROMPT_MAX),
  when: When,
  model: z.string().max(300).nullable().optional(),
  notify: z.boolean().optional(),
});
export type ScheduledDraft = z.infer<typeof ScheduledDraft>;

/** Something to tell the person now, wherever they are: a notification on every device that wants them. */
export const DeviceNotice = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  /** The conversation a click opens. */
  sessionId: z.string().nullable(),
  mode: z.enum(['chat', 'work', 'code']).nullable(),
});
export type DeviceNotice = z.infer<typeof DeviceNotice>;

/** A question the person got wrong, or wants to keep: it comes back after a day, then after longer and longer gaps. */
export const PracticeCard = z.object({
  id: z.string(),
  topic: z.string().optional(),
  question: z.string(),
  options: z.array(z.string()),
  answer: z.number().int().nonnegative(),
  why: z.string().optional(),
  /** How often in a row it was right. */
  streak: z.number().int(),
  dueAt: z.number(),
});
export type PracticeCard = z.infer<typeof PracticeCard>;
export const PracticeDraft = z.object({
  topic: z.string().max(120).optional(),
  question: z.string().min(1).max(500),
  options: z.array(z.string().min(1).max(300)).min(2).max(6),
  answer: z.number().int().min(0).max(5),
  why: z.string().max(1000).optional(),
});
export type PracticeDraft = z.infer<typeof PracticeDraft>;
