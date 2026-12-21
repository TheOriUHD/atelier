import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceSummary } from '@atelier/protocol';
import { TooltipProvider } from '../../components/ui/index.ts';
import { backend } from '../settings/test-backend.ts';
import { FilePreview } from './file-preview.tsx';

vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

const workspace: WorkspaceSummary = { id: 'w', kind: 'local', name: 'chat', root: '/home/sandbox/chat', host: null, deviceId: null, available: true, scratch: true, lastUsedAt: 0 };

describe('FilePreview', () => {
  it('shows a PDF’s pages, ten at a time, as the backend draws them', async () => {
    const asked: string[] = [];
    backend.handlers = {
      'workspaces.pdfPages': (input: { pages: string }) => {
        asked.push(input.pages);
        const [from, to] = input.pages.split('-').map(Number) as [number, number];
        const pages = Array.from({ length: Math.min(to, 12) - from + 1 }, (_, i) => ({ number: from + i, dataBase64: 'iVBORw0KGgo=' }));
        return { total: 12, pages };
      },
    };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>
          <FilePreview workspace={workspace} file={{ path: 'sheet.pdf', name: 'sheet.pdf' }} onClose={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByAltText('sheet.pdf, page 1 of 12')).toBeTruthy();
    expect(screen.getAllByRole('img')).toHaveLength(10);
    // A PDF has no text to copy here.
    expect(screen.queryByRole('button', { name: 'Copy contents' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show pages 11–12 of 12' }));
    expect(await screen.findByAltText('sheet.pdf, page 12 of 12')).toBeTruthy();
    expect(asked).toEqual(['1-10', '11-20']);
  });
});
