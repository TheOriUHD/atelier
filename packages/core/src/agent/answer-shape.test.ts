import { describe, expect, it } from 'vitest';
import { answerShapeNote, progressNote, QUIET_STEPS, type LookUps } from './chat-service.ts';

const run = (tools: string[]) => {
  const looked: LookUps = { count: 0, changed: false };
  return tools.map((t) => answerShapeNote(looked, t, {}));
};

describe('answerShapeNote', () => {
  it('rides on every look-up from the third on, so it is next to the answer', () => {
    const notes = run(Array.from({ length: 6 }, () => 'WebSearch'));
    const at = notes.flatMap((n, i) => (n ? [i + 1] : []));
    expect(at).toEqual([3, 4, 5, 6]);
    expect(notes[2]).toMatch(/verdict/);
    expect(notes[2]).toMatch(/no headings/i);
  });
  it('stops once the turn changes something', () => {
    expect(run(['Read', 'Edit', 'Read', 'Read', 'Read', 'Read']).every((n) => n === null)).toBe(true);
  });
  it('says after a visual how short the text beside it is, also after look-ups, but not in the middle of changes', () => {
    const [, , visual, after] = run(['WebSearch', 'WebFetch', 'inline_visual', 'WebSearch']);
    expect(visual).toMatch(/it is the explanation/);
    expect(visual).toMatch(/under 200 words/);
    expect(after).toMatch(/verdict/);
    expect(run(['Write', 'inline_visual']).every((n) => n === null)).toBe(true);
  });
  it('stays out of Code, where commands are the work', () => {
    const looked: LookUps = { count: 0, changed: false, code: true };
    expect(Array.from({ length: 40 }, () => answerShapeNote(looked, 'Bash', {})).every((n) => n === null)).toBe(true);
  });
  it('ignores tools that are not look-ups', () => {
    expect(run(['TodoWrite', 'Time', 'Skill', 'TodoWrite', 'Read']).every((n) => n === null)).toBe(true);
  });
});

describe('progressNote', () => {
  it('comes once per so many silent steps, and starts over when the model says something', () => {
    const quiet = { steps: 0 };
    const at = (said: (step: number) => boolean, steps: number) => Array.from({ length: steps }, (_, i) => (progressNote(quiet, said(i + 1), {}) ? i + 1 : 0)).filter(Boolean);
    expect(at(() => false, 3 * QUIET_STEPS + 2)).toEqual([QUIET_STEPS, 2 * QUIET_STEPS, 3 * QUIET_STEPS]);
    quiet.steps = 0;
    expect(at((step) => step % 10 === 0, 100)).toEqual([]);
  });
});
