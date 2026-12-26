/**
 * Messages sent while the agent works: each shows as waiting at the end of the conversation, joins it
 * at the agent's next step, and can be taken back (its text returns to the message box) or sent now, which interrupts
 * the step in progress; the agent carries on from there.
 *
 * In co-op (design/components.md › Co-op) each shows its author. A turn takes its own author's messages; the others'
 * wait for turns of their own, unless their author asks them to join the one that runs. Only the author takes one back
 * (the host may remove anyone's).
 */
import { sendHooks } from '../../lib/send-hooks.ts';
import { useRef, useState, type RefObject } from 'react';
import { CornerDownLeft, FileText, Merge, X } from 'lucide-react';
import { isCoopMirror, messageText, type OutboxMessage, type Part } from '@atelier/protocol';
import { Button, Icon, IconButton, toast } from '../../components/ui/index.ts';
import { addToDraft } from '../../lib/drafts.ts';
import { rpc } from '../../lib/rpc.ts';
import { askAgain, connectionLost, MAYBE_SENT, sendOnce } from '../../lib/send-once.ts';
import { flushArtifactStates } from '../artifacts/artifact-state.ts';
import { Avatar } from '../coop/avatar.tsx';
import { reportError, useCoopView, wroteIt, type CoopView } from '../coop/coop.ts';
import { answerWithName } from '../coop/coop-models.tsx';
import { useModels } from '../../lib/queries.ts';
import type { ComposerHandle } from './composer.tsx';
import type { Attachments } from './use-attachments.ts';
import { usePending, usePendingSends } from './pending-sends.ts';

/** What a waiting message's actions do; the page owns the message box they put text back into. */
export interface OutboxActions {
  onTakeBack(id: string): void;
  onSendNow(id: string): void;
  /** Co-op: the viewer's message joins the turn running for someone else instead of waiting for its own. */
  onJoinTurn?(id: string): void;
  /** Co-op, the host: takes someone else's waiting message away (it doesn't come into the host's message box). */
  onRemove?(id: string): void;
}

/**
 * `turnFor`: whom the running turn is for (co-op), so a message knows whether it joins that turn or waits for its own.
 */
