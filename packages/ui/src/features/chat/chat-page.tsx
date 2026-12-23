import { sessionPageTitle, usePageTitle } from '../../lib/page-title.ts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MessageBox } from './shown/message-box.ts';
import { useQueryClient } from '@tanstack/react-query';
import { useUnifiedChat } from '../../lib/unified-chat.ts';
import { keys, useWorkspaces } from '../../lib/queries.ts';
import { FolderBadge } from '../code/workspace-picker.tsx';
import { WorkspaceRoot } from '../code/tool-cards.tsx';
import { OutputFiles } from '../work/file-cards.tsx';
import { FilePreview } from '../work/file-preview.tsx';
import { latestRun, linkedFiles, openAction, outputFiles, replyFiles as filesOfReply, saveFile, type OutputFile } from '../work/output-files.ts';
import { FileLinks } from './markdown.tsx';
import { TaskPanel } from '../work/work-page.tsx';
import { useNavigate, useParams } from '@tanstack/react-router';
import { isCoopMirror } from '@atelier/protocol';
import { Spinner, cn, toast } from '../../components/ui/index.ts';
import { draftKeys } from '../../lib/drafts.ts';
import { useLiveSession } from '../../lib/live-session.ts';
import { useMarkSeen } from '../../lib/mark-seen.ts';
import { useModels, useProviderType } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { useUi } from '../../lib/ui-store.ts';
import { isNarrow } from '../../lib/narrow.ts';
import { inExtension } from '../../panel/link.ts';
import { ArtifactPanel } from '../artifacts/artifact-panel.tsx';
import { InteractionCard } from '../code/interaction-card.tsx';
import { FindBar } from './find-bar.tsx';
import { useReading } from './reading.ts';
import { SelectionReply } from './selection-reply.tsx';
import { LiveStatus } from '../code/live-status.tsx';
import { UsageLimitWarning } from './usage-limit-warning.tsx';
import { Composer, FileDropZone, type ComposerHandle } from './composer.tsx';
import { ComposerImages, useImageReference } from './generated-images.tsx';
import { CoworkOffer } from './cowork-offer.tsx';
import { useSessionSend } from './outbox.tsx';
import { ModelPicker } from './model-picker.tsx';
import { PlanLimitWarning } from './plan-usage.tsx';
import { ContextButton } from '../code/context-popover.tsx';
import { GoalBar, ScrollToBottom, SessionHeader, clearCommand, goalCommand, loopCommand, modelCommand, useFollowScroll } from './session-view.tsx';
import { ReplyFiles, Transcript } from './transcript.tsx';
import type { Message } from '@atelier/protocol';
import { useSessionConnectors } from './connector-switches.ts';
import { useSessionImageModel } from './image-model.ts';
import { useSessionResearch } from './research.ts';
import { useAttachments } from './use-attachments.ts';
import { SideChatPanel, btwCommand, useSideChatPanel, useSideChats } from './side-chat.tsx';
import { TemporaryBar } from './temporary.tsx';
import { CoopContext, useCoop } from '../coop/coop.ts';
import { CoopBanner, CoopTyping, coopCommands, coopContextNote, coopReadOnly, useGuestModel } from '../coop/coop-notices.tsx';
import { CoopModelChip, useAnswerModels } from '../coop/coop-models.tsx';

