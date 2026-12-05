import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ModelInfo } from '@atelier/protocol';
import { TooltipProvider } from '../../components/ui/index.ts';
import { ModelOverridesDialog } from './model-overrides-dialog.tsx';
import { callsTo, model, resetBackend, snapshot } from './test-backend.ts';

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('./test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const QWEN = model('gpu', 'qwen');

function renderDialog(shown: ModelInfo = QWEN) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <ModelOverridesDialog model={shown} open onOpenChange={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

it("saves a model's own system prompt, and clearing it removes the setting", async () => {
  resetBackend({ 'settings.get': () => snapshot({}), 'settings.set': () => snapshot(), 'settings.reset': () => snapshot() });
  renderDialog();
  const prompt = await screen.findByRole('textbox', { name: 'System prompt' });
  fireEvent.change(prompt, { target: { value: '  Answer in British English.\n' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(callsTo('settings.set')).toContainEqual({ layer: 'global', path: ['models', 'overrides', QWEN.ref, 'systemPrompt'], value: 'Answer in British English.' }),
  );
});

it('removes the prompt when the field is emptied', async () => {
  resetBackend({ 'settings.get': () => snapshot({ models: { defaults: {}, aliases: {}, overrides: { [QWEN.ref]: { systemPrompt: 'Old text.' } } } } as never), 'settings.set': () => snapshot(), 'settings.reset': () => snapshot() });
  renderDialog();
  const prompt = await screen.findByRole('textbox', { name: 'System prompt' });
  await waitFor(() => expect((prompt as HTMLTextAreaElement).value).toBe('Old text.'));
  fireEvent.change(prompt, { target: { value: '  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(callsTo('settings.reset')).toContainEqual({ layer: 'global', path: ['models', 'overrides', QWEN.ref, 'systemPrompt'] }));
});

/** A model as a server with prompt sizes sends it. */
const SIZED = model('gpu', 'qwen', { tier: 'full', promptSize: 'standard', promptSizeAuto: 'standard' });
const overrides = (o: object) => snapshot({ models: { defaults: {}, aliases: {}, overrides: { [QWEN.ref]: o } } } as never);
const handlers = (o: object = {}) => ({ 'settings.get': () => overrides(o), 'settings.set': () => snapshot(), 'settings.reset': () => snapshot() });
const SIZE_PATH = ['models', 'overrides', QWEN.ref, 'promptSize'];
const TIER_PATH = ['models', 'overrides', QWEN.ref, 'promptTier'];

async function chooseOption(control: string, option: string) {
  fireEvent.click(await screen.findByRole('combobox', { name: control }));
  const item = await screen.findByRole('option', { name: option });
  fireEvent.pointerDown(item, { pointerType: 'mouse' });
  fireEvent.click(item);
}
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

it('offers the prompt sizes, with what the automatic choice gives the model', async () => {
  resetBackend(handlers());
  renderDialog(SIZED);
  const size = await screen.findByRole('combobox', { name: 'Prompt size' });
  expect(size.textContent).toContain('Automatic (Standard)');
  expect(screen.getByText('Atelier picks the size that fits this model.')).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: 'Prompt tier' })).toBeNull();
  fireEvent.click(size);
  for (const name of ['Light', 'Standard', 'Max']) expect(await screen.findByRole('option', { name })).toBeTruthy();
});

it('choosing a size writes it and clears the older tier', async () => {
  resetBackend(handlers({ promptTier: 'compact' }));
  renderDialog(SIZED);
  // An override that only has the older tier shows as that tier's size.
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Prompt size' }).textContent).toContain('Light'));
  await chooseOption('Prompt size', 'Max');
  expect(screen.getByText(/long guides with worked examples/)).toBeTruthy();
  save();
  await waitFor(() => expect(callsTo('settings.set')).toContainEqual({ layer: 'global', path: SIZE_PATH, value: 'max' }));
  expect(callsTo('settings.reset')).toContainEqual({ layer: 'global', path: TIER_PATH });
});

it('choosing Automatic removes the size and the older tier', async () => {
  resetBackend(handlers({ promptSize: 'max', promptTier: 'full' }));
  renderDialog(SIZED);
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Prompt size' }).textContent).toContain('Max'));
  await chooseOption('Prompt size', 'Automatic (Standard)');
  save();
  await waitFor(() => expect(callsTo('settings.reset')).toContainEqual({ layer: 'global', path: SIZE_PATH }));
  expect(callsTo('settings.reset')).toContainEqual({ layer: 'global', path: TIER_PATH });
  expect(callsTo('settings.set')).toEqual([]);
});

it('leaves an older tier override alone when the size is not touched', async () => {
  resetBackend(handlers({ promptTier: 'compact' }));
  renderDialog(SIZED);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Temperature' }), { target: { value: '0.5' } });
  save();
  await waitFor(() => expect(callsTo('settings.set')).toEqual([{ layer: 'global', path: ['models', 'overrides', QWEN.ref, 'temperature'], value: 0.5 }]));
  expect(callsTo('settings.reset')).toEqual([]);
});

it('keeps the two-way tier control on a server without prompt sizes, and writes only the tier', async () => {
  resetBackend(handlers());
  renderDialog();
  expect(await screen.findByRole('combobox', { name: 'Prompt tier' })).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: 'Prompt size' })).toBeNull();
  await chooseOption('Prompt tier', 'Compact');
  save();
  await waitFor(() => expect(callsTo('settings.set')).toEqual([{ layer: 'global', path: TIER_PATH, value: 'compact' }]));
  expect(callsTo('settings.reset')).toEqual([]);
});
