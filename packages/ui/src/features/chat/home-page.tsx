import { useUnifiedChat } from '../../lib/unified-chat.ts';
import { useRef, useState } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { BriefcaseBusiness, ChevronDown, FolderClosed, Plus, X } from 'lucide-react';
import type { Effort, WorkspaceSummary } from '@atelier/protocol';
import {
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '../../components/ui/index.ts';
import { BrandMark } from '../../components/brand-mark.tsx';
import { greeting, relativeTime } from '../../lib/dates.ts';
import { rpc } from '../../lib/rpc.ts';
import { useUi } from '../../lib/ui-store.ts';
import { ArtifactThumbnail, artifactRoute } from '../artifacts/artifacts-page.tsx';
import { draftKeys } from '../../lib/drafts.ts';
import {
  useAccount,
  useModels,
  usePrefs,
  useProjects,
  useProviderType,
  useSessions,
  useWorkspaces,
} from '../../lib/queries.ts';
import { workspaceLabel } from '../code/workspaces.ts';
import { ProjectDetailsDialog } from '../projects/project-dialogs.tsx';
import { askToNotify } from '../work/notifications.ts';
import { Composer, FileDropZone, type ComposerHandle } from './composer.tsx';
import { useSlashList } from './composer-menu.tsx';
import { ModelPicker } from './model-picker.tsx';
import { NewSessionContextButton } from '../code/context-popover.tsx';
import { useDefaultModel } from './models.ts';
import { modelCommand } from './session-view.tsx';
import { useNewConnectors } from './connector-switches.ts';
import { useNewImageModel } from './image-model.ts';
import { useNewResearch } from './research.ts';
import { useStartSession } from './start-session.ts';
import { Starters } from './starters.tsx';
import { TemporaryBar, TemporaryHeading, TemporaryNote, TemporaryToggle } from './temporary.tsx';
import { useAttachments } from './use-attachments.ts';

/** People with fewer chats than this see the starter ideas under the composer. */
const STARTER_CHATS = 5;

/**
 * New chat: greeting and the large composer, with starter ideas for people new to it. The session is created on
 * first send; a folder added from + makes it a Cowork task instead. `?temporary=true` (the ghost toggle) starts a
 * temporary chat: Chat only, never in history.
 */
export function HomePage() {
  const navigate = useNavigate();
  const temporary = useSearch({ strict: false, select: (s: { temporary?: boolean }) => s.temporary === true });
  const setTemporary = (on: boolean) => void navigate({ to: '/', search: (prev) => ({ ...prev, temporary: on || undefined }) });
  const { account } = useAccount();
  const { prefs } = usePrefs();
  const { data: models } = useModels();
  const { data: chats } = useSessions({ mode: 'chat' });
  const { data: workspaces } = useWorkspaces();
  const hasSkills = useSlashList(undefined).data?.some((e) => e.kind === 'skill');
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  // A temporary chat is Chat only: a folder picked before switching waits until it is off again.
  const folder = temporary ? undefined : workspaces?.find((w) => w.id === workspaceId);
  // Chat and Cowork in one: a conversation given a folder is still a chat, with Chat's model.
  const unified = useUnifiedChat();
  const kind = folder && !unified ? 'work' : 'chat';
  const defaultModel = useDefaultModel(kind);
  const [modelRef, setModelRef] = useState<string | null>(null);
  const [effort, setEffort] = useState<Effort | null>(null);
  const [pickingModel, setPickingModel] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const attachments = useAttachments(temporary ? undefined : draftKeys.newChat);
  const { sending, start } = useStartSession(attachments);
  const connectors = useNewConnectors();
  const research = useNewResearch();
  const imageModel = useNewImageModel();
  const composer = useRef<ComposerHandle>(null);
  const model = models?.find((m) => m.ref === modelRef) ?? defaultModel;
  const providerType = useProviderType(model?.providerId);
  const name = prefs?.callMe.trim() || account?.name.trim();
  const temporaryMode = prefs?.privacy.temporaryChats ?? 'private';
  // A fresh temporary chat gets no project context, so it offers none.
  const offersProject = !temporary || temporaryMode === 'private';

  const send = (text: string) => {
    if (!model) return;
    const choices = {
      model: model.ref,
      effort,
      ...(connectors.off.length ? { connectorsOff: [...connectors.off] } : {}),
      ...(research?.on ? { research: true } : {}),
      ...(imageModel?.ref ? { imageModel: imageModel.ref } : {}),
    };
    // While the server installs an update nothing was sent: what was typed goes back into the box.
    const keep = (result: 'updating' | undefined) => {
      if (result === 'updating') composer.current?.append(text);
    };
    if (!folder) return start({ mode: 'chat', ...choices, ...(projectId && offersProject ? { projectId } : {}), ...(temporary ? { temporary: true } : {}) }, text).then(keep);
    // Sending is the gesture browsers want before they ask; Cowork tells the person when a task is done.
    if (prefs) askToNotify(prefs);
    return start({ mode: kind, workspaceId: folder.id, ...(projectId && offersProject && unified ? { projectId } : {}), ...choices }, text).then(keep);
  };

  return (
    <FileDropZone onFiles={(files) => void attachments.add(files)}>
      {temporary ? (
        <TemporaryBar onLeave={() => setTemporary(false)} />
      ) : (
        <div className="app-drag flex h-(--at-layout-header-height) shrink-0 items-start justify-end pr-[calc(var(--at-window-controls)+1rem)]">
          <TemporaryToggle on={false} onChange={setTemporary} />
        </div>
      )}
      {/* Narrow screens: the composer sits at the bottom, the greeting centered above it. */}
      <div className="flex flex-1 flex-col items-center justify-center px-6 pb-[105px] max-md:justify-end max-md:px-4 max-md:pb-2">
        {temporary ? (
          <TemporaryHeading />
        ) : (
          <h1 className="mb-[30px] flex items-center gap-3 font-serif text-greeting leading-10 text-fg max-md:my-auto">
            <BrandMark className="size-8" />
            {greeting(name)}
          </h1>
        )}
        {/* The starters hang below the composer so they don't move it. */}
        <div className="relative w-full max-w-(--at-layout-composer-width-new-chat)">
          <Composer
            ref={composer}
            variant="new"
            // Nothing of a temporary chat is kept, not even an unsent draft.
            draftKey={temporary ? undefined : draftKeys.newChat}
            temporary={temporary}
            connectors={connectors}
            research={research}
            imageModel={imageModel}
            onAddFolder={temporary ? undefined : setWorkspaceId}
            autoFocus
            attachments={attachments}
            model={model}
            streaming={sending}
            placeholder={temporary ? undefined : folder ? 'Describe a task for this folder' : hasSkills ? 'Type / for skills' : undefined}
            commands={[modelCommand(() => setPickingModel(true))]}
            onSubmit={(text) => void send(text)}
            footerStart={
              folder ? (
                <FolderChip folder={folder} unified={unified} onRemove={() => setWorkspaceId(null)} />
              ) : offersProject ? (
                <ProjectSelect value={projectId} onChange={setProjectId} />
              ) : undefined
            }
            footerEnd={
              <>
                {model && <NewSessionContextButton limit={model.contextLength} provider={providerType} providerId={model.providerId} />}
                <ModelPicker
                  open={pickingModel}
                  onOpenChange={setPickingModel}
                  model={model}
                  mode={kind}
                  effort={effort}
                  onModelChange={setModelRef}
                  onEffortChange={setEffort}
                />
              </>
            }
          />
          {temporary && <TemporaryNote mode={temporaryMode} className="absolute inset-x-0 top-full mt-4 max-md:static max-md:mt-3" />}
          {!temporary && !folder && chats && chats.length < STARTER_CHATS && (
            <Starters
              className="absolute inset-x-0 top-full mt-4 max-md:hidden"
              onPick={(prompt) => composer.current?.setText(prompt)}
            />
          )}
          {!temporary && !folder && chats && chats.length >= STARTER_CHATS && (
            <RecentArtifacts className="absolute inset-x-0 top-full mt-10 max-md:hidden" />
          )}
        </div>
      </div>
    </FileDropZone>
  );
}

/** The folder the new conversation will work in (a Cowork task on a server from before Chat and Cowork were one). */
function FolderChip({ folder, unified, onRemove }: { folder: WorkspaceSummary; unified: boolean; onRemove(): void }) {
  return (
    <span className="flex h-6 min-w-0 items-center gap-1.5 rounded-sm pl-2 text-control-sm text-fg-secondary">
      <Icon icon={unified ? FolderClosed : BriefcaseBusiness} className="size-3.5 shrink-0" />
      <span className="truncate">{unified ? `In ${workspaceLabel(folder)}` : `Cowork in ${workspaceLabel(folder)}`}</span>
      <IconButton icon={X} label="Remove folder" size="xs" className="text-fg-muted" onClick={onRemove} />
    </span>
  );
}

/** Project ⌄: start the chat in a project, or create one (which opens it, with its own composer). */
function ProjectSelect({ value, onChange }: { value: string | null; onChange(id: string | null): void }) {
  const { data: projects } = useProjects();
  const [creating, setCreating] = useState(false);
  const current = projects?.find((p) => p.id === value);
  return (
    <>
      <Menu>
        <MenuTrigger className="flex h-6 items-center gap-1.5 rounded-sm px-2 text-control-sm text-fg-secondary outline-none focus-ring hover:bg-fill-ghost-hover data-popup-open:bg-fill-ghost-hover">
          {current && <Icon icon={FolderClosed} size="sm" className="size-3.5" />}
          <span className="max-w-48 truncate">{current?.name ?? 'Project'}</span>
          <Icon icon={ChevronDown} size="sm" className="size-3 text-fg-muted" />
        </MenuTrigger>
        <MenuContent className="w-60">
          <MenuRadioGroup value={value ?? 'none'} onValueChange={(v: string) => onChange(v === 'none' ? null : v)}>
            <MenuRadioItem value="none">No project</MenuRadioItem>
            {!!projects?.length && <MenuSeparator />}
            {projects?.map((p) => (
              <MenuRadioItem key={p.id} value={p.id} icon={FolderClosed}>
                {p.name}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuItem icon={Plus} onClick={() => setCreating(true)}>
            New project…
          </MenuItem>
        </MenuContent>
      </Menu>
      <ProjectDetailsDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

/** Under the composer, as in Claude: the last three artifacts, drawn small, and a link to all of them. Nothing until there is one. */
function RecentArtifacts({ className }: { className?: string }) {
  const openArtifact = useUi((s) => s.openArtifact);
  const { data } = useQuery({
    queryKey: ['artifacts', 'recent'],
    queryFn: () => rpc().call('artifacts.listAll', { limit: 3 }),
    staleTime: 30_000,
  });
  const items = data?.items ?? [];
  if (!items.length) return null;
  return (
    <section aria-label="Recent artifacts" className={className}>
      <div className="mb-2 flex items-center justify-between px-1 text-caption text-fg-muted">
        <span>Recent artifacts</span>
        <Link to="/artifacts" className="rounded-sm outline-none focus-ring hover:text-fg">
          View all
        </Link>
      </div>
      <ul className="grid grid-cols-3 gap-3">
        {items.map((a) => (
          <li key={a.id}>
            <Link
              to={artifactRoute(a)}
              params={{ sessionId: a.sessionId }}
              onClick={() => openArtifact(a.sessionId, a.id)}
              className="block rounded-xl outline-none focus-ring"
            >
              <ArtifactThumbnail artifact={a} className="h-[84px] transition-opacity duration-(--at-duration-fast) hover:opacity-80" />
              <span className="mt-1.5 flex items-baseline gap-2 px-1 text-caption">
                <span className="min-w-0 flex-1 truncate text-fg-secondary">{a.title}</span>
                <span className="shrink-0 text-fg-muted">{relativeTime(a.updatedAt, Date.now(), { narrow: true })}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
