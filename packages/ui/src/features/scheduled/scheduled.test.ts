import { describe, expect, it } from 'vitest';
import type { ScheduledItem } from '@atelier/protocol';
import { momentLabel, stateLabel, whenLabel } from './scheduled.ts';

const now = new Date(2026, 11, 22, 12, 0).getTime();
const min = 60_000;

describe('how scheduled work reads', () => {
  it('says when, in words', () => {
    expect(whenLabel({ type: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], time: '07:00' })).toMatch(/^Every day at 7:00/);
    expect(whenLabel({ type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:00' })).toMatch(/^Weekdays at/);
    expect(whenLabel({ type: 'weekly', days: [7], time: '07:00' })).toMatch(/^Every Sunday at/);
    expect(whenLabel({ type: 'interval', minutes: 360 })).toBe('Every 6 hours');
    expect(whenLabel({ type: 'once', date: '2026-12-24', time: '18:00' })).toMatch(/^Thu, Dec 24 at/);
  });
  it('says how long until, or since', () => {
    expect([5, 0.2, -0.2, -5].map((m) => momentLabel(now + m * min, now))).toEqual(['in 5 min', 'in a moment', 'just now', '5 min ago']);
    expect(momentLabel(now + 19 * 60 * min, now)).toMatch(/^tomorrow 7:00/);
    expect(momentLabel(now - 24 * 60 * min, now)).toMatch(/^yesterday/);
  });
  it('never says a done item is still to come', () => {
    expect(stateLabel({ status: 'done', lastResult: 'done', lastAt: now + 400 } as ScheduledItem, now)).toBe('Done just now');
  });
});