export function Outbox({ items, actions, turnFor = null }: { items: readonly OutboxMessage[]; actions: OutboxActions; turnFor?: string | null }) {
  const coop = useCoopView();
  if (!items.length) return null;
  return (
    <>
      {items.map((item) => {
        const text = messageText(item.parts);
        const files = item.parts.filter((p) => p.type === 'image' || p.type === 'document').length;
        const author = coop.shared ? coop.person(item.author) : null;
        return (
          <div key={item.id} data-testid="waiting-message" className="flex flex-col items-end gap-1.5">
            {author && <WaitingAuthor name={author.me ? 'You' : author.name} avatar={author.avatar} answerWith={item.answerWith} />}
            <div data-selectable className="max-w-[85%] rounded-2xl px-4 py-3 text-user-text break-words whitespace-pre-wrap text-fg-secondary inset-ring inset-ring-line">
              {text}
              {files > 0 && (
                <span className="mt-1 flex items-center gap-1 text-footnote text-fg-muted">
                  <Icon icon={FileText} className="size-3.5" />
                  {files === 1 ? '1 file' : `${files} files`}
                </span>
              )}
            </div>
            {coop.shared ? <CoopWaiting item={item} coop={coop} turnFor={turnFor} actions={actions} /> : (
              <div className="flex items-center gap-1 text-footnote text-fg-muted">
                <span className="mr-1">Waiting for the next step</span>
                <IconButton icon={X} label="Take back and edit" size="xs" onClick={() => actions.onTakeBack(item.id)} />
                <Button size="sm" variant="ghost" leadingIcon={CornerDownLeft} onClick={() => actions.onSendNow(item.id)}>
                  Send now
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

/** Messages still on their way to the server, in the waiting style with "Sending…" (pending-sends.ts). */
export function PendingSends({ sessionId, arrived }: { sessionId: string; arrived: readonly Arrived[] }) {
  return usePending(sessionId).map((item) => <PendingSend key={item.id} parts={item.parts} arrived={arrived} />);
}

type Arrived = { id: string; role?: string; parts: Part[] };

/**
 * One message on its way. The server shows it in the conversation a moment before it answers the call that sent it:
 * from then on it is that one, or it would stand there twice and the page would scroll down for both and back up.
 */
function PendingSend({ parts, arrived }: { parts: Part[]; arrived: readonly Arrived[] }) {
  const text = messageText(parts);
  const [before] = useState(() => new Set(arrived.map((m) => m.id)));
  if (arrived.some((m) => !before.has(m.id) && (m.role ?? 'user') === 'user' && messageText(m.parts).trim() === text.trim())) return null;
  const files = parts.filter((p) => p.type === 'image' || p.type === 'document').length;
  return (
    <div data-testid="sending-message" className="flex flex-col items-end gap-1.5">
      <div className="max-w-[85%] rounded-2xl bg-user-message px-4 py-3 text-user-text break-words whitespace-pre-wrap text-fg opacity-70">
        {text}
        {files > 0 && (
          <span className="mt-1 flex items-center gap-1 text-footnote text-fg-muted">
            <Icon icon={FileText} className="size-3.5" />
            {files === 1 ? '1 file' : `${files} files`}
          </span>
        )}
      </div>
      <span className="text-footnote text-fg-muted">Sending…</span>
    </div>
  );
}

/** A co-op message's author: avatar 16 and name, 12 muted, above the bubble; `detail` after it ("asked for GPT-6"). */
export function AuthorLabel({ name, avatar, detail }: { name: string; avatar: string | null; detail?: string }) {
  return (
    <span className="flex max-w-[85%] items-center gap-1.5 text-caption text-fg-muted">
      <Avatar name={name} avatar={avatar} size="xs" />
      <span className="truncate">
        {name}
        {detail && ` · ${detail}`}
      </span>
    </span>
  );
}

/** A co-op waiting message's author, and the model it asked for. */
function WaitingAuthor({ name, avatar, answerWith }: { name: string; avatar: string | null; answerWith: string | undefined }) {
  const { data: models } = useModels();
  const coop = useCoopView();
  return <AuthorLabel name={name} avatar={avatar} {...(answerWith ? { detail: `asks for ${answerWithName(answerWith, models, coop.state?.hostModels)}` } : {})} />;
}

/** What a waiting message says in co-op, and what the viewer may do with it. */
function CoopWaiting({ item, coop, turnFor, actions }: { item: OutboxMessage; coop: CoopView; turnFor: string | null; actions: OutboxActions }) {
  const mine = wroteIt(item, coop);
  const author = item.author ?? coop.hostId;
  // The running turn takes it at its next step: its own author's, or one asked to join.
  const joins = !!item.joinTurn || (turnFor !== null && author === turnFor);
  const label = joins ? (item.joinTurn && author !== turnFor ? 'Joins this turn at its next step' : 'Waiting for the next step') : mine ? 'Waits for its own turn' : `Waits for ${coop.person(item.author).name}’s turn`;
  return (
    <div className="flex items-center gap-1 text-footnote text-fg-muted">
      <span className="mr-1">{label}</span>
      {mine && <IconButton icon={X} label="Take back and edit" size="xs" onClick={() => actions.onTakeBack(item.id)} />}
      {!mine && coop.isHost && actions.onRemove && <IconButton icon={X} label="Remove" size="xs" onClick={() => actions.onRemove!(item.id)} />}
      {mine && !joins && actions.onJoinTurn && (
        <Button size="sm" variant="ghost" leadingIcon={Merge} onClick={() => actions.onJoinTurn!(item.id)}>
          Join this turn
        </Button>
      )}
      {mine && joins && !item.joinTurn && (
        <Button size="sm" variant="ghost" leadingIcon={CornerDownLeft} onClick={() => actions.onSendNow(item.id)}>
          Send now
        </Button>
      )}
    </div>
  );
}

/**
 * Puts a message back into the message box: the text on lines of its own, the files as attachments again. When its
 * chat was left meanwhile, into that chat's unsent message. `before`: it was written before what is in the box now.
 */
function putBack(parts: readonly Part[], composer: RefObject<ComposerHandle | null>, attachments: Attachments, before = false): void {
  const text = messageText(parts);
  if (text && composer.current) composer.current.append(text, before);
  else if (text && attachments.draft) addToDraft(attachments.draft, text, before);
  attachments.restore([...parts]);
}

/**
 * The page's send, stop and the waiting messages' actions. A message is always queued: the backend sends it plainly when
 * nothing runs, and only it knows (another message a moment ago, another device, someone else in co-op). One that
 * couldn't be sent goes back into the box, whatever the reason. Stop leaves nothing waiting and gives the texts back to
 * the box; in co-op only the viewer's own.
 */
export function useSessionSend({
  sessionId,
  outbox,
  attachments,
  composer,
  follow,
  coop,
}: {
  sessionId: string;
  outbox: readonly OutboxMessage[];
  attachments: Attachments;
  composer: RefObject<ComposerHandle | null>;
  follow(): void;
  coop?: Pick<CoopView, 'shared' | 'me' | 'hostId' | 'isHost'>;
}) {
  const fail = (e: unknown) => reportError(sessionId, e);
  // Already on their way back into the box: Stop pressed twice gives them back once.
  const returning = useRef(new Set<string>());
  return {
    send(text: string, options: { answerWith?: string } = {}) {
      const parts: Part[] = [...attachments.parts(), ...(text ? [{ type: 'text' as const, text }] : [])];
      attachments.clear();
      // Shown at once as "Sending…" until the server has it.
      const pending = { id: `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`, parts };
      const sends = usePendingSends.getState();
      sends.add(sessionId, pending);
      follow();
      // What the person just set in an artifact's page goes first, so the assistant reads the pick they are writing about.
      void flushArtifactStates()
        .then(() => sendHooks.beforeSend(sessionId))
        .then(() =>
          sendOnce(
            (clientMutationId) => rpc().call('chat.queue', { sessionId, parts: [...parts, ...sendHooks.extraParts()], ...(options.answerWith ? { answerWith: options.answerWith } : {}), clientMutationId }),
            // A co-op host's computer may be an older one, which would take it twice.
            !isCoopMirror(sessionId),
          ),
        )
        .finally(() => sends.remove(sessionId, pending.id))
        .catch((e: unknown) => {
          // Nothing is lost: what couldn't be sent goes back into the box.
          putBack(parts, composer, attachments, true);
          if (connectionLost(e)) toast.error(MAYBE_SENT);
          else fail(e);
        });
    },
    stop() {
      const waiting = (coop?.shared ? outbox.filter((m) => wroteIt(m, coop)) : outbox).filter((m) => !returning.current.has(m.id));
      for (const m of waiting) returning.current.add(m.id);
      void askAgain(() => rpc().call('chat.stop', { sessionId }))
        .then(() => waiting.forEach((m) => putBack(m.parts, composer, attachments)))
        .catch((e: unknown) => {
          for (const m of waiting) returning.current.delete(m.id);
          fail(e);
        });
    },
    actions: {
      onTakeBack(id: string) {
        let asked = 0;
        void askAgain(() => (asked++, rpc().call('chat.unqueue', { sessionId, id })))
          // Taken back just before the connection was lost: asked again, the server no longer has it.
          .then(({ parts }) => putBack(parts.length || asked < 2 ? parts : (outbox.find((m) => m.id === id)?.parts ?? []), composer, attachments))
          .catch(fail);
      },
      onSendNow(id: string) {
        void rpc().call('chat.sendNow', { sessionId, id }).catch(fail);
      },
      onJoinTurn(id: string) {
        // A guest's Send now joins the turn that runs for someone else; the host's would cut it off, so the host's
        // message is queued again, asking to join.
        if (!coop?.isHost) return void rpc().call('chat.sendNow', { sessionId, id }).catch(fail);
        void rpc()
          .call('chat.unqueue', { sessionId, id })
          .then(({ parts }) =>
            parts.length
              ? rpc()
                  .call('chat.queue', { sessionId, parts, joinTurn: true })
                  .catch((e: unknown) => {
                    putBack(parts, composer, attachments);
                    throw e;
                  })
              : undefined,
          )
          .catch(fail);
      },
      onRemove(id: string) {
        void rpc().call('chat.unqueue', { sessionId, id }).catch(fail);
      },
    } satisfies OutboxActions,
  };
}