export function ChatPage() {
  const { sessionId } = useParams({ from: '/chat/$sessionId' });
  const live = useLiveSession(sessionId);
  useMarkSeen(sessionId, live.session?.status);
  usePageTitle(sessionPageTitle(live.session));
  const navigate = useNavigate();
  const { data: models } = useModels();
  const [pickingModel, setPickingModel] = useState(false);
  const attachments = useAttachments(live.session?.temporary ? undefined : draftKeys.session(sessionId), isCoopMirror(sessionId) ? sessionId : undefined);
  const follow = useFollowScroll(live, live.session?.status === 'running');
  const { ref: scroller, atBottom, followSmooth, followSent, onScroll } = follow;
  const reading = useReading(sessionId, live, follow, !live.session?.temporary);
  const session = live.session;
  const connectors = useSessionConnectors(session);
  const research = useSessionResearch(session);
  const imageModel = useSessionImageModel(session);
  const model = models?.find((m) => m.ref === session?.model);
  const providerType = useProviderType(model?.providerId);
  // A connector's permission prompt or question keeps the run going.
  const streaming = session?.status === 'running' || session?.status === 'waiting';
  const artifact = useUi((s) => (s.artifact?.sessionId === sessionId ? s.artifact : null));
  const sideChats = useSideChats(sessionId);
  const sidePanel = useSideChatPanel(sessionId);
  const temporary = !!session?.temporary;
  const coop = useCoop(live);
  const guest = coop.shared && !coop.isHost;
  const guestModel = useGuestModel(coop);
  const answerModels = useAnswerModels(coop).flatMap((g) => g.models);
  // Chat and Cowork in one: a chat that works as a task shows its progress and its files, once there are some.
  const unified = useUnifiedChat() && !temporary;
  const qc = useQueryClient();
  const { data: workspaces } = useWorkspaces();
  const workspace = unified ? workspaces?.find((w) => w.id === session?.workspaceId) : undefined;
  const root = workspace?.root ?? null;
  const files = useMemo(() => {
    if (!root) return [];
    // Made by tools, or only by a command (a PDF a script wrote), handed over by a link in a reply.
    const made = outputFiles(live.messages, root);
    const known = new Set(made.map((f) => f.path));
    return [...made, ...linkedFiles(live.messages, root).filter((f) => !known.has(f.path))];
  }, [live.messages, root]);
  const [preview, setPreview] = useState<OutputFile | null>(null);
  const sidePane = !!artifact && !preview;
  // A finished list of steps is nothing to look at beside a conversation: the panel shows while steps or background
  // tasks run. Files show as cards under the reply that made them.
  const working = (streaming && live.todos.some((t) => t.status !== 'completed')) || live.tasks.some((t) => t.status === 'running');
  // Tools change files: previews and the folder's list follow each round of results.
  const toolRounds = live.messages.filter((m) => m.role === 'tool').length;
  useEffect(() => {
    if (workspace) void qc.invalidateQueries({ queryKey: keys.workspace(workspace.id) });
  }, [qc, workspace, toolRounds, streaming]);
  const openFile = (file: OutputFile) => {
    if (!workspace) return;
    if (openAction(file, workspace) === 'preview') {
      useUi.getState().closeArtifact();
      setPreview(file);
    } else void saveFile(workspace, file);
  };
  // A reply that hands over a file it made ("[Download the filled-in sheet](sheet.pdf)") opens it beside the chat when it
  // ends, as a finished artifact does; not on a narrow screen, and not over an artifact of this chat that is open.
  const wasStreaming = useRef(streaming);
  useEffect(() => {
    if (streaming) {
      wasStreaming.current = true;
      return;
    }
    if (!wasStreaming.current) return;
    wasStreaming.current = false;
    if (!workspace || !root || isNarrow() || useUi.getState().artifact?.sessionId === sessionId) return;
    const handed = linkedFiles(latestRun(live.messages), root).filter((f) => openAction(f, workspace) === 'preview');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the end of a run is an event, not something to derive
    if (handed.length) setPreview(handed.at(-1)!);
    // Only the end of a run decides; the messages are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming]);
  const opener = useRef(openFile);
  useLayoutEffect(() => {
    opener.current = openFile;
  });
  const replyFiles = useMemo(() => {
    if (!workspace || !root) return null;
    return (messages: readonly Message[]) => {
      const made = filesOfReply(messages, root);
      return made.length ? <OutputFiles files={made} workspace={workspace} onOpen={(file) => opener.current(file)} /> : null;
    };
  }, [workspace, root]);
  // A link in a reply to a file in the folder opens it like its card does.
  const fileLinks = useMemo(() => (workspace ? (file: OutputFile) => opener.current(file) : null), [workspace]);
  const panel = (className: string) =>
    unified && workspace && working && <TaskPanel className={className} sessionId={sessionId} messages={live.messages} todos={live.todos} tasks={live.tasks} running={streaming} files={files} workspace={workspace} onOpen={openFile} quietProgress />;

  const fail = (e: unknown) => toast.error(describeError(e).message);
  const update = (patch: { model?: string }) => void rpc().call('sessions.update', { id: sessionId, ...patch }).catch(fail);

  const composer = useRef<ComposerHandle>(null);
  const toMessage = useCallback((text: string) => composer.current?.append(text), []);
  const sending = useSessionSend({ sessionId, busy: streaming, outbox: live.outbox, attachments, composer, follow: followSent, coop });
  const imageReference = useImageReference(attachments, composer);

  if (live.status === 'error')
    return (
      <div className="flex flex-1 items-center justify-center text-body text-fg-muted" role="alert">
        {live.error}
      </div>
    );

  return (
    <CoopContext.Provider value={coop}>
    {/* Cards and steps name files by their path in the conversation's folder or sandbox, as Cowork did. */}
    <WorkspaceRoot.Provider value={root}>
    <div className="relative flex min-h-0 flex-1">
      {/* The chat column keeps the space left of the artifact panel, with 8px gaps around the panel. */}
      {/* Narrow screens: the panel covers the column instead. */}
      <div className={cn('flex min-w-0 flex-1 flex-col', sidePane && 'mr-[calc(62%+16px)] max-md:invisible max-md:mr-0', preview && 'mr-[calc(50%+16px)] max-md:invisible max-md:mr-0')}>
        <FileDropZone onFiles={(files) => void attachments.add(files)}>
          {/* Leaving is all it takes: the page's subscription ends with `sessions.leave`, which deletes it. */}
          {/* The browser's side panel has its own bar (src/panel): its group in the tab strip names the chat. */}
          {inExtension ? null : temporary ? (
            <TemporaryBar onLeave={() => void navigate({ to: '/' })} />
          ) : (
            // A folder the person gave it shows; its own sandbox doesn't (it isn't one of theirs).
            <SessionHeader session={session}>{workspace && !workspace.scratch && <FolderBadge workspace={workspace} {...(session ? { session } : {})} />}</SessionHeader>
          )}
          {/* The conversation and its composer, and beside them (wide windows) a task's progress and files. */}
          <div className="@container flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1">
            <div
              ref={scroller}
              // The chat content sits 8px right of the header (centers at +4px); the composer below matches.
              className="transcript-scroller h-full overflow-x-hidden overflow-y-auto pl-2 max-md:pl-0"
              onScroll={onScroll}
            >
              {reading.loading ? (
                <div className="flex h-full items-center justify-center text-fg-muted">
                  <Spinner label="Loading conversation" />
                </div>
              ) : (
                <ComposerImages.Provider value={imageReference}>
                  <FileLinks.Provider value={fileLinks}>
                  <ReplyFiles.Provider value={replyFiles}>
                    <MessageBox.Provider value={toMessage}>
<Transcript
                      sessionId={sessionId}
                      live={live}
                      status={<LiveStatus sessionId={sessionId} plain />}
                      oneLine
                      outbox={sending.actions}
                      newFrom={reading.newFrom}
                      footer={
                        unified
                          ? undefined
                          : temporary || guest
                            ? undefined
                            : <CoworkOffer sessionId={sessionId} messages={live.messages} running={streaming || live.outbox.length > 0} />
                      }
                    />
</MessageBox.Provider>
                  </ReplyFiles.Provider>
                  </FileLinks.Provider>
                </ComposerImages.Provider>
              )}
              {/* Narrow windows: the progress goes under the conversation instead of beside it. */}
              {!preview && panel('mx-auto max-w-[calc(var(--at-transcript-max)+48px)] px-6 pb-10 @4xl:hidden max-md:px-4')}
            </div>
            <FindBar container={scroller} onJump={follow.letGo} />
            {!atBottom && <ScrollToBottom onClick={followSmooth} working={live.session?.status === 'running'} />}
            <SelectionReply container={scroller} onReply={(text) => {
                attachments.addQuote(text);
                composer.current?.focus();
              }} />
          </div>
          <div className="composer-dock pb-2">
            <PlanLimitWarning provider={providerType} providerId={model?.providerId} busy={streaming} />
            <UsageLimitWarning warning={live.limitWarning} />
            <CoopBanner coop={coop} live={live} />
            <Composer
              ref={composer}
              variant="reply"
              suggestion={guest ? null : live.suggestion}
              draftKey={temporary ? undefined : draftKeys.session(sessionId)}
              temporary={temporary}
              connectors={guest ? undefined : connectors}
              research={guest ? undefined : research}
              imageModel={guest ? undefined : imageModel}
              autoFocus
              attachments={attachments}
              model={guest ? guestModel : model}
              anyModel={guest}
              readOnly={coopReadOnly(coop)}
              answerModels={answerModels}
              onTyping={coop.shared ? coop.typing : undefined}
              above={coop.shared ? <CoopTyping live={live} coop={coop} /> : unified && session?.goal ? <GoalBar sessionId={sessionId} goal={session.goal} /> : undefined}
              streaming={streaming}
              commands={coopCommands(coop, [
                clearCommand(() =>
                  void (temporary ? navigate({ to: '/', search: { temporary: true } }) : session?.projectId ? navigate({ to: '/projects/$projectId', params: { projectId: session.projectId } }) : navigate({ to: '/' })),
                ),
                modelCommand(() => setPickingModel(true)),
                // A chat that isn't temporary takes loops, and with a folder a goal, as a Code session does.
                ...(unified ? [loopCommand(sessionId, () => listLoops(live.tasks))] : []),
                ...(unified && workspace ? [goalCommand(sessionId, session?.goal, (text) => sending.send(text))] : []),
                btwCommand((question) => {
                  useUi.getState().closeArtifact();
                  sidePanel.setOpen(true);
                  sideChats.start(question);
                }),
              ])}
              dock={live.pending && <InteractionCard key={live.pending.id} sessionId={sessionId} pending={live.pending} docked />}
              onSubmit={sending.send}
              onStop={sending.stop}
              footerCenter={temporary ? 'Deleted when you leave · AI can make mistakes.' : 'AI can make mistakes.'}
              footerEnd={
                <>
                  <ContextButton sessionId={sessionId} busy={streaming} provider={providerType} providerId={model?.providerId} simple note={coopContextNote(coop, guestModel, live.context?.used)} />
                  {guest ? <CoopModelChip coop={coop} open={pickingModel} onOpenChange={setPickingModel} /> : <ModelPicker
                    open={pickingModel}
                    onOpenChange={setPickingModel}
                    model={model}
                    mode="chat"
                    effort={session?.effort ?? null}
                    onModelChange={(ref) => update({ model: ref })}
                    onEffortChange={(effort) => rpc().call('sessions.update', { id: sessionId, effort })}
                    inSession
                    sessionId={sessionId}
                    thinking={session?.thinking}
                  />}
                </>
              }
            />
          </div>
          </div>
          {!preview && live.status === 'ready' && panel('hidden w-[280px] shrink-0 overflow-y-auto border-l border-line-subtle px-4 pt-4 pb-6 @4xl:flex')}
          </div>
        </FileDropZone>
      </div>
      {artifact && !preview && <ArtifactPanel state={artifact} summary={live.artifacts[artifact.artifactId]} />}
      {preview && workspace && <FilePreview key={preview.path} workspace={workspace} file={preview} onClose={() => setPreview(null)} />}
      {sidePanel.open && !sidePane && !preview && <SideChatPanel chats={sideChats} panel={sidePanel} />}
    </div>
    </WorkspaceRoot.Provider>
    </CoopContext.Provider>
  );
}

/** `/loop` alone: the loops are listed under Background beside the task, so the toast only says how many run. */
function listLoops(tasks: readonly { kind: string; status: string }[]): void {
  const loops = tasks.filter((t) => t.kind === 'loop' && t.status === 'running').length;
  if (!loops) toast('No loops are running in this chat.', { description: 'Start one with /loop 5m and what to send.' });
  else toast(loops === 1 ? 'One loop is running.' : `${loops} loops are running.`, { description: 'They are listed under Background, with Stop.' });
}
