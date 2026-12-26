import { describe, expect, it } from 'vitest';
import { parse, startWith } from './args.ts';

const start = (...argv: string[]) => {
  const { values, positionals } = parse(argv);
  return startWith(values, positionals);
};

describe('what a start opens and says', () => {
  it('-r alone lists the sessions', () => {
    expect(start('-r')).toEqual({ prompt: '', resume: null, pick: true });
  });
  it('-r <id> opens that session and never sends the id', () => {
    expect(start('-r', 'abc-1')).toEqual({ prompt: '', resume: 'abc-1', pick: false });
    expect(start('-r', 'abc-1', 'go', 'on')).toEqual({ prompt: 'go on', resume: 'abc-1', pick: false });
  });
  it('everything else is the first message', () => {
    expect(start('fix', 'the tests')).toEqual({ prompt: 'fix the tests', resume: null, pick: false });
    expect(start('-c', 'go on')).toEqual({ prompt: 'go on', resume: null, pick: false });
    expect(start('-r', '-c')).toEqual({ prompt: '', resume: null, pick: false });
  });
});
