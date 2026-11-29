/**
 * What the person sets in an artifact's page reaches the assistant without a Save button: the page reports on every
 * change (artifact-frame.tsx), and this passes the latest on a moment after the last change (a slider reports many
 * times a second). A message sends what is still waiting first, so the assistant never reads a pick that is one step
 * behind. An older server has no such call: nothing is lost.
 */
import { rpc } from '../../lib/rpc.ts';

const WAIT_MS = 250;

interface Pending {
  id: string;
  version: number;
  state: string;
  initial: boolean;
  timer: ReturnType<typeof setTimeout>;
}

/** By artifact id and version. */
const waiting = new Map<string, Pending>();
const sending = new Set<Promise<unknown>>();

function send(key: string): void {
  const next = waiting.get(key);
  if (!next) return;
  waiting.delete(key);
  clearTimeout(next.timer);
  const call = rpc()
    .call('artifacts.setState', { id: next.id, version: next.version, state: next.state, initial: next.initial })
    .catch(() => {})
    .finally(() => sending.delete(call));
  sending.add(call);
}

/** `initial`: reported before the person used the page (its defaults), which never replaces what they set. */
export function reportArtifactState(id: string, version: number, state: string, initial: boolean): void {
  const key = `${id}:${version}`;
  const before = waiting.get(key);
  if (before) clearTimeout(before.timer);
  // A pick the person made is never turned back into "initial" by a report that follows it.
  waiting.set(key, { id, version, state, initial: initial && (before?.initial ?? true), timer: setTimeout(() => send(key), WAIT_MS) });
}

/** Sends what is waiting and returns once the backend has it (or after half a second: a message is never held up). */
export async function flushArtifactStates(): Promise<void> {
  for (const key of [...waiting.keys()]) send(key);
  if (!sending.size) return;
  await Promise.race([Promise.allSettled([...sending]), new Promise((resolve) => setTimeout(resolve, 500))]);
}
