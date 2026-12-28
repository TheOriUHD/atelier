import { describe, expect, it } from 'vitest';
import { STEP_FIELD } from '@atelier/protocol';
import { activityLabel, withStreamedPurpose } from './activity.ts';
import { inputPreview } from './phase.ts';
import { bareCall, purposeSummary, stepPurposes, summarize } from './tools.ts';
import type { ActivityStepView } from './turns.ts';

const call = (name: string, purpose?: string, input: object = {}) => ({ name, input: { ...(purpose ? { [STEP_FIELD]: purpose } : {}), ...input } });
const step = (name: string, input: unknown, running = true): ActivityStepView => ({ kind: 'tool', key: 'k', call: { type: 'tool_call', id: 'c', name, input }, result: undefined, running, since: 0, output: undefined });

describe('what a run of steps was for', () => {
  it('says where it started and what it came to', () => {
    const run = [call('Grep', 'Finding where prices are rounded'), call('Read', 'Reading how the cart adds up'), call('Edit', 'Fixing the rounding everywhere'), call('Bash', undefined, { command: 'npm test', description: 'Checking that the tests pass' })];
    expect(purposeSummary(run)).toBe('Finding where prices are rounded, fixing the rounding everywhere and 2 more');
    expect(purposeSummary(run.slice(0, 2))).toBe('Finding where prices are rounded, reading how the cart adds up');
    expect(purposeSummary(run.slice(0, 1))).toBe('Finding where prices are rounded');
  });

  it('says a purpose shared by several steps once', () => {
    expect(purposeSummary([call('Read', 'Looking at the pictures'), call('Read', 'Looking at the pictures')])).toBe('Looking at the pictures');
  });

  it('leaves the words of other languages as they are', () => {
    expect(purposeSummary([call('Grep', 'Suche die Rundung'), call('Edit', 'Rundung korrigieren')])).toBe('Suche die Rundung, Rundung korrigieren');
  });

  it('gives way to what was done when most steps came without one', () => {
    expect(purposeSummary([call('Read'), call('Edit'), call('Grep', 'Finding it')])).toBeNull();
    expect(purposeSummary([call('Read')])).toBeNull();
    // An older chat: only its command came with a description.
    expect(purposeSummary([call('Read'), call('Bash', undefined, { command: 'npm test', description: 'Run the tests' })])).toBeNull();
    // The task list and the like speak for themselves.
    expect(purposeSummary([call('TodoWrite'), call('TodoWrite'), call('Edit', 'Fixing it')])).toBe('Fixing it');
  });
});

describe('one step', () => {
  it('is described once when the next ones share its line', () => {
    const steps = ['Looking at the pictures', 'Looking at the pictures', 'Naming them'].map((purpose, i) => ({ kind: 'tool' as const, key: String(i), call: call('Read', purpose) }));
    expect([...stepPurposes(steps)]).toEqual([['0', 'Looking at the pictures'], ['2', 'Naming them']]);
  });

  it('says what it is for while it runs, except while its card asks', () => {
    expect(activityLabel([step('Read', { [STEP_FIELD]: 'Finding the total', file_path: '/repo/a.ts' })], '/repo')).toBe('Finding the total');
    expect(activityLabel([step('OpenApp', { [STEP_FIELD]: 'Opening the notes', app: 'Notes' })], null, 'c')).toBe('Asking to use your computer');
  });

  it('says it while the rest of its input is still being written, once the line is whole', () => {
    const label = (json: string) => activityLabel(withStreamedPurpose([step('Write', {})], { k: json }), null);
    expect(label(`{"${STEP_FIELD}": "Setting up the \\"cart\\" page", "content": "<ht`)).toBe('Setting up the "cart" page');
    expect(label(`{"${STEP_FIELD}": "Setting u`)).toBe('Creating ');
    expect(activityLabel(withStreamedPurpose([step('Bash', {})], { k: '{"command":"npm test","description":"Checking the tests"' }), null)).toBe('Checking the tests');
  });

  it('keeps what it did apart from what it is for', () => {
    expect(summarize(bareCall(call('Bash', undefined, { command: 'npm test', description: 'Checking the tests' })), null, null)).toEqual({ verb: 'Ran', target: 'npm test' });
    expect(summarize(bareCall(call('Browser', undefined, { action: 'open', url: 'https://example.com/a', summary: 'Comparing prices' })), null, null)).toEqual({ verb: 'Opened', target: 'example.com' });
    expect(inputPreview({ [STEP_FIELD]: 'Finding it', query: 'tea' })).toBe('tea');
  });
});
