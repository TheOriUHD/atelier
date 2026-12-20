import { describe, expect, it } from 'vitest';
import { answerShapeNote, type LookUps } from './chat-service.ts';

const run = (tools: string[]) => {
  const looked: LookUps = { count: 0, changed: false };
  return tools.map((t) => answerShapeNote(looked, t, {}));
};

describe('answerShapeNote', () => {
  it('rides on the fourth look-up, then every tenth', () => {
    const notes = run(Array.from({ length: 24 }, () => 'WebSearch'));
    const at = notes.flatMap((n, i) => (n ? [i + 1] : []));
    expect(at).toEqual([4, 14, 24]);
    expect(notes[3]).toMatch(/verdict/);
  });
  it('stops once the turn changes something', () => {
    expect(run(['Read', 'Edit', 'Read', 'Read', 'Read', 'Read']).every((n) => n === null)).toBe(true);
  });
  it('ignores tools that are not look-ups', () => {
    expect(run(['TodoWrite', 'Time', 'Skill', 'TodoWrite', 'Read']).every((n) => n === null)).toBe(true);
  });
});
