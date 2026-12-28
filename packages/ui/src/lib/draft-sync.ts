/**
 * Unsent messages follow the person between their devices: what is typed here is kept by the backend too, and what was
 * typed elsewhere shows up here. The latest change counts. A server from before this keeps drafts in each browser only.
 */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Draft } from '@atelier/protocol';
import { liveWindow, quickWindow } from '../app/solo.ts';
import { applyDraft, draftsOf, followStorage, markDraftKept, onDraftChange, refreshDraft, useDraftScope } from './drafts.ts';
import { newId } from './new-id.ts';
import { getTransport } from './platform.ts';
import { errorCode, rpc } from './rpc.ts';
import { connectionLost } from './send-once.ts';

const TYPING_MS = 800;
/** Typed this recently in another window of this browser or app, and not with the backend yet: it is still being typed. */
const STILL_TYPING_MS = 5000;
/** The windows of one browser or app share the storage the drafts are in; each says which it is, and where. */
const device = deviceId();
const origin = `${device}:${newId()}`;

function deviceId(): string {
  const KEY = 'atelier.draftDevice';
  try {
    const known = localStorage.getItem(KEY);
    if (known) return known;
    const id = newId();
    localStorage.setItem(KEY, id);
    return id;
  } catch {
    return newId();
  }
}

/** `sendOnly`: tells the backend what is typed here and writes nothing that comes from it. */
export function startDraftSync(scope: string, { sendOnly = false } = {}): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let stopped = false;
  let unsupported = false;

  const push = async (key: string) => {
    clearTimeout(timers.get(key));
    timers.delete(key);
    if (stopped || unsupported) return;
    const draft = draftsOf(scope).get(key);
    try {
      await rpc().call('drafts.save', { key, text: draft?.text ?? '', attachments: draft?.attachments ?? [], origin });
      if (draft) markDraftKept(scope, key, draft.at);
    } catch (error) {
      if (errorCode(error) === 'unsupported' || (error as { code?: number }).code === -32601) unsupported = true;
      // Again, once there is a connection. What was emptied isn't among the drafts any more, so nothing else would bring it up:
      // a message that was sent would stand in the box again on the next device.
      else if (connectionLost(error) && !stopped && !timers.has(key)) timers.set(key, setTimeout(() => void push(key), TYPING_MS));
    }
  };
  const later = (key: string) => {
    clearTimeout(timers.get(key));
    // Sent or cleared: at once, so it doesn't come back on another device.
    const empty = !draftsOf(scope).has(key);
    if (empty) void push(key);
    else timers.set(key, setTimeout(() => void push(key), TYPING_MS));
  };

  const offs = [
    followStorage(),
    onDraftChange((stored) => stored.startsWith(`${scope}|`) && later(stored.slice(scope.length + 1))),
    rpc().on('drafts.changed', ({ origin: from, ...draft }) => {
      if (from === origin || sendOnly) return;
      // From a window beside this one: the storage has it already, or something newer typed since.
      if (from.startsWith(`${device}:`)) return refreshDraft(`${scope}|${draft.key}`);
      // What is being typed here is the newer one, and is about to be sent there.
      const mine = draftsOf(scope).get(draft.key);
      if (timers.has(draft.key) || (mine?.kept === false && Date.now() - mine.at < STILL_TYPING_MS)) return;
      applyDraft(scope, draft);
    }),
  ];
  if (!sendOnly) void rpc()
    .call('drafts.list', {})
    .then((list: Draft[]) => {
      if (stopped) return;
      const there = new Map(list.map((d) => [d.key, d]));
      for (const [key, mine] of draftsOf(scope)) {
        const theirs = there.get(key);
        if (mine.kept === false || (mine.kept === undefined && (!theirs || theirs.at < mine.at))) void push(key);
        else if (!theirs) applyDraft(scope, { key, text: '', attachments: [], at: Date.now() });
      }
      for (const draft of list) {
        const mine = draftsOf(scope).get(draft.key);
        if (timers.has(draft.key) || mine?.kept === false || (mine && mine.kept === undefined && draft.at < mine.at)) continue;
        if (mine?.text !== draft.text || mine.attachments.length !== draft.attachments.length) applyDraft(scope, draft);
      }
    })
    .catch(() => undefined);
  const leaving = () => {
    for (const key of [...timers.keys()]) void push(key);
  };
  window.addEventListener('pagehide', leaving);
  return () => {
    leaving();
    stopped = true;
    window.removeEventListener('pagehide', leaving);
    for (const off of offs) off();
  };
}

/**
 * Once per window, while someone is signed in; again after the connection was lost (what changed meanwhile was missed).
 * The quick question's window, loaded ahead and mostly unseen, only sends what is typed in it; a live view has no box.
 */
export function useDraftSync(): void {
  const scope = useDraftScope(true);
  const qc = useQueryClient();
  useEffect(() => {
    if (!scope || liveWindow) return;
    const start = () => startDraftSync(scope, { sendOnly: quickWindow });
    let stop = start();
    const off = getTransport().onReconnect(() => {
      stop();
      stop = start();
    });
    return () => {
      off();
      stop();
    };
  }, [scope, qc]);
}
