import { describe, expect, it } from 'vitest';
import { STEP_FIELD, STEP_LINE_MAX, bareStepInput, stepLine, withoutStepField } from './step-line.ts';

const read = (value: unknown) => ({ name: 'Read', input: { [STEP_FIELD]: value, file_path: 'a.ts' } });

describe('stepLine', () => {
  it('gives the model’s description of a step', () => {
    expect(stepLine(read('Finding where prices are rounded'))).toBe('Finding where prices are rounded');
    expect(stepLine({ name: 'mcp__github__search', input: { [STEP_FIELD]: 'Looking for the open bug', query: 'x' } })).toBe('Looking for the open bug');
  });

  it('is null without one, or when it isn’t text', () => {
    for (const input of [undefined, null, 'text', [], {}, { file_path: 'a.ts' }]) expect(stepLine({ name: 'Read', input })).toBeNull();
    for (const value of ['', '  \n ', '…', '""', 7, true, null, ['a'], { text: 'a' }]) expect(stepLine(read(value))).toBeNull();
  });

  it('reads the line of the tools that had one of their own, and only of those', () => {
    expect(stepLine({ name: 'Bash', input: { command: 'npm test', description: 'Checking that the tests pass' } })).toBe('Checking that the tests pass');
    expect(stepLine({ name: 'Browser', input: { action: 'click', summary: 'Adds the cable to the cart' } })).toBe('Adds the cable to the cart');
    expect(stepLine({ name: 'Agent', input: { description: 'Survey the repo', prompt: 'p' } })).toBe('Survey the repo');
    expect(stepLine({ name: 'mcp__tasks__create', input: { description: 'The body of the new task' } })).toBeNull();
    expect(stepLine({ name: 'constructor', input: { description: 'x' } })).toBeNull();
  });

  it('cleans it to one line', () => {
    expect(stepLine(read('  "Checking\n\n the\ttotals."  '))).toBe('Checking the totals');
    expect(stepLine(read('Reading\u202e the \u001b[31mfile…'))).toBe('Reading the [31mfile');
    expect(stepLine(read('Comparing 1.2 with 1.3'))).toBe('Comparing 1.2 with 1.3');
  });

  it('is never longer than 120 characters, and never cuts an emoji in half', () => {
    const long = stepLine(read('word '.repeat(100)))!;
    expect(long.length).toBeLessThanOrEqual(STEP_LINE_MAX);
    expect(long.endsWith('word…')).toBe(true);
    const emoji = stepLine(read(`a${'😀'.repeat(100)}`))!;
    expect(emoji.length).toBeLessThanOrEqual(STEP_LINE_MAX);
    expect(emoji.isWellFormed()).toBe(true);
  });
});

describe('the input without the description', () => {
  it('leaves everything else, and the same object when there is nothing to take off', () => {
    const plain = { file_path: 'a.ts' };
    expect(withoutStepField(plain)).toBe(plain);
    expect(withoutStepField(null)).toBeNull();
    expect(withoutStepField(read('x').input)).toEqual({ file_path: 'a.ts' });
    expect(withoutStepField({ command: 'ls', description: 'd' })).toEqual({ command: 'ls', description: 'd' });
  });

  it('takes off a tool’s own description too when only what it does counts, but not a sub-agent’s task', () => {
    expect(bareStepInput({ name: 'Bash', input: { command: 'ls', description: 'd' } })).toEqual({ command: 'ls' });
    expect(bareStepInput({ name: 'Agent', input: { description: 'd', prompt: 'p' } })).toEqual({ description: 'd', prompt: 'p' });
  });
});
