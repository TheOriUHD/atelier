/**
 * A Work task (design/components.md › WorkView): the transcript with each tool call on one line, the question the
 * run waits on at its end, and beside it (under it when the window is narrow) the task's progress, what runs in the
 * background (sub-agents, loops) and the files it produced. A finished task ends with its files as cards; a file opens
 * in a preview panel.
 */
import { FindBar } from '../chat/find-bar.tsx';
import { useReading } from '../chat/reading.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageBox } from '../chat/shown/message-box.ts';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { isCoopMirror, type BackgroundTask, type Message, type Todo, type WorkspaceSummary } from '@atelier/protocol';
import { Spinner, cn, toast } from '../../components/ui/index.ts';
import { draftKeys } from '../../lib/drafts.ts';
import { useLiveSession } from '../../lib/live-session.ts';
import { useMarkSeen } from '../../lib/mark-seen.ts';
import { sessionPageTitle, usePageTitle } from '../../lib/page-title.ts';
import { keys, useModels, useProviderType, useWorkspaces } from '../../lib/queries.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { Composer, FileDropZone, type ComposerHandle } from '../chat/composer.tsx';
import { ModelPicker } from '../chat/model-picker.tsx';
import { PlanLimitWarning } from '../chat/plan-usage.tsx';
import { UsageLimitWarning } from '../chat/usage-limit-warning.tsx';
import { ContextButton } from '../code/context-popover.tsx';
import { GoalBar, ScrollToBottom, SessionHeader, clearCommand, goalCommand, loopCommand, modelCommand, useFollowScroll } from '../chat/session-view.tsx';
import { Transcript } from '../chat/transcript.tsx';
import type { ActivityStepView } from '../chat/turns.ts';
import { useSessionConnectors } from '../chat/connector-switches.ts';
import { useSessionImageModel } from '../chat/image-model.ts';
import { useSessionSend } from '../chat/outbox.tsx';
import { ComposerImages, useImageReference } from '../chat/generated-images.tsx';
import { useAttachments } from '../chat/use-attachments.ts';
import { InteractionCard } from '../code/interaction-card.tsx';
import { SelectionReply } from '../chat/selection-reply.tsx';
import { LiveStatus } from '../code/live-status.tsx';
import { TaskCard } from '../code/tasks-pane.tsx';
import { AskingCall, askingCall, CodeActivity, SessionTasks, ToolCardsOpen, TranscriptSession, WorkspaceRoot } from '../code/tool-cards.tsx';
import { FolderBadge } from '../code/workspace-picker.tsx';
import { FileCard, OutputFiles } from './file-cards.tsx';
import { FilePreview } from './file-preview.tsx';
import { latestRun, openAction, outputFiles, saveFile, type OutputFile } from './output-files.ts';
import { TaskProgressList } from './task-progress.tsx';
import { LiveView } from './live-view.tsx';
import { SideChatPanel, btwCommand, useSideChatPanel, useSideChats } from '../chat/side-chat.tsx';
import { CoopContext, useCoop } from '../coop/coop.ts';
import { CoopBanner, CoopTyping, coopCommands, coopContextNote, coopReadOnly, useGuestModel } from '../coop/coop-notices.tsx';
import { CoopModelChip, useAnswerModels } from '../coop/coop-models.tsx';

/** Code's tool cards, every one closed to its summary line. */
function WorkActivity({ steps, live }: { steps: ActivityStepView[]; live?: boolean }) {
  return (
    <ToolCardsOpen.Provider value={false}>
      <CodeActivity steps={steps} live={live} />
    </ToolCardsOpen.Provider>
  );
}

