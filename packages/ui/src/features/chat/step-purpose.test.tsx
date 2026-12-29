/** What a step is for, in the model's words, in a chat's and in Code's transcript. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { STEP_FIELD } from '@atelier/protocol';
import { CodeActivity, StreamingInputs, WorkspaceRoot } from '../code/tool-cards.tsx';
import { ToolActivity, TranscriptDetail } from './parts.tsx';
import type { ActivityStepView } from './turns.ts';

vi.mock('../../lib/platform.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), getTransport: () => ({ onReconnect: () => () => {} }) }));

type ToolStep = Extract<ActivityStepView, { kind: 'tool' }>;
let n = 0;
function step(name: string, input: Record<string, unknown>, purpose?: string, running = false): ToolStep {
  const id = `c${++n}`;
  return {
    kind: 'tool',
    key: id,
    call: { type: 'tool_call', id, name, input: { ...(purpose ? { [STEP_FIELD]: purpose } : {}), ...input } },
    result: running ? undefined : { type: 'tool_result', callId: id, content: [{ type: 'text', text: 'ok' }] },
    running,
    since: 0,
    output: undefined,
  };
}
const run = () => [
  step('Grep', { pattern: 'round(' }, 'Finding where prices are rounded'),
  step('Read', { file_path: '/repo/src/cart.ts' }, 'Finding where prices are rounded'),
  step('Edit', { file_path: '/repo/src/cart.ts', old_string: 'a', new_string: 'b' }, 'Fixing the rounding everywhere'),
  step('Bash', { command: 'npm test', description: 'Checking that the tests pass' }),
];
const rows = (list: HTMLElement) => within(list).getAllByRole('button').map((r) => r.textContent);

describe('steps the model described, in a chat', () => {
  it('keep the standard line when done, and open to what each was for and did', () => {
    render(<ToolActivity steps={run()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Searched the code, read cart.ts, edited cart.ts, ran a command' }));
    const list = screen.getByRole('list');
    // A purpose shared with the row above isn't said twice.
    expect(rows(list)).toEqual(['Finding where prices are roundedSearched for round( · 1 line', 'Read /repo/src/cart.ts', 'Fixing the rounding everywhereEdit /repo/src/cart.ts', 'Checking that the tests passRan npm test']);
    fireEvent.click(within(list).getByRole('button', { name: /^Read/ }));
    expect(list.textContent).toContain('"file_path"');
    expect(list.textContent).not.toContain(STEP_FIELD);
  });

  it('say what the running one is for, already while its input arrives', () => {
    const { rerender } = render(<ToolActivity steps={[...run(), step('Read', { file_path: 'b.ts' }, 'Looking at the receipt too', true)]} live />);
    expect(screen.getByRole('button', { name: /^Looking at the receipt too/ })).toBeTruthy();
    const writing = step('Write', {}, undefined, true);
    rerender(
      <StreamingInputs.Provider value={{ [writing.key]: `{"${STEP_FIELD}":"Writing the new receipt","content":"<ht` }}>
        <ToolActivity steps={[writing]} live />
      </StreamingInputs.Provider>,
    );
    expect(screen.getByRole('button', { name: /^Writing the new receipt/ })).toBeTruthy();
  });

  it('look as before without descriptions', () => {
    render(<ToolActivity steps={[step('Read', { file_path: 'a.ts' }), step('WebSearch', { query: 'tea' })]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Read a.ts, searched the web' }));
    expect(rows(screen.getByRole('list'))).toEqual(['Read a.ts', 'Searched the web for tea']);
    expect(screen.getAllByText(/searched the web/)).toHaveLength(1);
  });
});

describe('steps the model described, in Code', () => {
  const show = (steps: ToolStep[], view: 'normal' | 'verbose' = 'normal') =>
    render(
      <TranscriptDetail.Provider value={view}>
        <WorkspaceRoot.Provider value="/repo">
          <CodeActivity steps={steps} />
        </WorkspaceRoot.Provider>
      </TranscriptDetail.Provider>,
    );

  it('keep the standard line when done, and open to what each was for and did', () => {
    show(run());
    fireEvent.click(screen.getByRole('button', { name: /^Searched the code, read cart\.ts, edited cart\.ts, ran a command/ }));
    const group = screen.getByRole('group', { name: 'Steps' });
    expect(rows(group)).toEqual(['Finding where prices are roundedSearched for round(1 line', 'Read src/cart.ts', 'Fixing the rounding everywhereEdited src/cart.ts', 'Checking that the tests passnpm test']);
  });

  it('are the finished line of a run of one step, which "Ran a command" would say less well; a changed file is named', () => {
    show([step('Bash', { command: 'make', description: 'Watched the start of a run' })]);
    expect(screen.getByRole('button', { name: 'Watched the start of a run' })).toBeTruthy();
    show([step('Edit', { file_path: '/repo/src/tax.ts', old_string: 'a', new_string: 'b' }, 'Fixing the tax')]);
    expect(screen.getByRole('button', { name: /^Edited tax\.ts/ })).toBeTruthy();
  });

  it('stand above each card in the verbose view, a command’s only as its title', () => {
    show(run(), 'verbose');
    expect(screen.getAllByText('Finding where prices are rounded')).toHaveLength(1);
    expect(screen.getByText('Fixing the rounding everywhere')).toBeTruthy();
    expect(screen.getAllByText('Checking that the tests pass')).toHaveLength(1);
  });
});
