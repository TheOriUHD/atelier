import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { THIS_COMPUTER, type PendingInteraction } from '@atelier/protocol';
import { callsTo, resetBackend } from '../settings/test-backend.ts';
import { InteractionCard } from './interaction-card.tsx';

// A desktop app's own backend ("Run on this computer"): its cards name that computer. They are read in the app's own
// window, or in a browser signed in to it over the network.
const { grant, where } = vi.hoisted(() => ({ grant: vi.fn(), where: { window: 'desktop' as 'desktop' | 'browser' } }));
vi.mock('../../lib/platform.ts', async (importOriginal) => {
  const desktop = { computer: { grant, allowControl: vi.fn(), status: async () => null, onChanged: () => () => {} }, device: { id: 'mac', name: 'MacBook', platform: 'darwin' } };
  return {
    ...(await importOriginal<object>()),
    get desktop() {
      return where.window === 'desktop' ? desktop : undefined;
    },
  };
});
vi.mock('../../lib/lending.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), useConnection: () => ({ data: where.window === 'desktop' ? { mode: 'local' } : undefined }) }));
vi.mock('../../lib/rpc.ts', async (importOriginal) => {
  const { fakeRpc } = await import('../settings/test-backend.ts');
  return { ...(await importOriginal<object>()), rpc: () => fakeRpc };
});

beforeEach(() => {
  grant.mockClear();
  resetBackend({ 'chat.respond': () => ({ ok: true }) });
});

const steam = { app: { id: 'steam', name: 'Steam' }, category: 'other', tier: 'full', maxTier: 'full', denied: false, granted: null };
const card: PendingInteraction = { kind: 'permission', id: 'i1', payload: { callId: 'c1', toolName: 'ComputerAccess', input: { reason: '', apps: [steam], computer: { deviceId: THIS_COMPUTER, name: 'MacBook' } }, reason: '', suggestedRule: '' } };
const answers = () => callsTo('chat.respond').map((c) => (c as { answer: unknown }).answer);
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <InteractionCard sessionId="s" pending={card} />
    </QueryClientProvider>,
  );

describe("computer use cards of a desktop app's own backend", () => {
  it('are allowed in its own window as before', async () => {
    where.window = 'desktop';
    show();
    fireEvent.click(screen.getByRole('button', { name: /Allow for this session/ }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow' }]));
    expect(grant).toHaveBeenCalledWith({ backend: 'local', sessionId: 's', grants: [{ id: 'steam', tier: 'full' }], always: false });
  });

  it('can be allowed from a browser signed in to it: the answer carries what was picked for that computer', async () => {
    where.window = 'browser';
    show();
    expect(screen.getByText(/For MacBook, where this session runs/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Allow for this session/ }));
    await waitFor(() => expect(answers()).toEqual([{ behavior: 'allow', computer: { grants: [{ id: 'steam', tier: 'full' }], always: false } }]));
    expect(grant).not.toHaveBeenCalled();
  });
});
