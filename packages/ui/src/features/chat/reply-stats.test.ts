import { describe, expect, it } from 'vitest';
import type { Message } from '@atelier/protocol';
import { formatDuration, replyStats, statRows } from './reply-stats.tsx';

const step = (createdAt: number, usage: Message['usage'], calls = 0): Message => ({
  id: `m${createdAt}`, sessionId: 's', parentId: null, role: 'assistant', model: 'p/m', usage, stopReason: 'end', error: null,
  kind: 'normal', summarizesThroughId: null, createdAt,
  parts: Array.from({ length: calls }, (_, i) => ({ type: 'tool_call' as const, id: `c${i}`, name: 'WebSearch', input: {} })),
});

describe('reply stats', () => {
  it('times the whole reply and weighs speeds by tokens', () => {
    const stats = replyStats([
      step(1000, { input: 4000, output: 100, durationMs: 3000, firstTokenMs: 1200, tokensPerSecond: 50, promptPerSecond: 2000 }, 2),
      { ...step(4500, null), role: 'tool' },
      step(5000, { input: 1000, output: 300, durationMs: 7000, tokensPerSecond: 100 }),
    ]);
    expect(stats.workedMs).toBe(11_000);
    expect(stats.firstOutputMs).toBe(1200);
    expect(stats.readingPerSecond).toBe(2000);
    // 400 tokens in 2 s + 3 s.
    expect(stats.writingPerSecond).toBe(80);
    expect(stats.toolCalls).toBe(2);
  });

  it('shows only what was measured', () => {
    expect(statRows(replyStats([step(0, { input: 10, output: 5, durationMs: 800 })]))).toEqual([['Worked', '800 ms']]);
    expect(statRows(replyStats([step(0, null)]))).toEqual([]);
  });

  it('reads durations plainly', () => {
    expect([formatDuration(42), formatDuration(2345), formatDuration(41_200), formatDuration(125_000), formatDuration(120_000)]).toEqual(['42 ms', '2.3 s', '41 s', '2 min 5 s', '2 min']);
  });
});