export function WorkPage() {
  const { sessionId } = useParams({ from: '/work/$sessionId' });
  const live = useLiveSession(sessionId);
  useMarkSeen(sessionId, live.session?.status);
  usePageTitle(sessionPageTitle(live.session));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: models } = useModels();
  const { data: workspaces } = useWorkspaces();
  const attachments = useAttachments(draftKeys.session(sessionId), isCoopMirror(sessionId) ? sessionId : undefined);
  const follow = useFollowScroll(live, live.session?.status === 'running');
  const { ref: scroller, atBottom, followSmooth, followSent, onScroll } = follow;
  const reading = useReading(sessionId, live, follow);
  const [pickingModel, setPickingModel] = useState(false);
  const [preview, setPreview] = useState<OutputFile | null>(null);
  const session = live.session;
  const connectors = useSessionConnectors(session);
  const imageModel = useSessionImageModel(session);
  const workspace = workspaces?.find((w) => w.id === session?.workspaceId);
  const model = models?.find((m) => m.ref === session?.model);
  const providerType = useProviderType(model?.providerId);
  const busy = session?.status === 'running' || session?.status === 'waiting';
  const root = workspace?.root ?? null;
  const files = useMemo(() => (root ? outputFiles(live.messages, root) : []), [live.messages, root]);
  const latestFiles = useMemo(() => (root && !busy ? outputFiles(latestRun(live.messages), root) : []), [live.messages, root, busy]);
  // Cowork has no Background tasks pane: the cards in the transcript read the tasks, nothing opens them.
  const sessionTasks = useMemo(() => ({ tasks: live.tasks }), [live.tasks]);
  const sideChats = useSideChats(sessionId);
  const sidePanel = useSideChatPanel(sessionId);
  const coop = useCoop(live);
  const guest = coop.shared && !coop.isHost;
  const guestModel = useGuestModel(coop);
  const answerModels = useAnswerModels(coop).flatMap((g) => g.models);

  // Tools change files: after each round of results, when a background command or sub-agent ends and when a reply ends,
  // previews show the new contents.
  const toolRounds = live.messages.filter((m) => m.role === 'tool').length;
  const tasksEnded = live.tasks.filter((t) => t.endedAt !== null).length;
  const replying = live.session?.status === 'running';
  useEffect(() => {
    if (workspace) void qc.invalidateQueries({ queryKey: keys.workspace(workspace.id) });
  }, [qc, workspace, toolRounds, tasksEnded, replying]);

  const fail = (e: unknown) => toast.error(describeError(e).message);
  const update = (patch: { model?: string }) =>
    void rpc().call('sessions.update', { id: sessionId, ...patch }).catch(fail);
  const open = (file: OutputFile) => {
    if (!workspace) return;
    if (openAction(file, workspace) === 'preview') setPreview(file);
    else void saveFile(workspace, file);
  };

  const composer = useRef<ComposerHandle>(null);
  const toMessage = useCallback((text: string) => composer.current?.append(text), []);
  const sending = useSessionSend({ sessionId, outbox: live.outbox, attachments, composer, follow: followSent, coop });
  const imageReference = useImageReference(attachments, composer);

  if (live.status === 'error')
    return (
      <div className="flex flex-1 items-center justify-center text-body text-fg-muted" role="alert">
        {live.error}
      </div>
    );

  const panel = (className: string) =>
    workspace && (
      <TaskPanel
        className={className}
        sessionId={sessionId}
        messages={live.messages}
        todos={live.todos}
        tasks={live.tasks}
        running={busy}
        files={files}
        workspace={workspace}
        onOpen={open}
      />
    );

  return (
    <CoopContext.Provider value={coop}>
    <WorkspaceRoot.Provider value={root}>
      <TranscriptSession.Provider value={sessionId}>
      <AskingCall.Provider value={askingCall(live.pending)}>
      <SessionTasks.Provider value={sessionTasks}>
      <div className="@container relative flex min-h-0 flex-1">
        {/* Narrow screens: the preview covers the column instead. */}
        <div className={cn('flex min-w-0 flex-1 flex-col', preview && 'mr-[calc(50%+16px)] max-md:invisible max-md:mr-0')}>
          <FileDropZone onFiles={(files) => void attachments.add(files)}>
            <SessionHeader session={session}>{workspace && <FolderBadge workspace={workspace} {...(session ? { session } : {})} />}</SessionHeader>
            <div className="flex min-h-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="relative min-h-0 flex-1">
                  <div ref={scroller} className="transcript-scroller h-full overflow-x-hidden overflow-y-auto pl-2 max-md:pl-0" onScroll={onScroll}>
                    {reading.loading ? (
                      <div className="flex h-full items-center justify-center text-fg-muted">
                        <Spinner label="Loading task" />
                      </div>
                    ) : (
                      <>
                        <ComposerImages.Provider value={imageReference}>
                          <MessageBox.Provider value={toMessage}>
<Transcript
                            sessionId={sessionId}
                            live={live}
                            activity={WorkActivity}
                            status={<LiveStatus sessionId={sessionId} plain />}
                      oneLine
                            outbox={sending.actions}
                            newFrom={reading.newFrom}
                            footer={!live.pending && workspace && latestFiles.length > 0 && <OutputFiles files={latestFiles} workspace={workspace} onOpen={open} />}
                          />
</MessageBox.Provider>
                        </ComposerImages.Provider>
                        {/* Narrow windows: the progress goes under the transcript instead of beside it. */}
                        {!preview && panel('mx-auto max-w-[calc(var(--at-transcript-max)+48px)] px-6 pb-10 @4xl:hidden max-md:px-4')}
                      </>
                    )}
                  </div>
                  {coop.shared && <CoopTyping live={live} coop={coop} />}
                  {!coop.shared && session?.goal && (
                    <div className="mx-auto w-full max-w-[calc(var(--at-transcript-max)+48px)] px-6 max-md:px-4">
                      <GoalBar sessionId={sessionId} goal={session.goal} />
                    </div>
                  )}
                  <FindBar container={scroller} onJump={follow.letGo} />
                              {!atBottom && <ScrollToBottom onClick={followSmooth} working={live.session?.status === 'running'} />}
                  <SelectionReply container={scroller} onReply={(text) => {
                attachments.addQuote(text);
                composer.current?.focus();
              }} />
                </div>
                <div className="composer-dock pb-3">
                  <PlanLimitWarning provider={providerType} providerId={model?.providerId} busy={busy} />
                  <UsageLimitWarning warning={live.limitWarning} />
                  <CoopBanner coop={coop} live={live} />
                  <Composer
                    ref={composer}
                    variant="reply"
                    suggestion={live.suggestion}
                    draftKey={draftKeys.session(sessionId)}
                    connectors={guest ? undefined : connectors}
                    imageModel={guest ? undefined : imageModel}
                    autoFocus
                    attachments={attachments}
                    model={guest ? guestModel : model}
                    anyModel={guest}
                    readOnly={coopReadOnly(coop)}
                    answerModels={answerModels}
                    onTyping={coop.shared ? coop.typing : undefined}
                    streaming={busy}
                    workspaceId={workspace?.available ? workspace.id : null}
                    commands={coopCommands(coop, [
                      loopCommand(sessionId, () => listLoops(live.tasks)),
                      goalCommand(sessionId, session?.goal, (text) => sending.send(text)),
                      clearCommand(() => void navigate({ to: '/work', search: workspace ? { workspace: workspace.id } : {} })),
                      modelCommand(() => setPickingModel(true)),
                      btwCommand((question) => {
                        setPreview(null);
                        sidePanel.setOpen(true);
                        return sideChats.start(question);
                      }),
                    ])}
                    dock={live.pending && <InteractionCard key={live.pending.id} sessionId={sessionId} pending={live.pending} docked />}
                    onSubmit={sending.send}
                    onStop={sending.stop}
                    footerEnd={
                      <>
                        <ContextButton sessionId={sessionId} busy={busy} provider={providerType} providerId={model?.providerId} simple note={coopContextNote(coop, guestModel, live.context?.used)} />
                        {guest ? <CoopModelChip coop={coop} open={pickingModel} onOpenChange={setPickingModel} /> : <ModelPicker
                          open={pickingModel}
                          onOpenChange={setPickingModel}
                          model={model}
                          mode="work"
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
        {preview && workspace && <FilePreview key={preview.path} workspace={workspace} file={preview} onClose={() => setPreview(null)} />}
        {sidePanel.open && !preview && <SideChatPanel chats={sideChats} panel={sidePanel} />}
      </div>
      </SessionTasks.Provider>
      </AskingCall.Provider>
      </TranscriptSession.Provider>
    </WorkspaceRoot.Provider>
    </CoopContext.Provider>
  );
}

/** `/loop` alone: the loops are listed under Background beside the task, so the toast only says how many run. */
function listLoops(tasks: BackgroundTask[]) {
  const loops = tasks.filter((t) => t.kind === 'loop' && t.status === 'running').length;
  if (!loops) toast('No loops are running in this task.', { description: 'Start one with /loop 5m and what to send.' });
  else toast(loops === 1 ? 'One loop is running.' : `${loops} loops are running.`, { description: 'They are listed under Background, with Stop.' });
}

/**
 * Beside the transcript: what computer use sees while it works in an app or a page, the steps, what runs in the
 * background, then every file the task created or changed.
 */
export function TaskPanel({
  className,
  sessionId,
  messages,
  todos,
  tasks,
  running,
  files,
  workspace,
  onOpen,
  quietProgress = false,
}: {
  className: string;
  sessionId: string;
  messages: readonly Message[];
  todos: Todo[];
  tasks: BackgroundTask[];
  running: boolean;
  files: OutputFile[];
  workspace: WorkspaceSummary;
  onOpen(file: OutputFile): void;
  /** A chat that works as a task (Chat and Cowork in one) shows its progress only once it has a list. */
  quietProgress?: boolean;
}) {
  const background = tasks.filter((t) => t.status === 'running');
  return (
    <aside aria-label="Task progress" className={cn('flex flex-col gap-6', className)}>
      <LiveView sessionId={sessionId} messages={messages} running={running} />
      {!(quietProgress && todos.length === 0) && <TaskProgressList todos={todos} running={running} />}
      {background.length > 0 && (
        <section aria-label="Background" className="flex flex-col gap-1.5">
          <h2 className="flex h-5 items-center text-footnote text-fg-muted">Background</h2>
          <ul className="flex flex-col gap-2">
            {background.map((task) => (
              <TaskCard key={task.id} sessionId={sessionId} task={task} />
            ))}
          </ul>
        </section>
      )}
      {/* A chat shows its files only once there are some: an empty box is clutter beside a conversation. */}
      {(files.length > 0 || !quietProgress) && (
      <section aria-label="Output files" className="flex flex-col gap-1.5">
        <h2 className="flex h-5 items-center text-footnote text-fg-muted">Output files</h2>
        {files.length > 0 ? (
          <div className="-mx-1.5 flex flex-col">
            {files.map((file) => (
              <FileCard key={file.path} file={file} workspace={workspace} compact onOpen={onOpen} />
            ))}
          </div>
        ) : (
          <p className="text-body text-fg-muted">Files the task creates or changes show here.</p>
        )}
      </section>
      )}
    </aside>
  );
}
