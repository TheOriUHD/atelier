import { describe, expect, it } from 'vitest';
import { dateExists, isTimeZone, nextRun } from './when.ts';

const at = (iso: string) => Date.parse(iso);
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString().slice(0, 16) + 'Z');
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

describe('nextRun', () => {
  it('is the person’s own seven o’clock, in winter and in summer', () => {
    const daily = { type: 'weekly', days: EVERY_DAY, time: '07:00' } as const;
    expect(iso(nextRun(daily, 'Europe/Berlin', at('2026-12-22T05:00:00Z')))).toBe('2026-12-22T06:00Z');
    expect(iso(nextRun(daily, 'Europe/Berlin', at('2026-12-22T06:00:00Z')))).toBe('2026-12-23T06:00Z');
    expect(iso(nextRun(daily, 'Europe/Berlin', at('2027-07-01T05:00:00Z')))).toBe('2027-07-02T05:00Z');
    expect(iso(nextRun(daily, 'America/Los_Angeles', at('2026-12-22T16:00:00Z')))).toBe('2026-12-23T15:00Z');
  });
  it('keeps the hour over the days the clocks change', () => {
    const daily = { type: 'weekly', days: EVERY_DAY, time: '07:00' } as const;
    expect(iso(nextRun(daily, 'Europe/Berlin', at('2027-03-27T06:00:00Z')))).toBe('2027-03-28T05:00Z');
    expect(iso(nextRun(daily, 'Europe/Berlin', at('2027-10-30T05:00:00Z')))).toBe('2027-10-31T06:00Z');
  });
  it('runs once at a time the clocks skip or show twice', () => {
    expect(iso(nextRun({ type: 'once', date: '2027-03-28', time: '02:30' }, 'Europe/Berlin', 0))).toBe('2027-03-28T01:30Z');
    expect(iso(nextRun({ type: 'once', date: '2027-10-31', time: '02:30' }, 'Europe/Berlin', 0))).toBe('2027-10-31T00:30Z');
  });
  it('goes by weekday, and by the last day of a short month', () => {
    expect(iso(nextRun({ type: 'weekly', days: [1], time: '09:00' }, 'UTC', at('2026-12-22T10:00:00Z')))).toBe('2026-12-28T09:00Z');
    expect(iso(nextRun({ type: 'weekly', days: [2], time: '09:00' }, 'UTC', at('2026-12-22T10:00:00Z')))).toBe('2026-12-29T09:00Z');
    expect(iso(nextRun({ type: 'monthly', day: 31, time: '09:00' }, 'UTC', at('2027-01-31T10:00:00Z')))).toBe('2027-02-28T09:00Z');
  });
  it('is over once its one time has passed, and keeps an interval’s beat after a gap', () => {
    expect(nextRun({ type: 'once', date: '2026-12-22', time: '09:00' }, 'UTC', at('2026-12-22T09:00:00Z'))).toBeNull();
    const anchor = at('2026-12-22T09:00:00Z');
    expect(iso(nextRun({ type: 'interval', minutes: 60 }, 'UTC', at('2026-12-22T12:20:00Z'), anchor))).toBe('2026-12-22T13:00Z');
  });
  it('knows real dates and time zones', () => {
    expect([dateExists('2027-02-29'), dateExists('2028-02-29')]).toEqual([false, true]);
    expect([isTimeZone('Europe/Berlin'), isTimeZone('Mars/Base')]).toEqual([true, false]);
  });
});
