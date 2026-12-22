import { describe, expect, it } from 'vitest';
import type { ScheduledDraft, ScheduledItem } from '@atelier/protocol';
import { createScheduleTool, whenOf, whenText, type ScheduleInput } from './schedule.ts';
import type { ToolContext } from './types.ts';

const now = new Date('2026-12-22T12:00:20Z');
const when = (input: Partial<ScheduleInput>) => whenOf({ action: 'create', ...input }, now, 'Europe/Berlin');

describe('Schedule', () => {
  it('reads times as the person says them', () => {
    expect(when({ in_minutes: 20 })).toEqual({ type: 'once', date: '2026-12-22', time: '13:21' });
    expect(when({ time: '7:00' })).toEqual({ type: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], time: '07:00' });
    expect(when({ time: '18:30', days: ['Friday', 'mon'] })).toEqual({ type: 'weekly', days: [1, 5], time: '18:30' });
    expect(when({ time: '09:00', day_of_month: 1 })).toEqual({ type: 'monthly', day: 1, time: '09:00' });
    expect(when({ every_minutes: 60 })).toEqual({ type: 'interval', minutes: 60 });
    expect(when({})).toBeNull();
    expect(when({ date: '2026-12-24' })).toContain('`time`');
    expect(when({ time: '25:00' })).toContain('07:30');
    expect(when({ in_minutes: 5, every_minutes: 5 })).toContain('one of');
    expect(whenText({ type: 'weekly', days: [1, 2, 3, 4, 5], time: '07:00' })).toBe('every weekday at 07:00');
  });

  it('schedules what was asked, and not from work that is scheduled itself', async () => {
    const made: ScheduledDraft[] = [];
    let itself = false;
    const reported: unknown[] = [];
    const tool = createScheduleTool({
      now: () => now,
      timeZone: async () => 'Europe/Berlin',
      list: async () => [],
      create: async (_s, draft) => {
        made.push(draft);
        return { ...draft, id: 'i1', status: 'active', timeZone: 'Europe/Berlin', nextAt: Date.parse('2026-12-23T06:00:00Z'), lastResult: null } as ScheduledItem;
      },
      update: async () => { throw new Error('There is no such scheduled item.'); },
      remove: async () => {},
      report: async (_s, seen) => void reported.push(seen),
      scheduledTurn: () => itself,
    });
    const run = async (input: ScheduleInput) => { const r = await tool.run(input, { sessionId: 's' } as ToolContext); return { text: (r.content[0] as { text: string }).text, error: !!r.isError }; };
    expect((await run({ action: 'report' })).error).toBe(true);
    await run({ action: 'report', value: ' 79 € ', finished: true });
    expect(reported).toEqual([{ value: '79 €', finished: true }]);
    const ok = await run({ action: 'create', kind: 'task', title: 'AI news', prompt: 'Sum up the AI news', time: '07:00' });
    expect(ok.text).toContain('every day at 07:00 · active; next Wed, 23 Dec 2026, 07:00 (Europe/Berlin)');
    expect(made).toHaveLength(1);
    expect(await run({ action: 'create', kind: 'task', title: 'x', time: '07:00' })).toMatchObject({ error: true });
    expect(await run({ action: 'update', id: 'nope', paused: true })).toEqual({ error: true, text: 'There is no such scheduled item.' });
    itself = true;
    expect(await run({ action: 'create', title: 'again', in_minutes: 5 })).toMatchObject({ error: true });
    expect(made).toHaveLength(1);
  });
});
