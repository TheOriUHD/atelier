/** Starting a conversation from a home page: Chat, a project, Work or Code. */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { z } from 'zod';
import type { AppContract, Part } from '@atelier/protocol';
import { toast } from '../../components/ui/index.ts';
import { SESSION_ROUTE } from '../../app/navigation.ts';
import { useSteadyPrefs } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { sendHooks } from '../../lib/send-hooks.ts';
import { connectionLost, MAYBE_SENT, sendOnce } from '../../lib/send-once.ts';
import { useSplitCell } from '../../lib/split-cell.tsx';
import { lendSsh } from '../../lib/lending.ts';
import { updatingError } from '../coop/coop.ts';
import { lendScratch } from '../workspaces/lend-scratch.tsx';
import { trustWorkspace } from '../workspaces/trust.tsx';
import type { useAttachments } from './use-attachments.ts';

type NewSession = z.input<AppContract['procedures']['sessions.create']['input']>;

/**
 * Creates the session, sends the first message with the attachments and opens it. When sending fails the new,
 * empty session is deleted again, so trying once more doesn't leave one behind. A session in a folder the backend doesn't
 * trust yet (a codespace added before "Trust this workspace?" was asked) asks first, and doesn't start without a yes.
 * Resolves to whether the message was sent: after a no its files and quotes are back, and the message box puts the text
 * back (`Composer` `onSubmit`).
 */
export function useStartSession(attachments: ReturnType<typeof useAttachments>) {
  const navigate = useNavigate();
  // In a split view cell the new session takes the cell's place; elsewhere the page goes to it.
  const cell = useSplitCell();
  const [sending, setSending] = useState(false);
  // Thinking as the screen shows it (`useSteadyPrefs`), not as another device of the person's changed it meanwhile.
  const prefs = useSteadyPrefs();
  // Someone who went on to another page while it started stays there; the new conversation waits in the sidebar.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const start = async (session: NewSession, text: string): Promise<boolean> => {
    if (sending) return false;
    setSending(true);
    let sessionId: string | null = null;
    const own = attachments.parts();
    attachments.clear();
    let sent = false;
    try {
      if (session.workspaceId) {
        const folder = (await rpc().call('workspaces.list', {})).find((w) => w.id === session.workspaceId);
        if (folder && !(await trustWorkspace(folder))) return false;
      }
      // A server makes a session's empty folder on this computer, or on an SSH host reached from it: the person allows that here.
      if (session.scratch?.sshHost) await lendSsh(session.scratch.sshHost);
      else if (session.scratch && !(await lendScratch())) return false;
      const id = (sessionId = (await rpc().call('sessions.create', { ...(prefs ? { thinking: prefs.thinking } : {}), ...session })).id);
      const parts: Part[] = [...own, ...(text ? [{ type: 'text' as const, text }] : []), ...sendHooks.extraParts()];
      await sendHooks.beforeSend(id);
      await sendOnce((clientMutationId) => rpc().call('chat.send', { sessionId: id, parts, clientMutationId }));
      sent = true;
      // Left before it opened: a temporary chat ends when it is left.
      if (!here.current) void (session.temporary && rpc().call('sessions.leave', { id }).catch(() => {}));
      else if (cell) cell.openSession(id);
      else void navigate({ to: SESSION_ROUTE[session.mode], params: { sessionId: id } });
      return true;
    } catch (error) {
      // The connection went while the message was on its way: it may be answered there already, so it isn't deleted.
      if (sessionId && connectionLost(error)) toast.error(MAYBE_SENT);
      else {
        if (sessionId) void rpc().call('sessions.delete', { id: sessionId }).catch(() => {});
        // While the server installs an update it says so calmly.
        if (updatingError(error)) toast.info(describeError(error).message);
        else toast.error(describeError(error).message);
      }
      return false;
    } finally {
      if (!sent) attachments.restore(own);
      setSending(false);
    }
  };
  return { sending, start };
}
