import { describe, expect, it } from 'vitest';
import { needingYou, nextSession } from './session-state.ts';
import { remindTimes } from './remind-times.ts';
import type { SessionSummary } from './domain.ts';

const times = (d: Date) => Object.fromEntries(remindTimes(d).map((t) => [t.id, new Date(t.at)]));

describe('when a chat comes back', () => {
  it('offers tonight only while it is ahead', () => {
    const wed = new Date(2026, 11, 23, 14, 2);
    expect(times(wed)).toEqual({ hours: new Date(2026, 11, 23, 17, 5), tonight: new Date(2026, 11, 23, 19), tomorrow: new Date(2026, 11, 24, 9), week: new Date(2026, 11, 28, 9) });
    expect(times(new Date(2026, 11, 23, 18)).tonight).toBeUndefined();
  });
  it('means the coming morning after midnight, and says Monday once on a Sunday', () => {
    expect(times(new Date(2026, 11, 24, 1)).tomorrow).toEqual(new Date(2026, 11, 24, 9));
    const sunday = times(new Date(2026, 11, 27, 12));
    expect(sunday.week).toBeUndefined();
    expect(sunday.tomorrow).toEqual(new Date(2026, 11, 28, 9));
  });
});

describe('the next chat that needs you', () => {
  const s = (id: string, raw: Partial<SessionSummary>) => ({ id, status: 'idle', updatedAt: 0, ...raw }) as SessionSummary;
  const list = [s('idle', {}), s('new', { finishedUnseen: true, updatedAt: 5 }), s('old', { finishedUnseen: true, updatedAt: 1 }), s('asks', { status: 'waiting', updatedAt: 9 }), s('runs', { status: 'running' })];
  it('goes to the ones that wait first, then to the oldest finished, never to the open one', () => {
    expect(nextSession(list)?.id).toBe('asks');
    expect(nextSession(list, ['asks'])?.id).toBe('old');
    expect(nextSession(list, ['asks', 'old', 'new'])).toBeFalsy();
  });
  it('counts only the ones that wait for the person', () => expect(needingYou(list)).toBe(1));
});
