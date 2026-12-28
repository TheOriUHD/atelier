import { describe, expect, it } from 'vitest';
import { STEP_FIELD } from '@atelier/protocol';
import { activityLabel, errorPhrase, withErrors, withStreamedPurpose } from './activity.ts';
import { inputPreview } from './phase.ts';
import { bareCall, stepPurposes, summarize } from './tools.ts';
import type { ActivityStepView } from './turns.ts';

const call = (name: string, purpose?: string, input: object = {}) => ({ name, input: { ...(purpose ? { [STEP_FIELD]: purpose } : {}), ...input } });
const step = (name: string, input: unknown, running = true): ActivityStepView => ({ kind: 'tool', key: 'k', call: { type: 'tool_call', id: 'c', name, input }, result: undefined, running, since: 0, output: undefined });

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

describe('errors a run went on from', () => {
  const error = (key: string): ActivityStepView => ({ kind: 'error', key, error: { code: 'x', message: 'No' } });
  it('end its line', () => {
    expect(withErrors('Ran 3 commands', errorPhrase([error('1')]))).toBe('Ran 3 commands, an error occurred');
    expect(withErrors('', errorPhrase([error('1')]))).toBe('An error occurred');
    expect(withErrors('Ran 3 commands', errorPhrase([error('1'), error('2')]))).toBe('Ran 3 commands, 2 errors occurred');
    expect(withErrors('Ran 3 commands', errorPhrase([]))).toBe('Ran 3 commands');
    expect(activityLabel([error('1')], null)).toBe('Thinking');
  });
});
