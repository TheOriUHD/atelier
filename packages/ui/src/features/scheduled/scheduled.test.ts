import { describe, expect, it } from 'vitest';
import type { ScheduledItem } from '@atelier/protocol';
import { momentLabel, stateLabel, whenLabel } from './scheduled.ts';
import { trend } from './scheduled-row.tsx';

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

describe('a watched value over time', () => {
  const of = (...values: string[]) => trend(values.map((value) => ({ value })));
  it('draws numbers with their currency, and nothing for words', () => {
    expect(of('€89', '€79.50', '€99')).toBe('0.0,10.2 30.0,18.0 60.0,2.0');
    expect(of('1.299,00 €', '1.199 €', '1.399 €')).toBe('0.0,10.0 30.0,18.0 60.0,2.0');
    expect(of('2 : 1', '2 : 2', '3 : 2')).toBeNull();
    expect(of('79 €', '80 €')).toBeNull();
  });
});
