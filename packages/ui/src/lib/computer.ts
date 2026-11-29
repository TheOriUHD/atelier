/**
 * Computer use on this computer (ARCHITECTURE §22), as the desktop app's windows see it: the status main keeps, read
 * again when it changes and when the window comes back to the front (the person may have switched a permission on in
 * System Settings meanwhile).
 */
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { THIS_COMPUTER, type ComputerStatus } from '@atelier/protocol';
import { desktop } from './platform.ts';
import { useConnection } from './lending.ts';

const KEY = ['desktop', 'computer'] as const;

export function useComputerStatus(): ComputerStatus | undefined {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => desktop!.computer!.status(), enabled: !!desktop?.computer, refetchOnWindowFocus: true });
  useEffect(() => desktop?.computer?.onChanged(() => void qc.invalidateQueries({ queryKey: KEY })), [qc]);
  return data;
}

/**
 * Where this window can answer a session's computer use cards, as main's controller keys them: the desktop app's own
 * backend (`local`), or the server it is signed in to (its address), whose sessions use this computer through the
 * device link. A browser can't allow anything on a computer.
 */
export function useComputerHere(card?: unknown): string | null {
  const { data: connection } = useConnection();
  if (!desktop?.computer) return null;
  // A card for another of the person's computers (Remote Control: the session runs there) is allowed on that one.
  const target = cardComputer(card);
  if (connection?.mode === 'local') return !target || target.deviceId === THIS_COMPUTER ? 'local' : null;
  if (target && target.deviceId !== desktop.device.id) return null;
  return connection?.mode === 'server' && connection.serverUrl ? connection.serverUrl : null;
}

/**
 * The other computer of the person's a card is for, whose desktop app allows what is picked in this window (Remote
 * Control: the session runs there; or this is a browser signed in to a desktop app's own backend). Null when the card
 * is for this computer or names none.
 */
export function useRemoteComputer(card: unknown): { deviceId: string; name: string } | null {
  const { data: connection } = useConnection();
  const target = cardComputer(card);
  if (!target) return null;
  if (target.deviceId === THIS_COMPUTER) return desktop && connection?.mode === 'local' ? null : target;
  return target.deviceId !== desktop?.device.id ? target : null;
}

export async function refreshComputer(qc: ReturnType<typeof useQueryClient>, run: () => Promise<unknown>): Promise<void> {
  await run();
  await qc.invalidateQueries({ queryKey: KEY });
}

/** The computer a computer-use card is for, when the server named it (a session that runs on another computer). */
export function cardComputer(card: unknown): { deviceId: string; name: string } | null {
  const computer = card && typeof card === 'object' ? (card as { computer?: unknown }).computer : undefined;
  if (!computer || typeof computer !== 'object') return null;
  const { deviceId, name } = computer as { deviceId?: unknown; name?: unknown };
  return typeof deviceId === 'string' && typeof name === 'string' ? { deviceId, name } : null;
}
