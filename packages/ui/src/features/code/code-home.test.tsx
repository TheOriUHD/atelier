import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSummary } from '@atelier/protocol';
import { TooltipProvider, toast } from '../../components/ui/index.ts';
import { backend, callsTo, model, resetBackend, snapshot } from '../settings/test-backend.ts';
import { FolderHome } from './code-home.tsx';

vi.mock('../../components/ui/index.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../components/ui/index.ts')>();
  return { ...original, toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }) };
});
vi.mock('@tanstack/react-router', async (importOriginal) => ({ ...(await importOriginal<object>()), useNavigate: () => vi.fn(), useSearch: () => ({}) }));
vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  localStorage.clear();
  vi.mocked(toast.error).mockClear();
  resetBackend({ 'models.list': () => [model('fake', 'm')], 'settings.get': () => snapshot(), 'workspaces.list': () => [] });
});

describe('a task that can’t start yet', () => {
  it('stays in the box, without a folder and while the folders are still loading', async () => {
    let folders!: (list: WorkspaceSummary[]) => void;
    backend.handlers['workspaces.list'] = () => new Promise((resolve) => (folders = resolve));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>
          <FolderHome mode="code" />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
    await waitFor(() => expect(callsTo('models.list')).toHaveLength(1));
    await settle();
    fireEvent.change(box, { target: { value: 'fix the build' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Your folders are still loading. Try again in a moment.'));
    folders([]);
    await settle();
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    await settle();
    expect(box.value).toBe('fix the build');
    expect(callsTo('sessions.create')).toEqual([]);
  });
});
