/**
 * Orchestrates runs per session: sending, editing, retrying, stopping, compaction and titles, and the
 * reconnect contract (snapshot + monotonic per-session seq). Runs live here, independent of any UI
 * connection, so closing a window or tab never interrupts them.
 */
import { pathOps } from '../paths.ts';
import {
  defaultModelFor,
  effectiveEffort,
  effortGuidance,
  formatInterval,
  nativeEfforts,
  defaultUserPrefs,
  messageText,
  projectFilesInPrompt,
  QUOTE_MAX_CHARS,
  QUOTE_MAX_COUNT,
  shownEffort,
  ULTRACODE_LEVEL,
  ULTRACODE_MAX_SUBAGENTS,
  accountParticipant,
  participantUserId,
  type ContextPart,
  type ContextUsage,
  parsePeerModelRef,
  type Participant,
  type ControllerMethods,
  type Effort,
  type EffortOptions,
  type ElicitationAnswer,
  type ElicitationRequest,
  type HookEvent,
  type HooksConfig,
  type LimitWarning,
  type Message,
  type MessageError,
  type ModelInfo,
  type Part,
  type PromptTier,
  type RunEvent,
  type RunPhase,
  type OutboxMessage,
  type SessionSnapshot,
  type PaneAnswer,
  type PaneAsk,
  type SessionSummary,
  type Settings,
  type PendingInteraction,
  type ChangePreview,
  type PermissionAnswer,
  type PermissionMode,
  type PermissionRequest,
  type QuestionAnswer,
  type DecideResult,
  type DecisionQuestion,
  type SafeguardsOverride,
  type Todo,
  type ToolCallPart,
  type ToolResultPart,
  type Usage,
  type UserPrefs,
} from '@atelier/protocol';
import { appError, audioId, imageId, LIMIT_REACHED, lentToolOf, parseAnswerWith, parseLentToolName, REACTIONS, UPDATING_ERROR_CODE, withoutStepField, type ClientKind, type CoopSettings, type ImageProgress, type ScheduledDraft, type ScheduledItem, type ShowKind } from '@atelier/protocol';
import type { Admission } from '../usage/limits.ts';
import { createHash } from 'node:crypto';
import type { ArtifactRepo } from '../artifacts/artifact-repo.ts';
import { allowedAction, BLOCKS_IN_A_ROW, BLOCKS_TOTAL, parseVerdict, redirectKey, reviewInput, reviewLeniency, type GuestReview } from '../permissions/auto-mode.ts';
import { decide, outsideRoots, SANDBOX_CODE_TOOLS, SANDBOX_TOOLS, sandboxDecide, suggestRule, takesScreen, type Decision, type PermissionContext } from '../permissions/engine.ts';
import { InteractionBroker } from './interactions.ts';
import type { FileRepo } from '../files/file-repo.ts';
import { canExtractText, extractText } from '../files/text-extract.ts';
import { renderPdfPages } from '../files/pdf-pages.ts';
import { instructionNames, readAncestors } from '../instructions/instructions.ts';
import { fitCompactBudget, type Trim } from '../prompts/budget.ts';
import { buildSystemPrompt, type ProjectContext, type PromptContext } from '../prompts/builder.ts';
import { localDate, modelFacts } from '../prompts/env.ts';
import { escapeAttr, escapeTags, unescapeAttr } from '../prompts/escape.ts';
import { asksBack } from './asks-back.ts';
import { placeAttachments } from './attachments.ts';
import { safeguardsBlock } from '../prompts/safeguards.ts';
import { render, renderNote, template } from '../prompts/templates.ts';
import type { ProjectRepo } from '../projects/project-repo.ts';
import { firstUsableModel } from '../providers/model-choice.ts';
import type { JsonSchema, ProviderAdapter, QueueOptions, SystemBlock, ToolDef } from '../providers/types.ts';
import { toSummary, type SessionRepo, type SessionRow } from '../sessions/session-repo.ts';
import { usesPersonalContext } from '../sessions/temporary.ts';
import { createGenerateImageTool, type GenerateImageDeps } from '../tools/generate-image.ts';
import { createGenerateVideoTool, type GenerateVideoDeps } from '../tools/generate-video.ts';
import { createGenerateAudioTool, type GenerateAudioDeps } from '../tools/generate-audio.ts';
import { createSaveImageTool } from '../tools/save-image.ts';
import { createSaveVideoTool } from '../tools/save-video.ts';
import { createSaveAudioTool } from '../tools/save-audio.ts';
import type { BlobStore } from '../store/blobs.ts';
import { createArtifactStateTool, createArtifactTool, renderArtifactState, type TryWidget } from '../tools/artifact.ts';
import { createPreviewTool } from '../tools/preview.ts';
import { createPanesTool, TERMINAL_STATES, terminalLink, withTerminal, type TerminalOutcome } from '../tools/panes.ts';
import { createInlineVisualTool } from '../tools/inline-visual.ts';
import { createShowTool } from '../tools/show.ts';
import { MapService } from '../shown/places.ts';
import { folderFile, Misuse, pictureOf, type PictureDeps } from '../shown/picture-ref.ts';
import { fileMime } from '../workspaces/file-bytes.ts';
import { findVideo } from '../shown/video.ts';
import { forecast } from '../shown/weather.ts';
import { createAgentTool, type Delegation } from '../tools/agent.ts';
import { createAskUserTool } from '../tools/ask-user.ts';
import { createDecideTool } from '../tools/decide.ts';
import { createWidgetTool } from '../tools/widget.ts';
import type { WidgetService } from '../widgets/service.ts';
import { actionSummary, AUTO_CHECK_QUESTIONS, quickAllows } from '../decisions/auto-check.ts';
import type { DecisionService } from '../decisions/service.ts';
import { createSkillTool } from '../tools/skill.ts';
import { renderSkill, renderSkillList, type Skill } from '../extensions/skills.ts';
import { renderCommand, type Command } from '../extensions/commands.ts';
import { agentModel, agentPrompt, GENERAL_PURPOSE, type AgentDef } from '../extensions/agents.ts';
import { CHANGE_TOOLS, changePreview, editPosition, editedPreview } from '../tools/code/change-preview.ts';
import { withChangeReason } from '../tools/code/files.ts';
import { createCodeTools } from '../tools/code/index.ts';
import type { BackgroundCommands } from '../tools/code/bash.ts';
import { BackgroundTasks } from './background-tasks.ts';
import { Loops, type LoopTick } from './loops.ts';
import { approvedMode, createExitPlanModeTool } from '../tools/exit-plan-mode.ts';
import { createAddConnectorTool, type AddedConnector, type NewConnector } from '../tools/add-connector.ts';
import { createComputerTools, type ComputerCall } from '../tools/computer.ts';
import { BROWSER_LOOKS, browserConnected, createBrowserTool, type BrowserChoices, type BrowserSessionCall, type BrowserTool } from '../tools/browser.ts';
import { keepRecentGenerated, keepRecentScreenshots } from './screenshots.ts';
import { credentialPath } from '../permissions/sensitive.ts';
import { flavorOfSep } from '../paths.ts';
import { createChangeDirectoryTool } from '../tools/change-directory.ts';
import { createTaskStopTool } from '../tools/task-stop.ts';
import { createScheduleTool } from '../tools/schedule.ts';
import { createTimeTool } from '../tools/time.ts';
import { createUsageTool, type UsageReport } from '../tools/usage.ts';
import { createListSessionsTool, createSendMessageTool, LIST_SESSIONS_MAX, type SessionListing } from '../tools/send-message.ts';
import { createTodoWriteTool } from '../tools/todo-write.ts';
import type { Lookup } from '../tools/address-guard.ts';
import { NO_MEMORY, type MemoryAccess } from '../memory/access.ts';
import type { MemoryHooks } from '../memory/memory-service.ts';
import type { Checkpoints } from '../checkpoints/checkpoints.ts';
import { hooksFor, runHooks, type HookInput, type HookOutcome } from '../hooks/hooks.ts';
import { deferConnectors, shouldDeferConnectors } from '../tools/deferred-connectors.ts';
import { createWebFetchTool, fetchPicture } from '../tools/web-fetch.ts';
import { createWebSearchTool } from '../tools/web-search.ts';
import { resolveSearchConfig, SearchService } from '../search/service.ts';
import { withStepField } from '../tools/step-purpose.ts';
import { describeTool, orderTools, textOutput, type DescribedTool, type Tool, type ToolContext, type ToolOutput } from '../tools/types.ts';
import { newId } from '../util/ids.ts';
import type { CodeContext } from '../workspaces/code-context.ts';
import { isTrusted, type Workspace } from '../workspaces/workspace.ts';
import { WorkspaceError } from '../workspaces/workspace-manager.ts';
import { runTurn, type PreparedRequest } from './loop.ts';
import { actorFor, answerWithProblem, COOP_QUESTION_TIMEOUT_MS, guestMode, guestParts, keptOnStop, mayHandle, nextTurn, senderTag, soloActor, takenByTurn, type TurnActor, type TurnParticipant } from './coop-turns.ts';
import { handoffForSummarizer, handoffOf, renderForSummary, renderHandoff, renderState, splitHandoff, summarize, type CarriedState } from './compaction.ts';
import { afterCompaction, announcedState, todoNudge, todosOpen, turnNote, type GitSnapshot, type NoteState } from './context-notes.ts';
import { isSideChat, mainTranscript, SIDE_CHAT_EFFORT, SIDE_CHAT_KEY, sideChatNote, sideChatTitle, sideChatTools, withSideChatNote } from './side-chat.ts';
import {
  Calibration,
  DEFAULT_CHARS_PER_TOKEN,
  capToolResults,
  compactThreshold,
  contextUsage,
  outputReserve,
  requestChars,
  requestSize,
  roomBudgets,
  stubOldResults,
  tailStart,
  type RequestSize,
} from './context.ts';

export interface ResolvedModel {
  adapter: ProviderAdapter;
  info: ModelInfo;
}

/**
 * The models a session can run on. `userId` is the session's owner: a person's own models (personal providers) serve
 * only them.
 */
export interface ModelResolver {
  /** Throws a ModelUnavailableError when the ref cannot be served. */
  resolve(ref: string, userId?: string | null): Promise<ResolvedModel>;
  /** Throws a ModelHiddenError when `ref` is hidden and `userId` is no admin (lists leave hidden models out, a ref sent by name must be refused too). */
  assertVisible?(ref: string, userId: string | null | undefined): Promise<void>;
  /** First visible model, used when nothing is configured for a mode. */
  firstAvailable(): Promise<string | undefined>;
  /** Every model of the enabled providers and the person's own, hidden ones included (providers/model-choice.ts skips those not listed). */
  listModels?(userId?: string | null): Promise<ModelInfo[]>;
  /** `ref`, or `current` when running `ref` would make their shared server swap models (providers/scheduler.ts). */
  avoidSwap?(ref: string, current: string): string;
  /** Waits for a sub-agent's turn on the server of `ref`, telling `onWait` how many are ahead; returns the release. */
  agentTurn?(ref: string, signal: AbortSignal, onWait?: (ahead: number | null) => void, userId?: string | null): Promise<() => void>;
}

/** Co-op: how many of a guest's messages may wait at once. */
const MAX_WAITING_PER_GUEST = 20;

/** Co-op: the edits a navigator looks over. */
const NAVIGATED_TOOLS = new Set(['Edit', 'Write']);

/** Every step filled the window again right after a summary: the turn stops instead of going around again. */
export class ContextLoopError extends Error {
  constructor(readonly compactions: number) {
    super(
      `This step doesn't fit the model's context window: the conversation was summarized ${compactions} times in a row and the very next step filled the window each time. It stopped so it doesn't go around again. Raise the model's context length (Settings › Admin › Models), or send a smaller step.`,
    );
  }
}

/**
 * Summaries in a row that each left the window nearly full (above FUTILE_FILL of the threshold) that end a turn as a
 * loop. A long task is summarized as often as it needs: only summaries that buy no room to work count.
 */
export const MAX_FUTILE_COMPACTIONS = 8;
const FUTILE_FILL = 0.8;

/** Summaries in one session after which the model is told once to keep notes in a file, and how often again. */
const NOTES_HINT_AFTER = 3;
const NOTES_HINT_EVERY = 5;

export class ModelUnavailableError extends Error {
  constructor(
    message: string,
    readonly fix = 'settings/providers',
  ) {
    super(message);
  }
}

/**
 * `ref` is a model an admin hid and the person is no admin. Worded like a model that doesn't exist, so a person can't
 * probe for hidden ones. A session that already holds one moves to another model instead of failing (`resolveSessionModel`).
 */
export class ModelHiddenError extends ModelUnavailableError {
  constructor(readonly ref: string) {
    super(`There's no model "${ref}".`, 'settings/models');
  }
}

/** What the chat service asks co-op (coop/service.ts): who is in a shared session, and what they chose. */
export interface CoopPort {
  isShared(sessionId: string): Promise<boolean>;
  /** The main session a sub-agent or side chat belongs to. */
  rootOf(sessionId: string): Promise<string>;
  participant(sessionId: string, participantId: string): Promise<TurnParticipant | null>;
  /** Why a guest can't use the host's shared models for another request now, or null. */
  sharedCapReached(sessionId: string, participantId: string): Promise<string | null>;
  list(sessionId: string): Promise<Participant[]>;
  /** The connectors a guest from another computer lends to their own turns (coop/lent-tools.ts); each call asks them. */
  lentTools?(sessionId: string, participant: TurnParticipant): Promise<Tool[]>;
  settings(sessionId: string): Promise<CoopSettings>;
}

export interface ChatServiceDeps {
  repo: SessionRepo;
  artifacts: ArtifactRepo;
  /** The widgets the assistant writes for the person's devices. */
  widgets?: WidgetService;
  files: FileRepo;
  projects: ProjectRepo;
  blobs: BlobStore;
  settings: () => Settings;
  models: ModelResolver;
  promptOverrides: () => Partial<Record<string, string>>;
  /**
   * A turn that worked with tools is checked when it ends, and sent back to work if it stopped short of what the
   * person asked (the `finish-check` prompt). The backend turns it on; `ATELIER_FINISH_CHECK=off` turns it off.
   */
  finishCheck?: boolean;
  sessionEvent(sessionId: string, seq: number, event: RunEvent): void;
  sessionChanged(summary: SessionSummary): void;
  recordUsage(entry: { model: ModelInfo; sessionId: string; userId: string | null; mode: string; usage: Usage; participant?: string | null }): void;
  /** Co-op (ARCHITECTURE §24): who takes part in a shared session, for whom each turn is, and what they chose. */
  coop?: CoopPort;
  /** The session owner's preferences, how the assistant should address them and the admin's safeguards override (ARCHITECTURE §21). */
  person(userId: string | null): Promise<{ prefs: UserPrefs; name: string; safeguards: SafeguardsOverride }>;
  /**
   * Rules, mode and workspace roots for gating a session's tool calls; null runs every call unprompted
   * (chat sessions: their tools only touch the app's own data or read the web).
   */
  permissionContext?(session: SessionRow): Promise<PermissionContext | null>;
  /** The hooks that apply to a session and the workspace they run in (ARCHITECTURE §8); null when none do. */
  hooks?(session: SessionRow): Promise<{ workspace: Workspace; configs: HooksConfig[] } | null>;
  /** Hooks that failed without blocking anything. */
  hookError?(sessionId: string, message: string): void;
  /** Something for the server's log: a stopped turn that had to be let go. */
  logError?(message: string): void;
  /** How long Stop waits for a turn to end by itself (STOP_GRACE_MS; tests shorten it). */
  stopGraceMs?: number;
  /** The skills and commands a session can use (ARCHITECTURE §10). */
  extensions?(session: SessionRow): Promise<ExtensionCatalog>;
  /**
   * Tools of the enabled MCP connectors, offered in every mode (ARCHITECTURE §9-B). `connectorUser`: whose own connectors
   * join the shared ones (co-op: the turn's person when they bring theirs; null for none); the session's person otherwise.
   * `peer`: the turn is a co-op guest's from another computer, who is no member of this backend (a server keeps its
   * shared connectors to its own accounts).
   */
  mcpTools?(session: SessionRow, connectorUser?: string | null, opts?: { peer?: boolean }): Promise<Tool[]>;
  /** Adds an MCP server the person agreed to (AddConnector) to their connectors and connects to it; without it the tool isn't offered. */
  addConnector?(session: SessionRow, connector: NewConnector): Promise<AddedConnector>;
  /** Computer use on the person's computer (ARCHITECTURE §22): whether a session can have it, and its controller. */
  computer?: {
    available(session: SessionRow): Promise<boolean>;
    call<M extends keyof ControllerMethods>(session: SessionRow, method: M, params: ControllerMethods[M]['params']): Promise<ControllerMethods[M]['result']>;
    /** On a server: which of the person's computers it is, for the cards (only that computer's desktop app can allow them). */
    where?(session: SessionRow): Promise<{ deviceId: string; name: string } | null>;
  };
  /** Atelier for Chrome on the person's computer (ARCHITECTURE §22): web pages in tabs of its own; offered while connected. */
  browser?: { call: BrowserSessionCall; browsers?: BrowserChoices };
  /** The panes beside a session, asked of the window that shows it (tools/panes.ts); offered once one that can has shown it. */
  panes?: {
    offered(sessionId: string): boolean;
    ask(sessionId: string, ask: PaneAsk): Promise<PaneAnswer>;
    /** Runs a command in a terminal there: a new one by title, or the one named `terminal/<key>`. */
    run(sessionId: string, command: string, terminal: string): Promise<TerminalOutcome>;
  };
  /** Image generation (ARCHITECTURE §23): the tools a session gets when it has an image model, and what it's told about them. */
  images?: {
    generate: GenerateImageDeps['generate'];
    available(session: SessionRow): Promise<boolean>;
    /** The models, one per line with what the text model needs to choose. */
    modelList(session: SessionRow): Promise<string>;
    /** What the model is told about an area the person brushed; throws what the person should read when it can't work. */
    areaNote(sessionId: string, area: { image: { blob: string; mime: string }; mask: { blob: string; mime: string } }): Promise<string>;
  };
  /**
   * Per-person usage limits (ARCHITECTURE §8): `admit` is asked before every model request (a refusal ends the turn),
   * `warnings` after each recorded one. Without it nothing is limited.
   */
  limits?: {
    admit(userId: string | null): Promise<Admission>;
    /** For requests nobody asked for: the error when the person is over a limit, without holding a place. */
    check(userId: string | null): Promise<MessageError | null>;
    warnings(userId: string): Promise<LimitWarning[]>;
  };
  /** Video generation (ARCHITECTURE §23): the same, for GenerateVideo. */
  videos?: {
    generate: GenerateVideoDeps['generate'];
    available(session: SessionRow): Promise<boolean>;
    modelList(session: SessionRow): Promise<string>;
  };
  /**
   * Decision models (ARCHITECTURE §28): Auto mode's quick check, the Decide tool and small choices (does the reply ask
   * something). `uses` is what the admin turned on; without this, none of them.
   */
  decisions?: { service: DecisionService; uses(): { autoMode: 'off' | 'compare' | 'approve'; tool: boolean; helpers: boolean } };
  /** Sound generation (ARCHITECTURE §23): speech, music and sound effects, for GenerateAudio. */
  audio?: {
    generate: GenerateAudioDeps['generate'];
    available(session: SessionRow): Promise<boolean>;
    modelList(session: SessionRow): Promise<string>;
  };
  /** File pre-images for Rewind; without it Write and Edit keep none. */
  checkpoints?: Checkpoints;
  /** Code and Work sessions: the session's running workspace, for the code tools; null without one. */
  workspace?(session: SessionRow): Promise<Workspace | null>;
  /**
   * Code and Work sessions: the folder attached files go into (attachments.ts) and whether it is a scratch folder (they
   * go in its root) or a project (`.atelier/attachments/`); null without one.
   */
  attachmentFolder?(session: SessionRow): Promise<{ workspace: Workspace; scratch: boolean } | null>;
  /** Something that went wrong without stopping anything, for the log. */
  warn?(message: string, error?: unknown): void;
  /** Whether this chat can have a sandbox here (a sandbox container or this machine), offered as Bash and Read. */
  chatSandboxAvailable?(session: SessionRow): boolean;
  /** The chat's sandbox, made on first use and kept on the session; throws with a message when it can't be reached. */
  chatSandbox?(session: SessionRow): Promise<Workspace>;
  /** Code and Work sessions: the folder's facts for `<env>` and the instruction files for the frozen system prompt. */
  codeContext?(session: SessionRow): Promise<CodeContext | null>;
  /** Code sessions: the repository's branch, changes and recent commits, for the first turn's note; null when it isn't one. */
  gitSnapshot?(session: SessionRow): Promise<GitSnapshot | null>;
  /** The workspace for a folder on the session's own computer or SSH host (trusting it); throws with a message for the person. */
  moveWorkspace?(session: SessionRow, path: string): Promise<{ id: string; root: string }>;
  /** The folder the person moves a session to, and the one it leaves, checked (`WorkspaceManager.moveTarget`); throws with a message for the person. */
  moveTarget?(session: SessionRow, workspaceId: string): Promise<{ from: { id: string; root: string; scratch?: boolean }; to: { id: string; root: string } }>;
  /** Moves what is in the session's folder into `workspaceId`'s, or only the names in `only` (`WorkspaceManager.moveFiles`); the names moved. */
  moveFiles?(session: SessionRow, workspaceId: string, only?: readonly string[]): Promise<string[]>;
  /**
   * Lets the workspace's runner reach a path outside its folder, after the person (or Auto mode, or a rule) allowed the
   * call that works on it. The runner refuses every path outside its roots, whatever was approved.
   */
  reach?(session: SessionRow, path: string): Promise<void>;
  /** Stores an "Always allow" rule for the person. */
  rememberRule?(userId: string, rule: string): Promise<void>;
  /** Stores an "Always allow in this project" rule in the session's workspace. Never throws. */
  rememberProjectRule?(session: SessionRow, rule: string): Promise<void>;
  /** Network access for WebFetch/WebSearch (the inspector-wrapped fetch). */
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** Web search (the backend shares one, with its rate limits and cache, with Settings); built from `fetch` when absent. */
  search?: SearchService;
  /** Where places are, for `Show`; its own when absent. */
  maps?: MapService;
  /** DNS for WebFetch's address check (tests inject one; the system resolver otherwise). */
  lookup?: Lookup;
  /** Resolves `${secret:…}` / `${ENV}` references in settings values. */
  resolveRefs(value: string): Promise<string>;
  /** The clock and time zone dates are told in (tests pin them). */
  now?: () => Date;
  timeZone?: string;
  /** Where a person is, as their device said last: a server's own zone isn't theirs. */
  timeZoneOf?(userId: string | null): string | null;
  /** Reminders, scheduled tasks and watches; without it sessions can't schedule anything. */
  scheduled?: {
    list(userId: string): Promise<ScheduledItem[]>;
    create(userId: string, draft: ScheduledDraft, timeZone: string, sessionId: string): Promise<ScheduledItem>;
    update(userId: string, id: string, patch: Partial<ScheduledDraft> & { paused?: boolean }, timeZone: string): Promise<ScheduledItem>;
    remove(userId: string, id: string): Promise<void>;
    runsIn(sessionId: string): boolean;
    report(sessionId: string, seen: { value: string; note?: string; finished?: boolean }): Promise<void>;
  };
  /** Loops' shortest interval, when not the minute everyone gets (ATELIER_LOOP_MIN_INTERVAL_MS, for tests only). */
  loopMinIntervalMs?: number;
  /** The person's folders by id and name, for ListSessions. */
  folders?(userId: string): Promise<{ id: string; name: string }[]>;
  /** Plan limits or API cost for the Usage tool: offered where the model's provider has something to report. */
  usage?: {
    offered(modelRef: string): boolean;
    report(sessionId: string, modelRef: string): Promise<UsageReport | null>;
  };
  /** Memory and past-chat search (ARCHITECTURE › Memory); without it sessions have neither. */
  memory?: MemoryHooks;
}

/** Bumped whenever the shipped prompt files change; recorded in snapshots for debugging and eval reports. */
const PROMPT_VERSION = 5;

/**
 * A session's frozen system prompt and the facts it was built from (docs/PROMPTS.md §1.6). It is rebuilt when the
 * tier, the model, the person's safeguards or the tool set change; anything else reaches the model as a context note.
 */
interface SystemSnapshot {
  version: number;
  tier: string;
  /** `max` when the long playbooks are in the blocks; absent otherwise (and in snapshots from before sizes). */
  size?: 'max';
  modelRef: string;
  safeguardsHash: string;
  toolsetHash: string;
  /** ISO date the prompt states. */
  date: string;
  blocks: SystemBlock[];
  /** Skills the prompt lists. */
  skills: string[];
  /** Connector tools as first seen: requests send these, not the servers' live definitions, until the tool set changes. */
  mcpTools: ToolDef[];
  /** What the compact tier's budget cut, in order (prompts/budget.ts). */
  trimmed?: Trim[];
  /** sha256 of the memory digest the prompt carries; empty without one. */
  memoryHash?: string;
  /** sha256 of the model's own system prompt (its settings); empty without one. */
  modelPromptHash?: string;
}

interface ActiveRun {
  controller: AbortController;
  done: Promise<void>;
  /** When it began: the running line counts from it (a retry's message was sent long before). */
  startedAt: number;
}

/** What a run's requests are built from, and what its context accounting learned on the way (ARCHITECTURE §8). */
interface RequestContext {
  sessionId: string;
  model: ResolvedModel;
  system: SystemBlock[];
  /** The snapshot the system prompt comes from. */
  snapshot: SystemSnapshot;
  tools: DescribedTool[];
  availableTools?(): DescribedTool[];
  toolDefs: ToolDef[];
  /** The level the requests use (`resolveEffort`). */
  effort: Effort | null;
  /** The run works as Ultracode, whatever level its model's own setting sends for it. */
  ultracode: boolean;
  maxOutputTokens: number;
  /** The snapshot as it was before this run, for comparing what changed; null on a session's first run. */
  previous: SystemSnapshot | null;
  /** Tokens the system prompt and tool schemas take (at 4 characters a token). */
  fixedTokens: number;
  /** Compaction starts above this; lowered when a provider rejects a request the estimate let through. */
  threshold: number;
  signal: AbortSignal;
  /** Summarizing failed in this run: older tool results are left out instead of trying again. */
  compactionFailed?: boolean;
  /** Requests prepared in this run so far: after the first, the person is waiting on a reply in progress. */
  requests?: number;
  /** Automatic summaries made in this run so far. */
  compactions?: number;
  /** Summaries in a row that left the window nearly full (MAX_FUTILE_COMPACTIONS ends the run). */
  futileCompactions?: number;
  /** The request last prepared, for the context event once its usage arrives. */
  last?: { size: RequestSize; messages: Message[]; used: number };
  /** A side chat's main session, whose conversation each request carries as a note. */
  mainSessionId?: string;
}

/** How far under the threshold a reply in progress clears old tool output before it would summarize. */
const MID_REPLY_TARGET = 0.7;

const SUBAGENT_BUDGET_SPENT = `This request has used its sub-agent budget: it has started ${ULTRACODE_MAX_SUBAGENTS} sub-agents, the most one request may start, so no more will start. Finish the work with what you have.`;

/** A sub-agent's result when it reached its step cap before it wrote a report. */
const STEP_LIMIT_REACHED = 'The sub-agent stopped at its step limit before it wrote a report, so its work may be unfinished.';
/** What the Agent tool returns for a sub-agent that was stopped (or never started). */
const SUBAGENT_STOPPED: ToolOutput = { content: [{ type: 'text', text: 'The sub-agent was stopped.' }], isError: true };

/** A sub-agent's report, with the messages it ended without reading, so their senders' parent learns they weren't read. */
function withUnread(output: ToolOutput, unread: string[]): ToolOutput {
  if (!unread.length) return output;
  const list = unread.map((m) => `- ${m}`).join('\n');
  return { ...output, content: [...output.content, { type: 'text', text: `\n\nThe sub-agent ended before reading ${unread.length === 1 ? 'this message' : 'these messages'} sent to it:\n${list}` }] };
}

/** What the Agent tool returns at once for a sub-agent it started with `run_in_background`. */
function startedInBackground(description: string, taskId: string): string {
  return `The sub-agent "${description}" is now working in the background (task ${taskId}). Go on with other work: its result arrives in this conversation as a note when it ends. Until then you know nothing of what it finds: don't guess at it, and don't wait for it with sleep or repeated checks.`;
}

/** How a background sub-agent's end reads in the note that tells its parent (`notes/background-agent`). */
const AGENT_OUTCOMES: Record<'done' | 'failed' | 'stopped', string> = { done: 'has finished', failed: 'ended without finishing', stopped: 'was stopped' };
/** …and of one the backend stopped as it shut down, which the parent reads after the restart. */
const STOPPED_BY_RESTART = 'was stopped because Atelier restarted';

/** Background sub-agents one session may have working at once outside Ultracode (whose budget bounds its own). */
export const MAX_BACKGROUND_AGENTS = 8;
/** What the Agent tool returns for one more background sub-agent past MAX_BACKGROUND_AGENTS. */
const BACKGROUND_AGENTS_BUSY = `This conversation already has ${MAX_BACKGROUND_AGENTS} sub-agents working in the background, the most it may have at once, so this one didn't start. Wait for the running ones: each one's result arrives as a note when it ends. Then start it again, or do the work yourself.`;
/** Turns in a row a session starts by itself for background sub-agents' ends; past them the ends wait for the person's next message. */
export const MAX_WAKES = 5;
/** Turns in a row that messages between sessions may start without the person; later messages wait for the person. */
export const MAX_MESSAGE_CHAIN = 3;

/** How a sub-agent's result ends its task in Background tasks. */
const agentStatus = (output: ToolOutput): 'done' | 'failed' | 'stopped' => (output === SUBAGENT_STOPPED ? 'stopped' : output.isError ? 'failed' : 'done');

/**
 * A background sub-agent's end, waiting to reach its parent: as a hidden note at the parent's next model request, or on
 * a turn of its own when the parent is idle (`wake`: the person didn't stop it, and no turn has picked it up yet).
 */
interface PendingNotice {
  part: ContextPart;
  wake: boolean;
  /** A message from another session: how many message-started turns led to it (`MAX_MESSAGE_CHAIN`). */
  depth?: number;
}

/** What Ultracode's notes tell the model one request may spend: the harness enforces the sub-agents, not the review rounds. */
const ULTRACODE_LIMITS = { maxSubagents: ULTRACODE_MAX_SUBAGENTS, maxReviewRounds: 3 };

/**
 * The most model calls a sub-agent's run makes. The person's own turns have no cap: a model that takes a hundred steps
 * to build something good should be left to, and what guards a turn is the loop check (`REPEAT_STOP`, agent/loop.ts),
 * the Stop button and context compaction. A sub-agent runs where nobody watches and its parent waits on it, so it gets a
 * generous ceiling (a defined agent's own `maxTurns` wins). The model isn't told it.
 */
const SUBAGENT_STEPS = { full: 200, compact: 150 };

/** A turn's step cap: none for the person's own turns (Infinity), a ceiling for a sub-agent's. */
export function stepCap(subagent: boolean, tier: PromptTier): number {
  return subagent ? SUBAGENT_STEPS[tier === 'compact' ? 'compact' : 'full'] : Infinity;
}

/** How many messages `queue` remembers by their own id: far more than a lost connection can leave unanswered. */
const QUEUED_ONCE_KEPT = 500;

/** The message id a send with an id of its own gets: the same each time it is sent, and nobody else's. */
const sentId = (sessionId: string, by: TurnParticipant | null | undefined, clientMutationId: string) =>
  `send_${createHash('sha256').update(JSON.stringify([sessionId, by?.id ?? null, clientMutationId])).digest('hex')}`;

/** A turn refused because the session has one running. */
class StillRunning extends Error {
  constructor() {
    super('A response is still being generated');
  }
}

/** A reply's output cap: more room at High, the model's own maximum at Extra and above (Anthropic's thinking budget comes out of it). */
function outputCap(effort: Effort | null): number {
  if (effort === 'high') return 64_000;
  return effort === 'xhigh' || effort === 'max' || effort === 'ultracode' ? Infinity : 32_000;
}

export class ChatService {
  private runs = new Map<string, ActiveRun>();
  private pendingSends = new Map<string, Promise<string>>();
  /** What `queue` made of the messages that came with an id of their own, the latest ones: one sent again gets the same answer, also after it was taken back. */
  private queuedOnce = new Map<string, Promise<{ id: string; queued: boolean }>>();
  /** Co-op: for whom each running turn is (coop-turns.ts), and the turn a Retry or Continue asked to run as someone. */
  private actors = new Map<string, TurnActor>();
  /** The app each session's person last wrote from (`heardFrom`): the panes and visuals its tools may count on. */
  private apps = new Map<string, ClientKind>();
  private forcedActors = new Map<string, TurnParticipant>();
  /** Co-op: sessions whose running turn took in a guest's message from someone else's turn (its permissions are a guest's). */
  private guestJoined = new Set<string>();
  /** Co-op: sub-agents started in such a turn, which keep a guest's permissions for as long as they work. */
  private guestAgents = new Set<string>();
  private seqs = new Map<string, number>();
  /** Parts of the message each session is streaming right now; ahead of the store between batched writes. */
  private live = new Map<string, { messageId: string; parts: readonly Part[] }>();
  private contexts = new Map<string, ContextUsage>();
  /** Sessions being summarized right now. */
  private compacting = new Set<string>();
  /** Sessions waiting for a turn on their model's server: how many are ahead. */
  private queued = new Map<string, number>();
  /** Sessions whose model server is loading the model or reading the prompt, before the reply's first output. */
  private phases = new Map<string, RunPhase>();
  private retryAttempts = new Map<string, number>();
  private readonly calibration = new Calibration();
  /** The tail of each running tool call's live output, by session and call id, for snapshots. */
  private toolOutputs = new Map<string, Map<string, string>>();
  private toolProgress = new Map<string, Map<string, ImageProgress>>();
  /** Child-session links being written, by message (`linkChild`). */
  private linking = new Map<string, Promise<void>>();
  /** Running Ultracode turns, by the session and each of its sub-agents: how many sub-agents the turn has started. */
  private budgets = new Map<string, { subagents: number }>();
  /** Sessions whose title is being written: a second turn before it lands doesn't ask again. */
  private titling = new Set<string>();
  /** The guess at each session's next message while it stands, and the requests still working one out. */
  private suggestions = new Map<string, string>();
  private suggesting = new Map<string, AbortController>();
  /** The usage-limit warning each session shows while it stands (cleared by the person's next turn). */
  private limitWarnings = new Map<string, LimitWarning>();
  /** Running sub-agents' own stop (the Background tasks pane's), which also reaches one still waiting for its turn. */
  private agentStops = new Map<string, AbortController>();
  /** Counts events that reflect stored changes (everything but streaming output), so snapshots can detect races. */
  private versions = new Map<string, number>();
  private extracted = new Map<string, string>();
  /** A PDF's pages drawn as pictures, by the PDF's blob (pdfPagesOf). */
  /** Chats whose earlier attachments went into their new sandbox (sandboxWithFiles), by session and folder. */
  private filesPlaced = new Set<string>();
  private drawnPages = new Map<string, Promise<{ total: number; blobs: string[] } | null>>();
  /** Background commands, sub-agents and loops, per top-level session. */
  readonly tasks: BackgroundTasks;
  /** `/loop`: prompts sent again every interval while their session is idle. */
  readonly loops: Loops;
  /** Sub-agents running in the background, by parent session: each settles once its end has been noted for the parent. */
  private backgroundAgents = new Map<string, Map<string, Promise<void>>>();
  /** Background sub-agents' ends their parent hasn't been told yet, oldest first. */
  private notices = new Map<string, PendingNotice[]>();
  /** Background sub-agents working for each session, counted from their Agent call until their end is noted. */
  private backgroundPlaces = new Map<string, number>();
  /** Turns each session started by itself for background sub-agents' ends since the person's last message. */
  private wakes = new Map<string, number>();
  /** The sub-agent budget of each session's latest Ultracode request, which turns started by its background sub-agents go on spending. */
  private lastBudgets = new Map<string, { subagents: number }>();
  /** How many message-started turns in a row led to each session's current turn, without the person in between. */
  private chains = new Map<string, number>();
  /** Sessions whose current turn started by itself (`wake`). */
  private wakeTurns = new Set<string>();
  /** Sessions being deleted: nothing new starts in them. */
  private discarding = new Set<string>();
  /** The backend is shutting down: no turn starts on its own any more. */
  private closing = false;
  private updating = false;

  private readonly webFetch: Tool;
  private readonly widget: Tool;
  private readonly webSearch: Tool;
  /** `Show`, with the web and (where the administrator turned web search off) without. */
  private readonly show: Record<'all' | 'code', { online: Tool; offline: Tool }>;
  private readonly todoWrite: Tool;
  private readonly taskStop: Tool;
  private readonly time: Tool;
  private readonly schedule: Tool;
  private readonly usage: Tool;
  private readonly sendMessage: Tool;
  private readonly sendToParent: Tool;
  private readonly listSessions: Tool;
  private readonly changeDirectory: Tool;
  private readonly addConnector: Tool;
  private readonly computerTools: Tool[];
  private readonly browserTool: BrowserTool | null;
  private readonly askUser: Tool;
  private readonly decideTool: Tool;
  private readonly exitPlanMode: Tool;
  private readonly skill: Tool;
  /** One tool set per running workspace: BashOutput keeps read offsets per instance. */
  private codeTools = new WeakMap<Workspace, Tool[]>();
  private readonly interactions: InteractionBroker;
  /** "Allow for this session" approvals, kept while the backend runs. */
  private sessionRules = new Map<string, string[]>();
  /** Folders elsewhere the person allowed looking at, as `Read(//folder/**)` rules: kept apart so credential files never ride along. */
  private folderRules = new Map<string, string[]>();
  /** Messages sent while a run was going, by session: delivered at its next step or when it ends (`outbox`). */
  private outboxes = new Map<string, OutboxMessage[]>();
  /** A waiting message sent "now": the run it interrupted hands it the next turn when it has ended. */
  private interrupting = new Map<string, OutboxMessage>();
  /** A folder the person moved a session to while a reply ran, by session: it moves when the run ends. */
  private pendingMoves = new Map<string, { workspaceId: string; files: boolean }>();
  /** What the last move with files brought where, per session: moving back with files takes back only those. */
  private movedFiles = new Map<string, { from: string; to: string; names: string[] }>();
  /** What the person allowed on a permission card, per top-level session, newest last: Auto mode's reviewer goes by it. */
  private allowedByPerson = new Map<string, string[]>();
  /** Auto mode's blocks per top-level session: in a row and in all (permissions/auto-mode.ts). */
  private autoBlocks = new Map<string, { row: number; total: number; last?: string }>();
  /**
   * Auto mode's redirects in the acting session's current turn, by `redirectKey`: the less intrusive way it named and the
   * reply that made the call. The same call in a later reply of the turn goes to the person, who decides.
   */
  private redirects = new Map<string, Map<string, { way: string; messageId: string }>>();
  /** Sessions whose current turn the review or the person let take the screen: its later looks aren't reviewed again. */
  private screenTaken = new Set<string>();
  /** Tool calls since each session's last TodoWrite (or nudge about it). */
  private sinceTodo = new Map<string, number>();
  /** Instruction files below the root, by session and folder, as the file tools found them. */
  private nested = new Map<string, Map<string, { path: string; content: string }[]>>();

  constructor(private readonly deps: ChatServiceDeps) {
    this.tasks = new BackgroundTasks({
      changed: (sessionId, tasks) => this.emit(sessionId, { type: 'tasks', tasks }),
      stopAgent: (childId) => {
        this.agentStops.get(childId)?.abort();
        return this.stop(childId);
      },
    });
    this.loops = new Loops({
      tasks: this.tasks,
      // A question waiting for the person holds loops back, also one a background sub-agent asks while its parent is idle.
      busy: (sessionId) => this.runs.has(sessionId) || this.interactions.asking(sessionId),
      send: (sessionId, tick) => this.sendFromLoop(sessionId, tick),
      ...(deps.loopMinIntervalMs ? { minIntervalMs: deps.loopMinIntervalMs } : {}),
    });
    this.interactions = new InteractionBroker(async (sessionId, pending) => {
      // The person must be able to answer: a session with the mouse and keyboard gives them back first (Full control
      // keeps them through a permission card, which it waits on).
      if (pending) await this.releaseComputer(sessionId, pending.kind);
      await this.deps.repo.patchQuietly(sessionId, { pending });
      this.emit(sessionId, { type: 'pending', pending });
      // A background sub-agent may ask while its parent is idle: answered, the parent is idle again, and a loop that
      // waited for the answer goes on.
      const running = this.runs.has(sessionId);
      await this.setStatus(sessionId, pending ? 'waiting' : running ? 'running' : 'idle');
      if (!pending && !running) this.afterRun(sessionId, false);
    });
    this.webFetch = createWebFetchTool({
      fetch: deps.fetch,
      allowPrivateNetworks: () => this.deps.settings().capabilities.webFetchPrivateNetworks,
      ...(deps.lookup ? { lookup: deps.lookup } : {}),
      summarize: (content, prompt, ctx) => this.answerFromPage(content, prompt, ctx.sessionId, ctx.signal),
      keepPicture: async (bytes, mime) => (await this.deps.blobs.put(bytes, mime)).sha256,
    });
    this.todoWrite = createTodoWriteTool(async (sessionId, todos) => void (await this.deps.repo.update(sessionId, { todos })));
    this.taskStop = createTaskStopTool({
      stop: async (sessionId, taskId) => {
        const top = await this.topLevel(sessionId);
        const task = this.tasks.list(top).find((t) => t.id === taskId);
        if (!task) return null;
        const wasRunning = task.status === 'running';
        if (wasRunning) await this.tasks.stop(top, taskId);
        return { title: task.title, wasRunning };
      },
      running: async (sessionId) => this.tasks.list(await this.topLevel(sessionId)).filter((t) => t.status === 'running').map((t) => t.id),
    });
    this.sendMessage = createSendMessageTool((sessionId, to, message) => this.sendSessionMessage(sessionId, to, message));
    this.sendToParent = createSendMessageTool((sessionId, to, message) => this.sendSessionMessage(sessionId, to, message), true);
    this.listSessions = createListSessionsTool((sessionId, query) => this.sessionsFor(sessionId, query));
    this.time = createTimeTool({ now: () => this.deps.now?.() ?? new Date(), timeZone: async (sessionId) => this.timeZone((await this.deps.repo.getRow(sessionId))?.userId ?? null) });
    this.schedule = createScheduleTool({
      now: () => this.deps.now?.() ?? new Date(),
      timeZone: async (sessionId) => this.timeZone((await this.requireSession(sessionId)).userId),
      list: async (sessionId) => this.deps.scheduled!.list(await this.scheduler(sessionId)),
      create: async (sessionId, draft) => {
        const userId = await this.scheduler(sessionId);
        // It goes on with the model it was asked for with, whatever the default is by then.
        const model = draft.kind === 'reminder' ? null : ((await this.modelRef(await this.requireSession(sessionId))) ?? null);
        return this.deps.scheduled!.create(userId, { ...draft, model }, this.timeZone(userId), sessionId);
      },
      update: async (sessionId, id, patch) => {
        const userId = await this.scheduler(sessionId);
        return this.deps.scheduled!.update(userId, id, patch, this.timeZone(userId));
      },
      remove: async (sessionId, id) => this.deps.scheduled!.remove(await this.scheduler(sessionId), id),
      report: (sessionId, seen) => this.deps.scheduled!.report(sessionId, seen),
      scheduledTurn: (sessionId) => this.deps.scheduled!.runsIn(sessionId),
    });
    this.widget = createWidgetTool({
      guide: () => template('strings/widget-guide', this.deps.promptOverrides()),
      list: async (sessionId) => this.deps.widgets!.list((await this.requireSession(sessionId)).userId!),
      offer: async (sessionId) => {
        const { userId, mode } = await this.requireSession(sessionId);
        // Nobody asked anything in a scheduled run, and Code is about the project.
        return mode === 'chat' && !this.deps.scheduled?.runsIn(sessionId) && this.deps.widgets!.mayOffer(userId!, sessionId);
      },
      data: async (sessionId, id, json) => {
        const { userId } = await this.requireSession(sessionId);
        return this.deps.widgets!.setFeed(userId!, id, json, { locale: 'en', timeZone: this.timeZone(userId) });
      },
    });
    this.usage = createUsageTool({
      now: () => (this.deps.now?.() ?? new Date()).getTime(),
      report: async (sessionId) => {
        const ref = await this.modelRef(await this.requireSession(sessionId));
        return ref ? ((await this.deps.usage?.report(sessionId, ref)) ?? null) : null;
      },
    });
    const pictures: PictureDeps = {
      known: async (sessionId, id) => mediaById(await this.deps.repo.history(sessionId), id),
      keep: async (bytes, mime) => (await this.deps.blobs.put(bytes, mime)).sha256,
      workspace: async (sessionId) => (await this.deps.workspace?.(await this.requireSession(sessionId))) ?? null,
    };
    this.askUser = createAskUserTool((sessionId, request, signal) => this.interactions.ask<QuestionAnswer>(sessionId, 'question', request, signal, { answers: {} }), (ref, ctx) => pictureOf(pictures, ref, ctx));
    this.decideTool = createDecideTool({ decide: (input, signal) => this.deps.decisions!.service.decide(input, { admin: false, priority: 'foreground', signal }) });
    this.exitPlanMode = createExitPlanModeTool({
      mode: async (sessionId) => (await this.deps.permissionContext?.(await this.requireSession(sessionId)))?.mode ?? null,
      approve: (sessionId, request, signal) => this.interactions.ask<PermissionAnswer>(sessionId, 'permission', request, signal, { behavior: 'deny', message: 'The response was stopped.' }),
      setMode: async (sessionId, permissionMode) => this.deps.sessionChanged(await this.deps.repo.update(sessionId, { permissionMode })),
    });
    this.changeDirectory = createChangeDirectoryTool({
      approve: (sessionId, request, signal) => this.interactions.ask<PermissionAnswer>(sessionId, 'permission', request, signal, { behavior: 'deny', message: 'The response was stopped.' }),
      current: async (sessionId) => {
        const session = await this.requireSession(sessionId);
        const ws = await this.deps.workspace?.(session);
        const folder = await this.deps.attachmentFolder?.(session).catch(() => null);
        return { root: ws?.root ?? '', host: ws?.host ?? null, scratch: folder?.scratch ?? false };
      },
      move: (sessionId, path) => this.moveSession(sessionId, path),
    });
    const computerCall: ComputerCall = async (sessionId, method, params) => this.deps.computer!.call(await this.requireSession(sessionId), method, params);
    this.computerTools = createComputerTools({
      approve: (sessionId, request, signal) => this.interactions.ask<PermissionAnswer>(sessionId, 'permission', request, signal, { behavior: 'deny', message: 'The response was stopped.' }),
      call: computerCall,
      blobs: this.deps.blobs,
      // Hosted models take screenshots up to 1280 pixels; small local ones see better at 1024 (and pay less for it).
      size: async (sessionId) => {
        const session = await this.requireSession(sessionId);
        const ref = await this.modelRef(session);
        const tier = ref ? (await this.deps.models.resolve(ref, session.userId).catch(() => null))?.info.tier : undefined;
        return tier === 'compact' ? { maxWidth: 1024, maxHeight: 1024 } : { maxWidth: 1280, maxHeight: 1280 };
      },
      wanted: (sessionId) => this.computerWanted(sessionId),
      where: async (sessionId) => (this.deps.computer?.where ? this.deps.computer.where(await this.requireSession(sessionId)) : null),
    });
    this.browserTool = this.deps.browser
      ? createBrowserTool({ call: this.deps.browser.call, ...(this.deps.browser.browsers ? { browsers: this.deps.browser.browsers } : {}), blobs: this.deps.blobs, title: async (id) => (await this.deps.repo.getRow(id))?.title ?? '', file: (name, ctx) => this.uploadFile(name, pictures, ctx), save: (file, ctx) => this.keepDownload(file, ctx.sessionId) })
      : null;
    this.addConnector = createAddConnectorTool({
      approve: (sessionId, request, signal) => this.interactions.ask<PermissionAnswer>(sessionId, 'permission', request, signal, { behavior: 'deny', message: 'The response was stopped.' }),
      add: async (sessionId, connector) => this.deps.addConnector!(await this.requireSession(sessionId), connector),
    });
    this.skill = createSkillTool(async (sessionId, name, args) => {
      const session = await this.requireSession(sessionId);
      const catalog = await this.deps.extensions?.(session);
      const skill = catalog?.skills.find((s) => s.name === name);
      if (!catalog || !skill) {
        const known = catalog?.skills.map((s) => s.name).slice(0, 40).join(', ');
        throw new Error(`There is no skill named "${name}".${known ? ` Available: ${known}.` : ''}`);
      }
      return this.loadSkill(session, catalog, skill, args);
    });
    const search = deps.search ?? new SearchService({ fetch: deps.fetch, config: () => resolveSearchConfig(this.deps.settings().capabilities.webSearch, this.deps.resolveRefs) });
    this.webSearch = createWebSearchTool({ service: search });
    const map = deps.maps ?? new MapService(deps.fetch);
    const show = (online: boolean, kinds?: readonly ShowKind[]) =>
      createShowTool({
        online,
        photos: (query, signal) => search.photos(query, signal),
        pages: async (query, signal) => (await search.search({ query }, signal)).results,
        vetted: (text) => search.vetted(text),
        keepPhoto: (url, signal) =>
          fetchPicture(url, { fetch: deps.fetch, allowPrivateNetworks: () => this.deps.settings().capabilities.webFetchPrivateNetworks, ...(deps.lookup ? { lookup: deps.lookup } : {}), keepPicture: async (bytes, mime) => (await this.deps.blobs.put(bytes, mime)).sha256 }, signal),
        ...pictures,
        pagePicture: (url, ctx) => this.pagePicture(url, ctx),
        read: (blob) => this.deps.blobs.read(blob),
        map,
        weather: (at, signal) => forecast(deps.fetch, at, signal),
        video: (url, signal) => findVideo(deps.fetch, url, signal),
      }, kinds);
    this.show = { all: { online: show(true), offline: show(false) }, code: { online: show(true, CODE_SHOWS), offline: show(false, CODE_SHOWS) } };
  }

  /** The top-level session a session belongs to (a sub-agent's parent, or itself). */
  private async topLevel(sessionId: string): Promise<string> {
    return (await this.deps.repo.getRow(sessionId))?.parentSessionId ?? sessionId;
  }

  isRunning(sessionId: string): boolean {
    return this.runs.has(sessionId);
  }

  /**
   * What a restart of the server would cut off right now: turns being written (a sub-agent's among them), summaries
   * being made, and commands and sub-agents running in the background. The automatic update waits until it is nothing.
   */
  activity(): { turns: number; background: number } {
    return { turns: this.runs.size + this.compacting.size, background: this.tasks.runningWork() };
  }

  /**
   * While the server installs an update no turn starts: the person gets the `updating` error, which the apps show as a
   * note and not as a failure, and nothing they typed is stored. The server restarts a few seconds later.
   */
  setUpdating(on: boolean): void {
    this.updating = on;
  }

  /** Waits for a session's current run (sub-agents, tests and shutdown). */
  async settle(sessionId: string): Promise<void> {
    await this.runs.get(sessionId)?.done;
  }

  /** A run event from outside the run (co-op presence and typing), numbered with the session's own. */
  notify(sessionId: string, event: RunEvent): void {
    this.emit(sessionId, event);
  }

  private emit(sessionId: string, event: RunEvent): void {
    const seq = (this.seqs.get(sessionId) ?? 0) + 1;
    this.seqs.set(sessionId, seq);
    if (event.type !== 'delta' && event.type !== 'tool_output' && event.type !== 'tool_progress' && event.type !== 'context' && event.type !== 'compacting' && event.type !== 'queued' && event.type !== 'phase' && event.type !== 'outbox') this.versions.set(sessionId, (this.versions.get(sessionId) ?? 0) + 1);
    if (event.type === 'context') this.contexts.set(sessionId, event.context);
    if (event.type === 'compacting') {
      if (event.active) this.compacting.add(sessionId);
      else this.compacting.delete(sessionId);
    }
    if (event.type === 'queued') {
      if (event.ahead === null) this.queued.delete(sessionId);
      else this.queued.set(sessionId, event.ahead);
    }
    if (event.type === 'phase') {
      if (event.phase === null) this.phases.delete(sessionId);
      else this.phases.set(sessionId, event.phase);
      if (event.phase === 'retrying' && event.retryAttempt !== undefined) this.retryAttempts.set(sessionId, event.retryAttempt);
      else this.retryAttempts.delete(sessionId);
    }
    if (event.type === 'tool_output') {
      const outputs = this.toolOutputs.get(sessionId) ?? new Map<string, string>();
      outputs.set(event.callId, ((outputs.get(event.callId) ?? '') + event.text).slice(-OUTPUT_TAIL_CHARS));
      this.toolOutputs.set(sessionId, outputs);
    }
    if (event.type === 'tool_progress') {
      const progress = this.toolProgress.get(sessionId) ?? new Map<string, ImageProgress>();
      progress.set(event.callId, event.progress);
      this.toolProgress.set(sessionId, progress);
    }
    // Results are in: the live output is no longer needed.
    if (event.type === 'message' && event.message.role === 'tool') {
      this.toolOutputs.delete(sessionId);
      this.toolProgress.delete(sessionId);
      this.toolProgress.delete(sessionId);
    }
    this.deps.sessionEvent(sessionId, seq, event);
  }

  async snapshot(sessionId: string): Promise<SessionSnapshot> {
    // Stored state is read across awaits; if anything was persisted meanwhile, read again so the snapshot and
    // its seq agree. Streaming deltas don't count: the live overlay below covers them.
    for (let attempt = 0; ; attempt++) {
      const version = this.versions.get(sessionId) ?? 0;
      const row = await this.deps.repo.getRow(sessionId);
      if (!row) throw new Error('Session not found');
      const { messages, siblings } = await this.deps.repo.branch(sessionId);
      const summary = (await this.deps.repo.get(sessionId))!;
      const reactions = summary.coop || (await this.deps.coop?.isShared(sessionId)) ? await this.deps.repo.reactions(sessionId) : undefined;
      if ((this.versions.get(sessionId) ?? 0) !== version && attempt < 3) continue;
      // No awaits from here on: the live parts and seq below describe the same instant.
      const live = this.live.get(sessionId);
      const current = live ? messages.map((m) => (m.id === live.messageId ? { ...m, parts: structuredClone([...live.parts]) } : m)) : messages;
      const last = current.at(-1);
      return {
        session: summary,
        messages: current,
        siblings,
        streamingMessageId: this.runs.has(sessionId) && last?.role === 'assistant' && !last.stopReason ? last.id : null,
        pending: row.pending ? { kind: row.pending.kind as PendingInteraction['kind'], id: row.pending.id, payload: row.pending.payload } : null,
        todos: row.todos as Todo[],
        tasks: this.tasks.list(sessionId),
        toolOutput: Object.fromEntries(this.toolOutputs.get(sessionId) ?? []),
        toolProgress: Object.fromEntries(this.toolProgress.get(sessionId) ?? []),
        context: this.contexts.get(sessionId) ?? null,
        compacting: this.compacting.has(sessionId),
        queued: this.queued.get(sessionId) ?? null,
        phase: this.phases.get(sessionId) ?? null,
        retryAttempt: this.retryAttempts.get(sessionId),
        suggestion: this.suggestions.get(sessionId) ?? null,
        limitWarning: this.limitWarnings.get(sessionId) ?? null,
        outbox: [...(this.outboxes.get(sessionId) ?? [])],
        runStartedAt: this.runs.get(sessionId)?.startedAt ?? null,
        seq: this.seqs.get(sessionId) ?? 0,
        ...(reactions ? { reactions } : {}),
      };
    }
  }

  /**
   * Which app the person's latest message came from. The terminal app has no pane beside the conversation, so its turns
   * go without `artifact` and inline visuals, and the model hears where the person is (notes/terminal-on.md); only the
   * desktop app has the Browser pane that `Preview` opens pages in.
   */
  heardFrom(sessionId: string, app: ClientKind): void {
    this.apps.set(sessionId, app);
  }

  async send(sessionId: string, rawParts: Part[], parentId?: string | null, by?: TurnParticipant | null, opts: { answerWith?: string; clientMutationId?: string } = {}): Promise<string> {
    if (!opts.clientMutationId) return this.sendOnce(sessionId, rawParts, parentId, by, opts);
    const id = sentId(sessionId, by, opts.clientMutationId);
    const pending = this.pendingSends.get(id);
    if (pending) return pending;
    const run = (async () => {
      const existing = await this.deps.repo.getMessage(id);
      if (existing) return existing.id;
      return this.sendOnce(sessionId, rawParts, parentId, by, opts, id);
    })();
    this.pendingSends.set(id, run);
    try { return await run; } finally { this.pendingSends.delete(id); }
  }

  private async sendOnce(sessionId: string, rawParts: Part[], parentId?: string | null, by?: TurnParticipant | null, opts: { answerWith?: string } = {}, messageId?: string): Promise<string> {
    const checked = this.checked(sessionId, withQuotes(by && by.role !== 'host' ? guestParts(rawParts) : rawParts));
    const parts = Array.isArray(checked) ? checked : await checked;
    const answerWith = by && opts.answerWith ? await this.checkedAnswerWith(sessionId, opts.answerWith, by) : undefined;
    const id = messageId ?? newId();
    await this.start(sessionId, true, {
      before: async () => {
        const session = await this.requireSession(sessionId);
        // A reply branches off a message of this session only: another session's would pull its conversation into this
        // one's history (a co-op guest names the parent too).
        if (parentId) {
          const parent = await this.deps.repo.getMessage(parentId);
          if (!parent || parent.sessionId !== sessionId) throw new Error('Message not found');
        }
        const message = await this.deps.repo.insertMessage({
          id,
          sessionId,
          parentId: parentId === undefined ? session.headMessageId : parentId,
          role: 'user',
          parts: await this.placeFiles(session, parts, by),
          model: null,
          usage: null,
          stopReason: null,
          error: null,
          kind: 'normal',
          summarizesThroughId: null,
          ...(by ? { author: by.id } : {}),
          ...(answerWith ? { answerWith } : {}),
        });
        this.emit(sessionId, { type: 'message', message });
        // The person spoke: background sub-agents' ends may wake the session again.
        this.wakes.delete(sessionId);
      },
    });
    return id;
  }

  /**
   * The parts with their marked areas checked. A message with none is not delayed by a tick: a send registers its run
   * before anything else can slip in (a loop coming due, a second send), and that holds only if nothing is awaited first.
   */
  private checked(sessionId: string, parts: Part[]): Part[] | Promise<Part[]> {
    return parts.some((p) => p.type === 'context' && p.notice?.kind === 'area') ? withAreas(this.deps.images, sessionId, parts) : parts;
  }

  /**
   * Files the person attached, put into the session's folder so the agent's tools reach them (attachments.ts). Only the
   * person's own (alone, or the host's in co-op): a guest's files don't go into the host's folder. Never throws: a file
   * that can't be written is still shown to the model as before.
   */
  private async placeFiles(session: SessionRow, parts: Part[], by?: TurnParticipant | null): Promise<Part[]> {
    if (!this.deps.attachmentFolder || (by && by.role !== 'host') || !parts.some((p) => p.type === 'document' && !p.path)) return parts;
    const folder = await this.deps.attachmentFolder(session).catch(() => null);
    if (!folder) return parts;
    return placeAttachments(
      folder.workspace,
      {
        scratch: folder.scratch,
        read: (blob) => this.deps.blobs.read(blob),
        onError: (name, e) => this.deps.warn?.(`couldn't put the attached ${name} into the folder`, e),
      },
      parts,
    ).catch(() => parts);
  }

  /**
   * A chat's sandbox, made on its first use, with the files the person attached before it existed put in (placeEarlier).
   */
  private async sandboxWithFiles(sessionId: string): Promise<Workspace> {
    const workspace = await this.deps.chatSandbox!(await this.requireSession(sessionId));
    await this.placeEarlier(sessionId, workspace, true);
    return workspace;
  }

  /**
   * At a turn's start, the files attached while the conversation had no folder yet (a chat's first message, before its
   * sandbox) put into the folder it has now, once: a retry or a later turn otherwise looks for them there in vain.
   */
  private async placeEarlierFiles(session: SessionRow): Promise<void> {
    if (!session.workspaceId || !this.deps.attachmentFolder) return;
    const folder = await this.deps.attachmentFolder(session).catch(() => null);
    if (folder) await this.placeEarlier(session.id, folder.workspace, folder.scratch);
  }

  /** Puts the conversation's attached files that have no place yet into `workspace`; their messages learn the paths, so later turns name them too. */
  private async placeEarlier(sessionId: string, workspace: Workspace, scratch: boolean): Promise<void> {
    const key = `${sessionId}:${workspace.id}`;
    if (this.filesPlaced.has(key)) return;
    this.filesPlaced.add(key);
    for (const m of await this.deps.repo.history(sessionId)) {
      if (m.role !== 'user' || !m.parts.some((p) => p.type === 'document' && !p.path)) continue;
      const parts = await placeAttachments(workspace, { scratch, read: (blob) => this.deps.blobs.read(blob), onError: (name, e) => this.deps.warn?.(`couldn't put the attached ${name} into the folder`, e) }, m.parts).catch(() => m.parts);
      if (parts !== m.parts) await this.deps.repo.updateMessage(m.id, { parts }).catch(() => undefined);
    }
  }

  /** Edit = a new sibling of the user message, then a fresh reply on that branch. */
  async edit(sessionId: string, messageId: string, parts: Part[], by?: TurnParticipant | null): Promise<string> {
    const original = await this.deps.repo.getMessage(messageId);
    if (!original || original.sessionId !== sessionId || original.role !== 'user') throw new Error('Only your messages can be edited');
    // In co-op, a person edits their own messages (the host may edit any).
    if (by && by.role !== 'host' && (original.author ?? null) !== by.id) throw new Error('Only your own messages can be edited');
    return this.send(sessionId, parts, original.parentId, by);
  }

  /**
   * Co-op: the same question answered again by another model `by` may use, as a sibling of the reply `messageId`
   * (‹ 1/2 ›). It is `by`'s request: their share of the host's models, or their own model.
   */
  async secondOpinion(sessionId: string, messageId: string, model: string, by: TurnParticipant): Promise<void> {
    const target = await this.deps.repo.getMessage(messageId);
    if (!target || target.sessionId !== sessionId || target.role !== 'assistant') throw new Error('Ask for a second opinion on a reply.');
    const answerWith = await this.checkedAnswerWith(sessionId, model, by);
    await this.retry(sessionId, messageId, { ...by, answerWith });
  }

  /** Co-op: `value` as a model `by` may have answer them, or an error saying why not. */
  private async checkedAnswerWith(sessionId: string, value: string, by: TurnParticipant): Promise<string> {
    const coop = this.deps.coop;
    if (!coop || !(await coop.isShared(sessionId))) throw new Error('Asking for a model by name is for co-op sessions.');
    const problem = answerWithProblem(value, by, await coop.settings(await coop.rootOf(sessionId)));
    if (problem) throw new Error(problem);
    return value;
  }

  /** Co-op: someone puts an emoji on a message, or takes it off. */
  async react(sessionId: string, messageId: string, emoji: string, on: boolean, by: TurnParticipant): Promise<void> {
    if (!(REACTIONS as readonly string[]).includes(emoji)) throw new Error('That emoji isn’t one of the reactions.');
    const message = await this.deps.repo.getMessage(messageId);
    if (!message || message.sessionId !== sessionId) throw new Error('Message not found');
    await this.deps.repo.react(sessionId, messageId, by.id, emoji, on);
    this.notify(sessionId, { type: 'reaction', messageId, participantId: by.id, emoji, on });
  }

  /** Retry = a new sibling reply to the same user turn. */
  async retry(sessionId: string, messageId: string, by?: TurnParticipant | null): Promise<void> {
    await this.start(sessionId, false, {
      before: async () => {
        const target = await this.deps.repo.getMessage(messageId);
        if (!target || target.sessionId !== sessionId) throw new Error('Message not found');
        const anchor = target.role === 'user' ? target : target.parentId ? await this.deps.repo.getMessage(target.parentId) : undefined;
        if (!anchor) throw new Error('Nothing to retry');
        await this.deps.repo.update(sessionId, { headMessageId: anchor.id });
        this.wakes.delete(sessionId);
        // In co-op the new reply runs as the person who asked for it: their models, their cost. Only once this run
        // really starts: a retry refused (another turn running, no such message) mustn't hand the next turn to them.
        if (by) this.forcedActors.set(sessionId, by);
      },
    });
  }

  /**
   * Stops the session's run and the sub-agents it left working in the background. Its loops go on, none sending right
   * after the Stop: each next sends a full interval from now.
   */
  async stop(sessionId: string, by?: TurnParticipant | null): Promise<void> {
    this.loops.stopped(sessionId);
    // Messages still waiting go back to the person (the window puts them in the box again): Stop is not "send these". In
    // co-op only the stopper's own: the others' keep waiting for their turns.
    this.setOutbox(sessionId, by ? keptOnStop(this.outboxes.get(sessionId) ?? [], by.id, await this.hostParticipantId(sessionId)) : []);
    this.interrupting.delete(sessionId);
    const run = this.runs.get(sessionId);
    run?.controller.abort();
    const background = [...(this.backgroundAgents.get(sessionId) ?? [])];
    for (const [childId] of background) this.agentStops.get(childId)?.abort();
    const ended = Promise.all([run?.done, ...background.map(([, ended]) => ended)]);
    if (!(await settlesWithin(ended, this.deps.stopGraceMs ?? STOP_GRACE_MS)) && run && this.runs.get(sessionId) === run) await this.letGo(sessionId, run);
  }

  /**
   * Ends a stopped turn that didn't end by itself (STOP_GRACE_MS): its reply as stopped, the session idle, free for the
   * next message. What it waited on may still finish; the run then sees it was stopped and changes nothing (`isCurrent`).
   */
  private async letGo(sessionId: string, run: ActiveRun): Promise<void> {
    this.deps.logError?.(`A stopped turn in session ${sessionId} did not end within ${(this.deps.stopGraceMs ?? STOP_GRACE_MS) / 1000} s; it was let go.`);
    this.runs.delete(sessionId);
    this.wakeTurns.delete(sessionId);
    this.toolOutputs.delete(sessionId);
    this.budgets.delete(sessionId);
    this.redirects.delete(sessionId);
    this.screenTaken.delete(sessionId);
    const live = this.live.get(sessionId);
    this.live.delete(sessionId);
    if (live) {
      await this.deps.repo.updateMessage(live.messageId, { parts: [...live.parts], stopReason: 'aborted' }).catch(() => undefined);
      this.emit(sessionId, { type: 'done', messageId: live.messageId, usage: null, stopReason: 'aborted', error: null });
    }
    this.emit(sessionId, { type: 'compacting', active: false });
    await this.setStatus(sessionId, this.interactions.asking(sessionId) ? 'waiting' : 'idle');
    // Not waited for: the computer's side may be what doesn't answer.
    void this.releaseComputer(sessionId).catch(() => undefined);
    this.afterRun(sessionId, run.controller.signal.aborted);
  }

  /** Whether the run with `signal` is still the session's: a run that was let go isn't, and leaves the session alone. */
  private isCurrent(sessionId: string, signal: AbortSignal): boolean {
    return this.runs.get(sessionId)?.controller.signal === signal;
  }

  /**
   * A message sent while the agent works. A running session keeps it waiting (shown to the person, who can take it
   * back or send it at once) and the agent takes it at its next step; an idle one simply sends it.
   */
  async queue(sessionId: string, rawParts: Part[], by?: TurnParticipant | null, opts: { joinTurn?: boolean; answerWith?: string; clientMutationId?: string } = {}): Promise<{ id: string; queued: boolean }> {
    if (!opts.clientMutationId) return this.queueOnce(sessionId, rawParts, by, opts);
    const id = sentId(sessionId, by, opts.clientMutationId);
    const known = this.queuedOnce.get(id);
    if (known) return known;
    const run = this.queueOnce(sessionId, rawParts, by, opts, id);
    this.queuedOnce.set(id, run);
    if (this.queuedOnce.size > QUEUED_ONCE_KEPT) this.queuedOnce.delete(this.queuedOnce.keys().next().value!);
    try {
      return await run;
    } catch (e) {
      // Refused: sent again it gets another chance.
      this.queuedOnce.delete(id);
      throw e;
    }
  }

  private async queueOnce(sessionId: string, rawParts: Part[], by?: TurnParticipant | null, opts: { joinTurn?: boolean; answerWith?: string } = {}, messageId?: string): Promise<{ id: string; queued: boolean }> {
    // Taken before a restart: it is in the conversation.
    if (messageId && (await this.deps.repo.getMessage(messageId))) return { id: messageId, queued: false };
    const checked = this.checked(sessionId, withQuotes(by && by.role !== 'host' ? guestParts(rawParts) : rawParts));
    const parts = Array.isArray(checked) ? checked : await checked;
    if (!this.runs.has(sessionId)) {
      try {
        return { id: await this.sendOnce(sessionId, parts, undefined, by, opts.answerWith ? { answerWith: opts.answerWith } : {}, messageId), queued: false };
      } catch (e) {
        // Another message started the session in between: this one waits like any other.
        if (!(e instanceof StillRunning)) throw e;
      }
    }
    // Co-op: a guest's waiting messages are capped, so nobody fills the queue for everyone.
    if (by && by.role !== 'host' && (this.outboxes.get(sessionId) ?? []).filter((m) => m.author === by.id).length >= MAX_WAITING_PER_GUEST) {
      throw new Error(`You have ${MAX_WAITING_PER_GUEST} messages waiting already: send the rest when one has gone.`);
    }
    const answerWith = by && opts.answerWith ? await this.checkedAnswerWith(sessionId, opts.answerWith, by) : undefined;
    // A message that asks for its own model opens a turn of its own: it doesn't join someone's running one.
    const item: OutboxMessage = { id: messageId ?? newId(), parts: await this.placeFiles(await this.requireSession(sessionId), parts, by), ...(by ? { author: by.id } : {}), ...(by && opts.joinTurn && !answerWith ? { joinTurn: true } : {}), ...(answerWith ? { answerWith } : {}) };
    this.setOutbox(sessionId, [...(this.outboxes.get(sessionId) ?? []), item]);
    return { id: item.id, queued: true };
  }

  /**
   * ChangeDirectory approved: the session works in `path`'s folder from its next tool call on, in the same conversation.
   * The frozen system prompt is rebuilt for the next turn (it names the folder and carries its instruction files); this
   * turn, the result tells the model what the new folder holds.
   */
  private async moveSession(sessionId: string, path: string): Promise<string> {
    const session = await this.requireSession(sessionId);
    if (!this.deps.moveWorkspace) throw new Error('This session cannot change folder.');
    const before = (await this.deps.workspace?.(session))?.root ?? null;
    const target = await this.deps.moveWorkspace(session, path);
    if (target.id === session.workspaceId) return `The session is already working in ${target.root}.`;
    await this.deps.repo.clearLanes(sessionId);
    this.deps.sessionChanged(await this.deps.repo.update(sessionId, { workspaceId: target.id, systemSnapshot: null }));
    const moved = await this.requireSession(sessionId);
    const [code, git] = await Promise.all([this.deps.codeContext?.(moved).catch(() => null), this.deps.gitSnapshot?.(moved).catch(() => null)]);
    const lines = [
      `The session now works in ${target.root}${before ? ` (it was ${before})` : ''}. Read, Write, Edit, Bash and the search tools use the new folder from here on; the conversation goes on unchanged.`,
      git ? `It is a git repository on branch ${git.branch}${git.changed ? `, ${git.changed} changed file${git.changed === 1 ? '' : 's'}` : ', clean'}.` : 'It is not a git repository.',
    ];
    for (const file of code?.instructions ?? []) {
      lines.push(`<instructions source="${escapeAttr(file.path)}" kind="${file.kind}">\n${escapeTags(file.content.slice(0, MOVED_INSTRUCTION_CHARS).trim())}\n</instructions>`);
    }
    return lines.join('\n');
  }

  /**
   * The person moves a session to another of their folders (`sessions.move`): the conversation goes on there from the
   * next turn. While a reply runs, the move waits for it to end (`pending`); asking for the folder it is in calls a
   * waiting move off.
   */
  async moveTo(sessionId: string, workspaceId: string, files = false): Promise<{ pending: boolean }> {
    const session = await this.requireSession(sessionId);
    if (session.parentSessionId || !session.workspaceId || !this.deps.moveTarget) throw new Error('This session can’t change folder.');
    if (workspaceId === session.workspaceId) {
      this.pendingMoves.delete(sessionId);
      return { pending: false };
    }
    await this.deps.moveTarget(session, workspaceId);
    if (this.runs.has(sessionId)) {
      this.pendingMoves.set(sessionId, { workspaceId, files });
      return { pending: true };
    }
    await this.applyMove(sessionId, workspaceId, files);
    return { pending: false };
  }

  /**
   * Moves the session and tells the model in a note the transcript shows as a line of its own. The frozen system prompt
   * is rebuilt for the next turn, with the new folder and its instruction files.
   */
  private async applyMove(sessionId: string, workspaceId: string, files = false): Promise<void> {
    const session = await this.requireSession(sessionId);
    if (workspaceId === session.workspaceId) return;
    const { from, to } = await this.deps.moveTarget!(session, workspaceId);
    // A folder Atelier made for this session is its own: its files always come along.
    let moved: string[] = [];
    if ((files || from.scratch) && this.deps.moveFiles) {
      for (const other of this.runs.keys()) {
        if (other !== sessionId && (await this.deps.repo.getRow(other))?.workspaceId === from.id) throw new WorkspaceError('Another session is working in this folder right now, so its files can’t move. Move only the session, or wait until it ends.');
      }
      const back = this.movedFiles.get(sessionId);
      moved = await this.deps.moveFiles(session, workspaceId, back && back.from === to.id && back.to === from.id ? back.names : undefined);
      if (moved.length) this.movedFiles.set(sessionId, { from: from.id, to: to.id, names: moved });
      else this.movedFiles.delete(sessionId);
    } else this.movedFiles.delete(sessionId);
    await this.deps.repo.clearLanes(sessionId);
    this.deps.sessionChanged(await this.deps.repo.update(sessionId, { workspaceId: to.id, systemSnapshot: null }));
    const git = await this.deps.gitSnapshot?.(await this.requireSession(sessionId)).catch(() => null);
    const text = renderNote(
      'notes/folder-moved',
      {
        to: escapeTags(to.root),
        from: escapeTags(from.root),
        files: moved.length ? escapeTags(moved.length > 12 ? `${moved.slice(0, 12).join(', ')} and ${moved.length - 12} more` : moved.join(', ')) : '',
        branch: git ? escapeTags(git.branch) : '',
        changed: String(git?.changed ?? 0),
      },
      this.deps.promptOverrides(),
    );
    await this.addContextMessage(sessionId, { type: 'context', text, notice: { kind: 'moved', from: { workspaceId: from.id, root: from.root }, to: { workspaceId: to.id, root: to.root }, ...(moved.length ? { files: moved.length } : {}) } });
  }

  /** A codespace is being woken: the running sessions in its folder show it until it is up (or it failed to start). */
  async workspaceWaking(workspaceId: string, waking: boolean): Promise<void> {
    for (const sessionId of [...this.runs.keys()]) {
      const row = await this.deps.repo.getRow(sessionId);
      if (row?.workspaceId === workspaceId) this.emit(sessionId, { type: 'phase', phase: waking ? 'waking' : null });
    }
  }

  /** Takes a waiting message back: its parts, or none when the agent already took it. */
  async unqueue(sessionId: string, id: string, by?: TurnParticipant | null): Promise<Part[]> {
    const waiting = this.outboxes.get(sessionId) ?? [];
    const item = waiting.find((m) => m.id === id);
    if (!item) return [];
    if (by && !mayHandle(item, by.id, await this.hostParticipantId(sessionId), by.role)) throw new Error('Only its author can take a waiting message back.');
    this.setOutbox(sessionId, waiting.filter((m) => m !== item));
    return item.parts;
  }

  /**
   * Sends a waiting message now: the step in progress is cut off (what it had written and every finished tool call stay)
   * and the message opens the next turn, which carries on with the task. Background sub-agents and loops are left alone.
   */
  async sendNow(sessionId: string, id: string, by?: TurnParticipant | null): Promise<void> {
    const waiting = this.outboxes.get(sessionId) ?? [];
    const item = waiting.find((m) => m.id === id);
    if (!item) return;
    if (by) {
      const host = await this.hostParticipantId(sessionId);
      if (!mayHandle(item, by.id, host, by.role)) throw new Error('Only its author can send a waiting message now.');
      // Someone else's turn isn't cut off by a guest: their message joins it at its next step instead.
      const actor = this.actors.get(sessionId);
      if (this.runs.has(sessionId) && by.role !== 'host' && actor?.participant && actor.participant.id !== by.id) {
        this.setOutbox(sessionId, waiting.map((m) => (m === item ? { ...m, joinTurn: true } : m)));
        return;
      }
    }
    this.setOutbox(sessionId, waiting.filter((m) => m !== item));
    const run = this.runs.get(sessionId);
    if (!run) {
      await this.deliver(sessionId, [item], 'turn-end');
      return;
    }
    this.interrupting.set(sessionId, item);
    run.controller.abort();
  }

  /** The waiting messages changed: remembered, and every window told. */
  private setOutbox(sessionId: string, items: OutboxMessage[]): void {
    if (items.length) this.outboxes.set(sessionId, items);
    else if (!this.outboxes.delete(sessionId)) return;
    this.emit(sessionId, { type: 'outbox', items });
  }

  /** Opens a turn with these messages as the person's, one after the other. */
  private deliver(sessionId: string, items: OutboxMessage[], how: 'turn-end' | 'interrupt'): Promise<void> {
    return this.start(sessionId, true, {
      before: async () => {
        for (const item of items) await this.insertWaiting(sessionId, item, how === 'interrupt' ? 'interrupt' : null);
        // The person spoke: background sub-agents' ends may wake the session again.
        this.wakes.delete(sessionId);
      },
    });
  }

  /** One waiting message into the conversation, with a note for the model when it arrived mid-task. */
  private async insertWaiting(sessionId: string, item: OutboxMessage, note: 'interrupt' | 'step' | null): Promise<void> {
    const session = await this.requireSession(sessionId);
    const parts: Part[] = note
      ? [...item.parts, { type: 'context', text: renderNote(note === 'interrupt' ? 'notes/message-interrupt' : 'notes/message-while-working', {}, this.deps.promptOverrides()) }]
      : item.parts;
    const message = await this.deps.repo.insertMessage({
      // Its own id, so that one sent again after a restart is known.
      id: item.id,
      sessionId,
      parentId: session.headMessageId,
      role: 'user',
      parts,
      model: null,
      usage: null,
      stopReason: null,
      error: null,
      kind: 'normal',
      summarizesThroughId: null,
      ...(item.author ? { author: item.author } : {}),
      ...(item.answerWith ? { answerWith: item.answerWith } : {}),
    });
    this.emit(sessionId, { type: 'message', message });
  }

  /**
   * Waiting messages join the conversation at the agent's next step, in order. UserPromptSubmit hooks run on each as it
   * joins (their context goes with it; a block leaves it out, with a note). A slash command needs a turn of its own
   * (commands expand), so it and the messages after it wait for the turn's end.
   */
  private async takeOutbox(sessionId: string, signal?: AbortSignal): Promise<void> {
    const waiting = this.outboxes.get(sessionId);
    if (!waiting?.length) return;
    const session = await this.requireSession(sessionId);
    const hooks = await this.deps.hooks?.(session);
    const promptHooks = hooks && hooksFor(hooks.configs, 'UserPromptSubmit').length > 0 ? hooks : null;
    const text = (m: OutboxMessage) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('').trimStart();
    const actor = this.actors.get(sessionId);
    // In co-op a turn takes its own author's messages, and those asked to join it; the others wait for turns of their own.
    const take: OutboxMessage[] = actor?.shared
      ? takenByTurn(waiting, actor.participant?.id ?? null, await this.hostParticipantId(sessionId), (m) => text(m).startsWith('/'))
      : [];
    if (!actor?.shared) {
      for (const m of waiting) {
        if (text(m).startsWith('/')) break;
        take.push(m);
      }
    }
    if (!take.length) return;
    // A guest's message joining another person's turn: the rest of the turn runs with a guest's permissions.
    if (actor?.shared) {
      const hostId = await this.hostParticipantId(sessionId);
      if (take.some((m) => m.author && m.author !== hostId && m.author !== actor.participant?.id)) this.guestJoined.add(sessionId);
    }
    this.setOutbox(sessionId, waiting.filter((m) => !take.includes(m)));
    for (const item of take) {
      if (!promptHooks) {
        await this.insertWaiting(sessionId, item, 'step');
        continue;
      }
      const prompt = await this.runHooks(session, promptHooks, 'UserPromptSubmit', { prompt: text(item) }, signal ?? new AbortController().signal);
      const blocked = prompt.block ?? prompt.stop;
      if (blocked) {
        await this.addContextMessage(sessionId, `A UserPromptSubmit hook blocked a message the person sent while you were working, so it was left out: ${blocked}`);
        continue;
      }
      await this.insertWaiting(sessionId, prompt.context ? { ...item, parts: [...item.parts, { type: 'context', text: escapeTags(prompt.context) }] } : item, 'step');
    }
    this.wakes.delete(sessionId);
  }

  /** The person archived or renamed a chat: an archived one's browser tabs close, a renamed one's tab group follows. */
  async browserChanged(sessionId: string, change: 'archived' | 'renamed'): Promise<void> {
    if (!this.browserTool) return;
    if (change === 'archived') await this.browserTool.closeTabs(sessionId).catch(() => undefined);
    else await this.browserTool.renamed(sessionId).catch(() => undefined);
  }

  /** Stops a conversation that is being deleted and forgets what was kept for it in memory. */
  async discard(sessionId: string): Promise<void> {
    this.discarding.add(sessionId);
    try {
      for (const child of await this.deps.repo.children(sessionId)) if (isSideChat(child)) await this.discard(child.id);
      this.loops.forget(sessionId);
      this.deps.artifacts.forgetStates(sessionId);
      await this.stop(sessionId);
      // Its browser tabs close with it (while its row is still there: on a server, the row says whose browser it is).
      await this.browserTool?.closeTabs(sessionId).catch(() => undefined);
      this.sessionRules.delete(sessionId);
      this.folderRules.delete(sessionId);
      this.sinceTodo.delete(sessionId);
      this.nested.delete(sessionId);
      this.seqs.delete(sessionId);
      this.tasks.forget(sessionId);
      this.notices.delete(sessionId);
      this.wakes.delete(sessionId);
      this.chains.delete(sessionId);
      this.lastBudgets.delete(sessionId);
    } finally {
      this.discarding.delete(sessionId);
    }
  }

  /**
   * `/loop`: sends `prompt` now (or once the session is idle) and again every `intervalMs`, at least the shortest
   * interval. Throws LoopLimitError past the session's or `owner`'s loops.
   */
  startLoop(sessionId: string, prompt: string, intervalMs: number, owner: string | null = null): { taskId: string; intervalMs: number } {
    return this.loops.start(sessionId, prompt, intervalMs, owner);
  }

  /** `/loop stop [n|id]`: how many loops stopped. */
  stopLoops(sessionId: string, target: string | null): number {
    return this.loops.stop(sessionId, target);
  }

  /** Moves the conversation back to just before one of the person's messages; the old branch stays reachable. */
  async rewindTo(sessionId: string, messageId: string): Promise<void> {
    if (this.runs.has(sessionId)) throw new Error('Stop the response before rewinding');
    const message = await this.deps.repo.getMessage(messageId);
    if (!message || message.sessionId !== sessionId || message.role !== 'user') throw new Error('Only your messages can be rewound to');
    await this.deps.repo.update(sessionId, { headMessageId: message.parentId });
    this.emit(sessionId, { type: 'branch' });
  }

  async switchBranch(sessionId: string, messageId: string): Promise<SessionSnapshot> {
    if (this.runs.has(sessionId)) throw new Error('Stop the response before switching branches');
    await this.deps.repo.switchBranch(sessionId, messageId);
    // The person's other windows on this conversation follow.
    this.emit(sessionId, { type: 'branch' });
    return this.snapshot(sessionId);
  }

  /**
   * `/compact [focus]`: summarizes everything but a request still waiting for its answer. Runs like a reply: sends,
   * retries and edits wait for it, and Stop cancels it. The RPC serves every mode; only Code offers the command.
   */
  async compact(sessionId: string, focus?: string): Promise<void> {
    if (this.runs.has(sessionId)) throw new Error('Stop the response before compacting');
    const controller = new AbortController();
    const startedAt = Date.now();
    const done = (async () => {
      try {
        const session = await this.requireSession(sessionId);
        const refused = await this.limitError(session.userId);
        if (refused) throw new Error(refused.message);
        const ref = await this.modelRef(session);
        if (!ref) throw new ModelUnavailableError('No model available for compaction.');
        // At once, before anything slow (the model, the tools, the prompt) is looked up: the command in the conversation
        // as sent, like any other (it is folded into the summary), and the line that says what it is doing. The command
        // comes first so the running line takes its time from it.
        if ((await this.deps.repo.history(sessionId)).some((m) => m.kind === 'normal'))
          await this.addContextMessage(sessionId, { type: 'context', text: '', notice: { kind: 'command', command: focus ? `/compact ${focus}` : '/compact' } });
        await this.setStatus(sessionId, 'running');
        this.emit(sessionId, { type: 'compacting', active: true });
        const run = await this.requestContext(session, await this.resolveSessionModel(session, ref), controller.signal, false);
        const { summaryTokens } = roomBudgets(run.threshold - run.fixedTokens);
        if (!(await this.compactNow(sessionId, { ...(focus ? { focus } : {}), signal: controller.signal, current: run.model, summaryTokens }))) throw new Error('There is nothing to compact yet.');
        this.emit(sessionId, { type: 'context', context: await this.measure(run, await this.forModel(run), false) });
      } finally {
        // Let go by Stop: cleaned up then, and the session may have a new run by now.
        if (this.isCurrent(sessionId, controller.signal)) {
          this.emit(sessionId, { type: 'compacting', active: false });
          this.runs.delete(sessionId);
          await this.setStatus(sessionId, this.interactions.asking(sessionId) ? 'waiting' : 'idle');
          this.afterRun(sessionId, controller.signal.aborted);
        }
      }
    })();
    this.runs.set(sessionId, { controller, done: done.catch(() => undefined), startedAt });
    await done;
  }

  async stopAll(): Promise<void> {
    this.closing = true;
    this.loops.dispose();
    this.tasks.dispose();
    const cut = [...this.runs.keys()];
    // Background sub-agents end with the backend, also those of a parent that isn't running.
    await Promise.all([...new Set([...cut, ...this.backgroundAgents.keys()])].map((id) => this.stop(id)));
    // Their parents are told now, as pending notes live in memory: after the restart they don't wait for them.
    await Promise.all([...this.notices.keys()].map((id) => this.deliverNotices(id).catch(() => undefined)));
    // A stopped run ends as idle, which would read as finished after the restart; the person's own Stop never gets here.
    for (const id of cut) if (!(await this.deps.repo.getRow(id))?.parentSessionId) await this.setStatus(id, 'interrupted').catch(() => undefined);
  }

  /**
   * Carries on with a reply a restart cut off: "Continue" as the person's message, with a note on what happened. `auto`:
   * the app did it by itself when it came back, so the transcript shows one quiet line instead of a message from them.
   */
  async continue(sessionId: string, by?: TurnParticipant | null, auto = false): Promise<void> {
    await this.start(sessionId, true, {
      before: async () => {
        const session = await this.requireSession(sessionId);
        const message = await this.deps.repo.insertMessage({
          id: newId(),
          sessionId,
          parentId: session.headMessageId,
          role: 'user',
          parts: auto
            ? [{ type: 'context', text: renderNote('notes/restart-continue', {}, this.deps.promptOverrides()), notice: { kind: 'resumed' } }]
            : [
                { type: 'text', text: 'Continue' },
                { type: 'context', text: renderNote('notes/restart-continue', {}, this.deps.promptOverrides()) },
              ],
          model: null,
          usage: null,
          stopReason: null,
          error: null,
          kind: 'normal',
          summarizesThroughId: null,
        });
        this.emit(sessionId, { type: 'message', message });
        this.wakes.delete(sessionId);
        // As for a retry: theirs only once this run starts.
        if (by) this.forcedActors.set(sessionId, by);
      },
    });
  }

  // ------------------------------------------------------------------ runs

  /**
   * Starts a turn, the one way every turn starts: refused while the session has a run. `submitted`: the turn answers a
   * message the person just sent (UserPromptSubmit hooks run). `before` stores that message (or moves the branch)
   * inside the run, so nothing else can start in between (a loop's send, a woken turn). `wake`: a turn started for
   * background sub-agents' ends, which continues the sub-agent budget of the request that started them. Settles when
   * `before` has, with its error.
   */
  private start(sessionId: string, submitted = false, opts: { before?(): Promise<void>; wake?: boolean } = {}): Promise<void> {
    if (this.updating) return Promise.reject(appError(UPDATING_ERROR_CODE, UPDATING_MESSAGE));
    if (this.runs.has(sessionId)) return Promise.reject(new StillRunning());
    const controller = new AbortController();
    const startedAt = Date.now();
    // A new turn makes the guess at the next message moot, and the request still working one out gives way.
    this.dropSuggestion(sessionId);
    if (this.limitWarnings.delete(sessionId)) this.emit(sessionId, { type: 'limit_warning', warning: null });
    // This turn picks up the ends waiting for it at its first request; if it fails before that, the next turn does.
    for (const notice of this.notices.get(sessionId) ?? []) notice.wake = false;
    // A woken turn continues the chain of the messages it picks up (`deliverNotices`); any other starts a new one.
    this.chains.set(sessionId, 0);
    if (opts.wake) this.wakeTurns.add(sessionId);
    else this.wakeTurns.delete(sessionId);
    const ready = (async () => opts.before?.())();
    const done = (async () => {
      try {
        await ready;
      } catch {
        return;
      }
      await this.run(sessionId, controller.signal, submitted, opts.wake ?? false);
    })().finally(() => {
      // A run that Stop let go was cleaned up then; the session may have a new run by now.
      if (!this.isCurrent(sessionId, controller.signal)) return;
      this.runs.delete(sessionId);
      this.wakeTurns.delete(sessionId);
      this.live.delete(sessionId);
      this.toolOutputs.delete(sessionId);
      this.redirects.delete(sessionId);
      this.screenTaken.delete(sessionId);
      this.afterRun(sessionId, controller.signal.aborted);
    });
    this.runs.set(sessionId, { controller, done, startedAt });
    return ready;
  }

  /**
   * A session's run ended (`stopped`: by the person, which held its loops back already). A loop that came due meanwhile
   * sends now; otherwise background sub-agents that ended after the run's last request start a turn of their own,
   * except after the person's Stop.
   */
  private afterRun(sessionId: string, stopped: boolean): void {
    if (this.closing || this.discarding.has(sessionId)) return;
    // A move the person asked for while the reply ran comes first: whatever happens next happens in the new folder.
    const move = this.pendingMoves.get(sessionId);
    if (move) {
      this.pendingMoves.delete(sessionId);
      void this.applyMove(sessionId, move.workspaceId, move.files)
        .catch((e: unknown) => this.addContextMessage(sessionId, `The person asked to move this session to another folder, but it couldn’t be done: ${escapeTags(e instanceof Error ? e.message : String(e))} It stays where it was.`))
        .catch(() => undefined)
        .finally(() => this.afterRun(sessionId, stopped));
      return;
    }
    // A message sent "now" interrupted this run: it opens the next turn, which carries on from what was done.
    const now = this.interrupting.get(sessionId);
    if (now) {
      this.interrupting.delete(sessionId);
      void this.deliver(sessionId, [now], 'interrupt').catch(() => undefined);
      return;
    }
    // Messages that arrived too late for a step of this run (during its last reply) are the next turn. In co-op the next
    // turn is the first waiting author's; the others' wait for theirs, which follow one after another.
    const waiting = this.outboxes.get(sessionId);
    if (waiting?.length && !stopped) {
      void (async () => {
        const shared = this.actors.get(sessionId)?.shared ?? false;
        const next = shared ? nextTurn(waiting, await this.hostParticipantId(sessionId)) : waiting;
        this.setOutbox(sessionId, waiting.filter((m) => !next.includes(m)));
        await this.deliver(sessionId, next, 'turn-end');
      })().catch(() => undefined);
      return;
    }
    if (stopped) for (const notice of this.notices.get(sessionId) ?? []) notice.wake = false;
    if (!stopped && this.loops.idle(sessionId)) return;
    this.wake(sessionId);
  }

  /**
   * An idle session with background sub-agents' ends to hear about starts a turn for them: not while a question waits
   * for the person (answered, the session is idle again and wakes then), and MAX_WAKES times in a row at most, after
   * which the ends wait for the person's next message.
   */
  private wake(sessionId: string): void {
    if (this.closing || this.discarding.has(sessionId) || this.runs.has(sessionId) || this.interactions.asking(sessionId)) return;
    if (!this.notices.get(sessionId)?.some((n) => n.wake)) return;
    const woken = this.wakes.get(sessionId) ?? 0;
    if (woken >= MAX_WAKES) return;
    this.wakes.set(sessionId, woken + 1);
    void this.start(sessionId, false, { wake: true }).catch(() => undefined);
  }

  /** A loop's send: its prompt as the person's message, marked as the loop's, with a note that it repeats. */
  private sendFromLoop(sessionId: string, tick: LoopTick): void {
    if (this.closing || this.discarding.has(sessionId)) return;
    // Over a usage limit, a loop would add a message and an error every interval: it ends instead, and says why once.
    if (this.deps.limits) {
      void (async () => {
        const row = await this.deps.repo.getRow(sessionId);
        const refused = row ? await this.limitError(row.userId) : null;
        if (refused) {
          this.loops.stop(sessionId);
          await this.failTurn(sessionId, { ...refused, message: `${refused.message} The loop was stopped; start it again once the limit resets.` });
        } else this.sendLoopTick(sessionId, tick);
      })().catch(() => this.sendLoopTick(sessionId, tick));
      return;
    }
    this.sendLoopTick(sessionId, tick);
  }

  private sendLoopTick(sessionId: string, tick: LoopTick): void {
    if (this.closing || this.discarding.has(sessionId)) return;
    const note = renderNote('notes/loop-tick', { interval: formatInterval(tick.intervalMs), run: String(tick.run) }, this.deps.promptOverrides());
    const parts: Part[] = [
      { type: 'text', text: tick.prompt },
      { type: 'context', text: note, notice: { kind: 'loop', loopId: tick.loopId, run: tick.run } },
    ];
    void this.start(sessionId, true, {
      before: async () => {
        const session = await this.requireSession(sessionId);
        const message = await this.deps.repo.insertMessage({
          id: newId(),
          sessionId,
          parentId: session.headMessageId,
          role: 'user',
          parts,
          model: null,
          usage: null,
          stopReason: null,
          error: null,
          kind: 'normal',
          summarizesThroughId: null,
        });
        this.emit(sessionId, { type: 'message', message });
      },
    }).catch(() => undefined);
  }

  private async run(sessionId: string, signal: AbortSignal, submitted: boolean, wake = false): Promise<void> {
    await this.setStatus(sessionId, 'running');
    // What Auto mode redirected, and its yes to the screen, hold for one turn.
    this.redirects.delete(sessionId);
    this.screenTaken.delete(sessionId);
    let finalStatus: 'idle' | 'error' = 'idle';
    // Stop let this run go while it waited (STOP_GRACE_MS): whatever it waited on finished late, and it adds nothing now.
    const gone = () => !this.isCurrent(sessionId, signal);
    try {
      const session = await this.requireSession(sessionId);
      // Co-op: whom this turn is for decides its model, who pays and whose limits count (coop-turns.ts).
      const actor = await this.turnActor(session);
      this.actors.set(sessionId, actor);
      // A new turn starts with its own author's permissions; a sub-agent started under a guest's message keeps a guest's.
      if (!this.guestAgents.has(sessionId)) this.guestJoined.delete(sessionId);
      if (actor.problem) {
        await this.failTurn(sessionId, { code: 'model_unavailable', message: actor.problem, retryable: false });
        finalStatus = 'error';
        return;
      }
      const capped = actor.forParticipant ? await this.deps.coop?.sharedCapReached(sessionId, actor.forParticipant) : null;
      if (capped) {
        await this.failTurn(sessionId, { code: 'limit_reached', message: capped, retryable: false });
        finalStatus = 'error';
        return;
      }
      // Over a usage limit: nothing is sent. A turn started for background sub-agents' ends just waits for the person.
      const refused = await this.limitError(actor.payer);
      if (refused) {
        if (!wake) await this.failTurn(sessionId, refused);
        finalStatus = wake ? 'idle' : 'error';
        return;
      }
      // The hooks' workspace and the hooks themselves can be on a device (a folder on the person's computer).
      const hooks = await this.deps.hooks?.(session);
      if (gone()) return;
      // Sub-agents get tool hooks only: their prompt comes from the parent, and their end is the parent's tool result.
      const turnHooks = session.parentSessionId ? undefined : hooks;
      if (turnHooks && !(await this.beforeTurn(session, turnHooks, submitted, signal))) return;
      if (gone()) return;
      if (submitted && !session.parentSessionId) await this.expandSlash(session);
      let resolved: ResolvedModel;
      const moved: string[] = [];
      try {
        // A guest's own choice (theirs, or one of the host's models), else the session's own.
        const ref = actor.ref ?? (await this.modelRef(session));
        if (!ref) throw new ModelUnavailableError('Add a model provider to start chatting.');
        resolved = await this.resolveSessionModel(session, ref, moved, actor.modelUser);
        if (!session.model && !actor.ref) await this.deps.repo.update(sessionId, { model: ref });
      } catch (error) {
        if (gone()) return;
        await this.failWithoutModel(sessionId, error);
        finalStatus = 'error';
        return;
      }
      if (gone()) return;
      // Named from the first message right away, ahead of the reply. In co-op only on the host's own models (helpers are theirs).
      if (!session.parentSessionId && !session.title && !this.titling.has(sessionId) && !actor.ref && actor.payer === session.userId) void this.generateTitle(sessionId, resolved);
      // A file attached before the conversation had a folder is there by the time the model looks for it.
      if (!session.parentSessionId && !actor.shared) await this.placeEarlierFiles(session);
      const run = await this.requestContext(session, resolved, signal, true);
      if (gone()) return;
      if (!session.parentSessionId) await this.announce(session, run);
      for (const note of moved) await this.addContextMessage(sessionId, note);
      // A defined sub-agent's own `maxTurns` wins over the sub-agents' ceiling; a person's own turn has none.
      const maxSteps = (await this.definedAgentTurns(session)) ?? stepCap(!!session.parentSessionId, resolved.info.tier);
      // An Ultracode turn shares one sub-agent budget with everything it starts, and so does a turn that hears how its
      // background sub-agents ended: one request can't start more than the budget by having them wake it.
      if (run.ultracode) {
        const budget = (wake && this.lastBudgets.get(sessionId)) || { subagents: 0 };
        this.budgets.set(sessionId, budget);
        this.lastBudgets.set(sessionId, budget);
      }
      const offered = new Set(run.tools.map((t) => t.name));
      // Look-ups this turn, for the reminder of how an answer is shaped (answerShapeNote).
      const looked: LookUps = { count: 0, changed: false, code: session.mode === 'code', tools: [...offered] };
      const quiet = { steps: 0 };
      const turn = () => runTurn({
        sessionId,
        ...(actor.shared && actor.participant ? { author: actor.participant.id } : {}),
        repo: this.deps.repo,
        adapter: resolved.adapter,
        model: resolved.info,
        system: run.system,
        tools: run.tools,
        ...(run.availableTools ? { availableTools: run.availableTools } : {}),
        maxSteps,
        effort: run.effort,
        ...(resolved.info.temperature !== undefined ? { temperature: resolved.info.temperature } : {}),
        signal,
        // The person's own runs go first on a busy model server; sub-agents' requests wait a little longer.
        // Side chats queue like sub-agents too: on a one-model local server they share its slot and model and let the main run go first.
        queue: { priority: session.parentSessionId ? 'subagent' : 'foreground', owner: sessionId, onWait: (ahead) => this.emit(sessionId, { type: 'queued', ahead }) },
        // A run Stop let go stays quiet: the session's window and its next run are no longer its.
        emit: (e) => void (gone() || this.emit(sessionId, e)),
        live: (messageId, parts) => void (gone() || (parts ? this.live.set(sessionId, { messageId, parts }) : this.live.delete(sessionId))),
        prepare: () => this.prepareRequest(run),
        recoverOverflow: () => {
          run.threshold = Math.floor(Math.min(run.threshold, run.last?.used ?? run.threshold) * 0.8);
        },
        authorize: (call, tool, messageId) => this.authorize(session, call, tool, offered, signal, messageId),
        // Before each request, so a long turn (and its sub-agents) stops soon after a limit is reached.
        ...(this.deps.limits ? { admit: () => this.deps.limits!.admit(actor.payer) } : {}),
        afterTool: (call, output) => this.afterTool(session, hooks ?? null, call, output, signal, looked),
        // On the person's side, not on the tool's result: models are taught (by us too) not to take orders from tool output,
        // and GPT Astra left out the length rule there but kept to it here.
        afterStep: async ({ said }) => {
          const silence = session.mode === 'code' && !session.parentSessionId ? progressNote(quiet, said, this.deps.promptOverrides()) : null;
          const text = [looked.note, silence].filter(Boolean).join('\n\n');
          looked.note = null;
          if (text) await this.addContextMessage(sessionId, { type: 'context', text, notice: { kind: 'nudge' } });
        },
        onOutputCut: () => this.addContextMessage(sessionId, renderNote('notes/output-cut', {}, this.deps.promptOverrides(), [...offered])),
        onUsage: (usage) => {
          this.observeUsage(run, usage);
          this.deps.recordUsage({ model: resolved.info, sessionId, userId: actor.payer, mode: session.mode, usage, participant: actor.forParticipant });
          if (actor.payer) this.warnAboutLimits(sessionId, actor.payer);
        },
      });
      let result = await turn();
      // A Stop hook can send the model back to work, a few times at most.
      for (let round = 0; turnHooks && result.stopReason === 'end' && round < MAX_STOP_ROUNDS && !signal.aborted; round++) {
        const feedback = await this.stopHooks(session, turnHooks, round > 0, signal);
        if (!feedback) break;
        await this.addContextMessage(sessionId, `Stop hook feedback: ${escapeTags(feedback)}`);
        result = await turn();
      }
      // Some models announce something ("Try moving the Sun toward the horizon here:") and end the reply without it. Once, in
      // a note the transcript doesn't show, the model is asked to give it, so the reply reads as one.
      if (result.stopReason === 'end' && !signal.aborted && !session.parentSessionId && (await this.endsOnLeadIn(sessionId))) {
        await this.addContextMessage(sessionId, { type: 'context', text: renderNote('notes/lead-in', {}, this.deps.promptOverrides(), [...offered]), notice: { kind: 'nudge' } });
        result = await turn();
      }
      // The turn ended with open items on the task list and nothing asked of the person: it goes back to work. A model
      // that stops to report progress mid-task (some do, whatever the prompt says) carries on; only while the list keeps
      // moving, and a few times at most, so one that is truly stuck ends.
      let listBefore: string | null = null;
      for (let round = 0; result.stopReason === 'end' && !signal.aborted && !session.parentSessionId && round < MAX_CONTINUE_ROUNDS && (await this.deps.person(session.userId)).prefs.code.permanentGoalMode; round++) {
        const todos = (await this.requireSession(sessionId)).todos as Todo[];
        const note = todosOpen(todos, this.deps.promptOverrides());
        const list = JSON.stringify(todos);
        if (!note || list === listBefore || (await this.endsAsking(sessionId))) break;
        listBefore = list;
        await this.addContextMessage(sessionId, note);
        result = await turn();
      }
      // A turn that ends is checked before it is over. With a goal the person set (`/goal`) it goes back to work until
      // the conversation shows the goal reached or only the person can go on. Without one, a turn that worked with
      // tools is checked against what the person asked: a model that stops to say "not verified yet", to hand the
      // person a test or to ask for something it can look up goes on instead, a few times at most. Rounds that use
      // no tool show the model isn't trying anything: two in a row end it.
      let idleRounds = 0;
      for (let round = 0; result.stopReason === 'end' && !signal.aborted && !session.parentSessionId && round < MAX_GOAL_ROUNDS; round++) {
        const now = await this.requireSession(sessionId);
        const goal = typeof now.overrides.goal === 'string' && now.overrides.goal ? now.overrides.goal : null;
        if (!goal && (round >= (now.mode === 'chat' ? MAX_CHAT_FINISH_ROUNDS : MAX_FINISH_ROUNDS) || !(await this.finishChecked(now)))) break;
        const verdict = await this.checkGoal(now, resolved, goal, signal);
        if (signal.aborted || !verdict) break;
        if (verdict.met) {
          if (goal) await this.setGoal(sessionId, null);
          break;
        }
        if (verdict.needsPerson) break;
        const before = (await this.deps.repo.history(sessionId)).length;
        const text = goal
          ? renderNote('notes/goal-continue', { goal: escapeTags(goal), reason: escapeTags(verdict.reason) }, this.deps.promptOverrides())
          : renderNote('notes/finish-continue', { reason: escapeTags(verdict.reason) }, this.deps.promptOverrides());
        // The transcript folds the reply that ended the turn into one step with this note: only the last report stays.
        await this.addContextMessage(sessionId, { type: 'context', text, notice: { kind: 'continued', reason: verdict.reason, ...(goal ? { goal: true } : {}) } });
        result = await turn();
        const worked = (await this.deps.repo.history(sessionId)).slice(before).some((m) => m.parts.some((p) => p.type === 'tool_call'));
        idleRounds = worked ? 0 : idleRounds + 1;
        if (idleRounds >= 2) break;
      }
      if (result.stopReason === 'error') finalStatus = 'error';
      // A usage limit reached before a request: nothing was sent, so the error is a reply of its own, after the last tool results
      // (where a sub-agent's report and the person's transcript look for it).
      if (result.error?.code === LIMIT_REACHED) await this.failTurn(sessionId, result.error);
      // Errors raised after the last reply finished (the step limit, a loop) belong on that reply.
      if (result.error && result.lastAssistantId && (result.error.code === 'max_steps' || result.error.code === 'repeating')) {
        await this.deps.repo.updateMessage(result.lastAssistantId, { error: result.error });
        this.emit(sessionId, { type: 'done', messageId: result.lastAssistantId, usage: null, stopReason: 'error', error: result.error });
      }
      // The row as it is now: a title written while this turn ran counts.
      // Titles and memory are the host's: never from a guest's model, never from a shared conversation's contents.
      const titled = await this.deps.repo.getRow(sessionId);
      if (!actor.shared && !this.titling.has(sessionId) && !titled?.title) void this.generateTitle(sessionId, resolved);
      // A title made from the first message alone often misses where the conversation went: once, at the third message,
      // it is made again from the first three, unless the person named the conversation themselves.
      else if (!actor.shared && !this.titling.has(sessionId) && titled?.title && titled.overrides[AUTO_TITLE_KEY] === titled.title && !session.parentSessionId && !signal.aborted) {
        const asked = (await this.deps.repo.branch(sessionId)).messages.filter((m) => m.role === 'user' && m.kind === 'normal').length;
        if (asked === 3) void this.generateTitle(sessionId, resolved, 3);
      }
      if (!session.parentSessionId && !signal.aborted && !actor.shared) this.deps.memory?.turnEnded(session);
      // A guess at the next message is one person's composer aid: not in co-op.
      // After Code turns, a chat's task and, as ChatGPT offers a follow-up, a chat's real answer (not a greeting or a
      // one-liner: each guess is a request). It shows in the composer; Tab takes it.
      if (!session.parentSessionId && !signal.aborted && !actor.shared && result.stopReason === 'end' && !session.temporary && (session.mode === 'code' || (await this.answeredAtLength(sessionId)))) {
        void this.suggestReply(sessionId, resolved);
      }
    } catch (error) {
      finalStatus = 'error';
      if (!gone()) await this.failWithoutModel(sessionId, error);
    } finally {
      if (!gone()) {
        this.budgets.delete(sessionId);
        // A background sub-agent's question may still wait for the person.
        const asking = this.interactions.asking(sessionId);
        // A turn that ran to its end is news to anyone who isn't looking (cleared when they open the session).
        await this.setStatus(sessionId, asking ? 'waiting' : finalStatus, !asking && !signal.aborted);
        // The turn is over: the person gets their mouse and keyboard back.
        await this.releaseComputer(sessionId);
      }
    }
  }

  /**
   * Context notes for the person's message a run answers (docs/PROMPTS.md §7): what changed since the system prompt was
   * frozen, or since this branch was last told, joined into one hidden part in front of their message. The part also
   * records what it announced, so the facts aren't repeated (agent/context-notes.ts). A retry replaces the message's
   * earlier part with one computed against the branch before it, so a mode or model changed since then is told.
   */
  private async announce(session: SessionRow, run: RequestContext): Promise<void> {
    const all = await this.deps.repo.history(session.id);
    const latest = all.at(-1);
    // A hidden note of Atelier's own or a compaction summary has no note in front of it.
    if (!latest || latest.role !== 'user' || latest.kind !== 'normal') return;
    // The note is the one leading part without a notice of its own: a quoted passage or a loop's mark comes first when
    // there is no note, and must stay.
    const first = latest.parts[0];
    const told = first?.type === 'context' && !first.notice;
    const message = told ? { ...latest, parts: latest.parts.slice(1) } : latest;
    const history = [...all.slice(0, -1), message];
    const prior = { ...snapshotFacts(run.previous ?? run.snapshot), ...announcedState(history) };
    const row = await this.requireSession(session.id);
    const settings = this.deps.settings();
    const skills = ((await this.deps.extensions?.(session))?.skills ?? []).filter((s) => !s.disableModelInvocation);
    const context = this.contexts.get(session.id);
    const note = await turnNote(
      {
        mode: session.mode,
        date: this.date(session.userId),
        model: { ref: run.model.info.ref, name: run.model.info.displayName },
        // Only Code has a mode picker; Cowork keeps the mode it started with.
        permissionMode: session.mode === 'code' ? ((row.permissionMode as PermissionMode | null) ?? settings.permissions.defaultMode) : null,
        skills: skills.map((s) => ({ name: s.name, description: s.description })),
        connectors: connectorsOf(run.tools.map((t) => t.name)),
        tools: run.tools.map((t) => t.name),
        safeguards: run.snapshot.safeguardsHash,
        research: session.overrides.research === true && settings.capabilities.webSearch.enabled,
        ...(!session.parentSessionId ? await this.roster(session.id) : {}),
        ...(run.tools.some((t) => t.name === 'GenerateImage') && this.deps.images ? { imageModels: await this.deps.images.modelList(session) } : {}),
        ...(run.tools.some((t) => t.name === 'GenerateVideo') && this.deps.videos ? { videoModels: await this.deps.videos.modelList(session) } : {}),
        ...(run.tools.some((t) => t.name === 'GenerateAudio') && this.deps.audio ? { audioModels: await this.deps.audio.modelList(session) } : {}),
        contextFill: context ? context.used / context.limit : 0,
        ...(session.mode === 'code' && this.deps.gitSnapshot ? { gitSnapshot: () => this.deps.gitSnapshot!(session) } : {}),
        todos: row.todos as Todo[],
        // As this run works: a session whose Ultracode the mode or admin clamps away hears it is off, or nothing.
        ultracode: { on: run.ultracode, limits: ULTRACODE_LIMITS },
        // What a level asks of a model whose own setting can't express it (no thinking switch above High, no levels).
        effort: effortGuidance(session.effort as Effort | null, run.model.info, session.mode, this.effortOptions(session)),
        ...(!session.parentSessionId ? { terminal: this.apps.get(session.id) === 'cli' } : {}),
      },
      prior,
      history,
      this.deps.promptOverrides(),
    );
    if (!note && !told) return;
    const parts: Part[] = [...(note ? [{ type: 'context' as const, text: note.text, ...(Object.keys(note.state).length ? { state: note.state } : {}) }] : []), ...message.parts];
    await this.deps.repo.updateMessage(message.id, { parts });
    this.emit(session.id, { type: 'message', message: { ...message, parts } });
  }

  /**
   * Co-op: who is in the session, for the turn note that tells the model when it changes (prompts/notes/coop.md). Kept
   * in the conversation, not the system prompt, so the prompt's cache survives people coming and going.
   */
  private async roster(sessionId: string): Promise<{ coop?: { roster: string; people: string; host: string } }> {
    if (!this.actors.get(sessionId)?.shared) return {};
    const people = await this.deps.coop!.list(sessionId);
    const host = people.find((p) => p.role === 'host')?.name ?? 'The host';
    const names = people.map((p) => escapeTags(p.role === 'host' ? `${p.name} (host)` : p.role === 'viewer' ? `${p.name} (watching)` : p.name)).join(', ');
    return { coop: { roster: people.map((p) => `${p.id}|${p.name}|${p.role}`).join(','), people: names, host: escapeTags(host) } };
  }

  /** Today where the person is. */
  private date(userId: string | null): { iso: string; long: string } {
    return localDate(this.deps.now?.() ?? new Date(), this.timeZone(userId));
  }

  private timeZone(userId: string | null): string {
    return this.deps.timeZone ?? this.deps.timeZoneOf?.(userId) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  /**
   * `ref` for the session's owner. A model an admin hid since the session chose it isn't theirs to use any more, but the
   * session must not break for that: it moves to the mode's default (else the first model on offer), says so in the
   * conversation (`notes` collects the text for the caller to add, else it is added now), and keeps the new model.
   * Without another model the refusal stands.
   */
  private async resolveSessionModel(session: SessionRow, ref: string, notes?: string[], userId: string | null = session.userId): Promise<ResolvedModel> {
    try {
      return await this.deps.models.resolve(ref, userId);
    } catch (error) {
      if (!(error instanceof ModelHiddenError)) throw error;
      const fallback = await firstUsableModel(this.deps.models, [this.defaultModel(session), await this.deps.models.firstAvailable()], session.userId);
      if (!fallback) throw error;
      this.deps.sessionChanged(await this.deps.repo.update(session.id, { model: fallback.info.ref }));
      const note = `The model "${ref}" is no longer available to you, so this conversation continues on ${fallback.info.displayName} (${fallback.info.ref}). Choose another model in the model menu if you prefer.`;
      // A run's note is added once its turn note is (the turn note goes in front of the person's message only while that is the last one).
      if (notes) notes.push(note);
      else await this.addContextMessage(session.id, note);
      return fallback;
    }
  }

  /** Co-op: the host's participant id for a shared session's root; null for a session nobody shares. */
  private async hostParticipantId(sessionId: string): Promise<string | null> {
    const root = this.deps.coop ? await this.deps.coop.rootOf(sessionId) : sessionId;
    const row = await this.deps.repo.getRow(root);
    return row?.userId ? accountParticipant(row.userId) : null;
  }

  /**
   * What the person asked for in their own words, for computer use: in Bypass any app is allowed, and an app they named in
   * their recent messages needs no card. A co-op guest's turn gets neither: a guest's words don't open the host's apps.
   */
  private async computerWanted(sessionId: string): Promise<{ all: boolean; said: string }> {
    const session = await this.requireSession(sessionId);
    const asker = askerOf(session);
    const actor = this.actors.get(session.id) ?? this.actors.get(asker);
    const guest = (!!actor?.shared && !!actor.participant && actor.participant.role !== 'host') || this.guestJoined.has(asker) || this.guestJoined.has(session.id) || this.guestAgents.has(session.id);
    if (guest) return { all: false, said: '' };
    const main = isSideChat(session) ? await this.deps.repo.getRow(session.parentSessionId!) : undefined;
    const ctx = await this.deps.permissionContext?.(main ?? session);
    const hostId = actor?.shared ? await this.hostParticipantId(session.id) : null;
    const said = (await this.deps.repo.history(asker))
      .filter((m) => m.role === 'user' && m.kind === 'normal' && (!m.author || m.author === hostId))
      .slice(-COMPUTER_SAID_MESSAGES)
      .map((m) => messageText(m.parts))
      .join('\n');
    return { all: ctx?.mode === 'bypassPermissions', said };
  }

  /**
   * For whom a turn is (coop-turns.ts): outside co-op, the session's own person. In co-op, whoever a Retry or Continue
   * named, else the participant a sub-agent or side chat was started for, else the author of the person's message that
   * opened the turn (the host's when it has none).
   */
  private async turnActor(session: SessionRow): Promise<TurnActor> {
    const coop = this.deps.coop;
    if (!coop || !(await coop.isShared(session.id))) return soloActor(session.userId);
    const root = await coop.rootOf(session.id);
    const rootRow = root === session.id ? session : await this.deps.repo.getRow(root);
    const hostUserId = rootRow?.userId ?? session.userId;
    const hostId = hostUserId ? accountParticipant(hostUserId) : null;
    const forced = this.forcedActors.get(session.id);
    this.forcedActors.delete(session.id);
    let id: string | null = forced?.id ?? (typeof session.overrides.coopActor === 'string' ? session.overrides.coopActor : null);
    let answerWith = forced?.answerWith;
    if (!id) {
      const history = await this.deps.repo.history(session.id);
      const opened = [...history].reverse().find((m) => m.role === 'user' && m.kind === 'normal');
      id = opened?.author ?? hostId;
      answerWith = opened?.answerWith;
    }
    const participant = id ? await coop.participant(root, id) : null;
    // Someone who left since (or a message without an author): the host's turn.
    const who = participant ?? (hostId ? await coop.participant(root, hostId) : null);
    if (!who) return soloActor(session.userId);
    const settings = await coop.settings(root);
    // A model asked for by name that they may no longer use (the host stopped sharing) answers as they usually would.
    const asked = answerWith && participant && !answerWithProblem(answerWith, who, settings) ? { ...who, answerWith } : who;
    const actor = actorFor(hostUserId, asked);
    // A guest's own models read what the session reads: only where the host agreed to it.
    const own = who.role !== 'host' && (parseAnswerWith(asked.answerWith)?.source ?? who.models) === 'own';
    return own && !settings.allowGuestModels ? { ...actor, problem: `${who.name} answers with their own models, but the host hasn’t agreed to send this session to guests’ own models.` } : actor;
  }

  /**
   * Co-op: who wrote what, for the `<sender>` tags (a message without an author is the host's, under ''); undefined for a
   * session nobody shares. Everyone who ever took part, so a message from someone who left still names them.
   */
  private async senders(sessionId: string): Promise<Map<string, { name: string; host: boolean }> | undefined> {
    if (!this.actors.get(sessionId)?.shared) return undefined;
    const coop = this.deps.coop!;
    const map = new Map<string, { name: string; host: boolean }>();
    for (const p of await coop.list(sessionId)) map.set(p.id, { name: p.name, host: p.role === 'host' });
    const host = [...map.entries()].find(([, v]) => v.host);
    if (host) map.set('', host[1]);
    return map;
  }


  /** The model a session runs on: its own, else the mode's default, else the first one available. */
  private async modelRef(session: SessionRow): Promise<string | undefined> {
    // A side chat answers with the main session's model as it is now.
    const main = isSideChat(session) ? await this.deps.repo.getRow(session.parentSessionId!) : undefined;
    if (main) return this.modelRef(main);
    return session.model ?? this.defaultModel(session) ?? (await this.deps.models.firstAvailable());
  }

  /**
   * The level a session's requests use: as much of its own as the model, the mode and the admin allow (protocol
   * `effectiveEffort`). Ultracode only at the top: where it isn't allowed, a session that chose it runs at Extra.
   */
  private resolveEffort(session: SessionRow, info: ModelInfo): Effort | null {
    return effectiveEffort(session.effort as Effort | null, info, session.mode, this.effortOptions(session));
  }

  /** Ultracode only at the top, while the admin allows it. */
  private effortOptions(session: SessionRow): EffortOptions {
    return { ultracode: this.deps.settings().ultracode.enabled && !session.parentSessionId, thinking: session.overrides.thinking !== false };
  }

  /** Answers the permission prompt, question or connector request a run is waiting on; false when it is no longer waiting for that one. */
  /**
   * Co-op: whether `by` may answer this question. Each has an approver, whoever owns what is at risk: the host for their
   * folder, terminal and computer, a guest for their own connectors. A guest the host trusts may answer the host's.
   */
  async mayRespond(sessionId: string, interactionId: string, by: TurnParticipant): Promise<boolean> {
    const pending = this.interactions.pendingOf(sessionId, interactionId);
    if (!pending) return true; // Already answered: respond() says so.
    const approver = pending.approver ?? (await this.hostParticipantId(sessionId));
    if (approver === by.id) return true;
    return by.trusted && by.role !== 'viewer' && approver === (await this.hostParticipantId(sessionId));
  }

  /** Co-op: the participant who may answer the question open in this session now (the host when it names nobody); null when none is. */
  async waitingFor(sessionId: string): Promise<string | null> {
    const approver = this.interactions.openApprover(sessionId);
    if (approver === undefined) return null;
    return approver ?? (await this.hostParticipantId(sessionId));
  }

  /**
   * Co-op: someone left or was removed. Their turn stops, their waiting messages go, their open questions are denied,
   * and the background work started for them ends.
   */
  async forgetParticipant(sessionId: string, participantId: string): Promise<void> {
    // What they allowed for the rest of the session goes with them: coming back, they start from nothing.
    for (const rules of [this.sessionRules, this.folderRules]) for (const key of [...rules.keys()]) if (key.endsWith(`\n${participantId}`)) rules.delete(key);
    const waiting = this.outboxes.get(sessionId) ?? [];
    if (waiting.some((m) => m.author === participantId)) this.setOutbox(sessionId, waiting.filter((m) => m.author !== participantId));
    this.interactions.denyFor(sessionId, participantId);
    const actor = this.actors.get(sessionId);
    if (actor?.participant?.id === participantId) this.runs.get(sessionId)?.controller.abort();
    for (const [childId] of this.backgroundAgents.get(sessionId) ?? []) {
      const child = await this.deps.repo.getRow(childId);
      if (child?.overrides.coopActor === participantId) this.agentStops.get(childId)?.abort();
    }
  }

  respond(sessionId: string, interactionId: string, answer: PermissionAnswer | QuestionAnswer | ElicitationAnswer, by?: TurnParticipant | null): boolean {
    // A guest answering for the host (trusted) approves for this session at most: the host's own rules are theirs to set.
    if (by && by.role !== 'host' && 'behavior' in answer && (answer.remember === 'always' || answer.remember === 'project')) answer = { ...answer, remember: 'session' };
    const kind = this.interactions.kindOf(sessionId, interactionId);
    // A permission prompt only takes a permission answer: anything else must not read as approval.
    const fits = kind === 'permission' ? 'behavior' in answer : kind === 'question' ? 'answers' in answer : kind === 'elicitation' ? 'action' in answer : false;
    return fits && this.interactions.respond(sessionId, interactionId, answer);
  }

  /** An MCP server's request during a tool call, asked where the person is looking (a sub-agent's parent). */
  async elicit(sessionId: string, request: ElicitationRequest, signal: AbortSignal): Promise<ElicitationAnswer> {
    const session = await this.requireSession(sessionId);
    return this.interactions.ask<ElicitationAnswer>(askerOf(session), 'elicitation', request, signal, { action: 'cancel' });
  }

  /**
   * The permission pipeline (ARCHITECTURE §8): deny rules always win; then PreToolUse hooks may deny, ask,
   * allow or rewrite the input; otherwise rules and mode decide, or the person does.
   */
  private async authorize(session: SessionRow, call: ToolCallPart, tool: Tool, offered: ReadonlySet<string>, signal: AbortSignal, messageId: string): Promise<{ allow: true; input?: unknown } | { allow: false; message: string }> {
    const seen: { ctx?: PermissionContext } = {};
    const result = await this.decideAccess(session, call, tool, offered, signal, seen, messageId);
    // An allowed call on a file elsewhere on the machine: the runner has to be told it may go there. That includes the
    // folders the admin allowed besides the workspace (the rest of `roots`): the permission engine treats them as inside,
    // but the runner knows only the workspace's own folder until it is told.
    if (result.allow && seen.ctx && REACH_TOOLS.has(call.name) && this.deps.reach) {
      const outside = outsideRoots({ name: call.name, input: ((result.input ?? call.input) ?? {}) as Record<string, unknown> }, { ...seen.ctx, roots: seen.ctx.roots.slice(0, 1) });
      if (outside) await this.deps.reach(session, outside).catch(() => undefined);
    }
    return result;
  }

  private async decideAccess(
    session: SessionRow,
    call: ToolCallPart,
    tool: Tool,
    offered: ReadonlySet<string>,
    signal: AbortSignal,
    seen: { ctx?: PermissionContext },
    messageId: string,
  ): Promise<{ allow: true; input?: unknown } | { allow: false; message: string }> {
    // Co-op: a guest's own connector, lent to their turns, asks them about every call, whatever the mode or rules here
    // (their computer runs only the calls they allowed: coop/gateway.ts). Nobody else's turn uses it.
    if (parseLentToolName(call.name)) {
      const asker = askerOf(session);
      const actor = this.actors.get(session.id) ?? this.actors.get(asker);
      const owner = actor?.participant && lentToolOf(call.name, actor.participant.id) ? actor.participant : null;
      if (!owner) return { allow: false, message: 'Only its owner’s turns can use a guest’s connector.' };
      const request: PermissionRequest = { callId: call.id, toolName: call.name, input: call.input, reason: `${owner.name}’s own connector: they approve each call.`, suggestedRule: '' };
      const answer = await this.interactions.ask<PermissionAnswer>(asker, 'permission', request, signal, { behavior: 'deny', message: 'The response was stopped.' }, { approver: owner.id, timeoutMs: COOP_QUESTION_TIMEOUT_MS });
      return answer.behavior === 'allow' ? { allow: true } : { allow: false, message: answer.message ? `They declined and said: ${answer.message}` : 'They declined this connector call. Do not retry it unchanged.' };
    }
    // The current row: the mode can change mid-run (plan approval, the mode picker).
    const current = await this.requireSession(session.id);
    // A side chat follows its main session's mode and rules, and asks in its own pane.
    const main = isSideChat(current) ? await this.deps.repo.getRow(current.parentSessionId!) : undefined;
    const ctx = await this.deps.permissionContext?.(main ?? current);
    if (!ctx) return { allow: true };
    seen.ctx = ctx;
    // A sub-agent's questions appear in its parent's transcript, where the person is looking.
    const asker = askerOf(session);
    // Co-op: a guest's turn acts on the host's computer without the host's trust. Their standing allow rules and Bypass
    // don't apply; Auto mode's reviewer checks their actions for the host (or the host approves each, as they chose:
    // coop-turns.ts guestMode), and what reaches beyond the folder asks the host (permissions/engine.ts `guest`).
    const actor = this.actors.get(session.id) ?? this.actors.get(asker);
    // A guest's message that joined someone else's turn makes the rest of it a guest's turn too: it never runs on the
    // host's standing rules or mode.
    const guest = (!!actor?.shared && !!actor.participant && actor.participant.role !== 'host') || this.guestJoined.has(asker) || this.guestJoined.has(session.id) || this.guestAgents.has(session.id);
    const hostId = actor?.shared ? await this.hostParticipantId(session.id) : null;
    // What is allowed for the rest of a session is kept per person in co-op: one person's yes isn't another's.
    const key = (id: string) => (actor?.shared && actor.participant ? `${id}\n${actor.participant.id}` : id);
    const subject = { name: call.name, input: (call.input ?? {}) as Record<string, unknown> };
    const target = connectorOrNone(call.name) ? null : outsideRoots(subject, ctx);
    const folders = target && credentialPath(target) ? [] : [...(this.folderRules.get(key(asker)) ?? []), ...(main ? (this.folderRules.get(key(main.id)) ?? []) : [])];
    const standing = guest ? [] : ctx.rules.allow;
    const rules = { ...ctx.rules, allow: [...standing, ...(this.sessionRules.get(key(asker)) ?? []), ...(main ? (this.sessionRules.get(key(main.id)) ?? []) : []), ...folders] };
    const coopSettings = guest && this.deps.coop ? await this.deps.coop.settings(await this.deps.coop.rootOf(session.id)).catch(() => null) : null;
    const judge: PermissionContext = {
      ...ctx,
      ...(guest ? { mode: guestMode(ctx.mode, coopSettings?.guestActions ?? 'ask'), guest: true } : {}),
      rules,
      isReadOnly: (name) => (name === tool.name && tool.readOnly) || ctx.isReadOnly(name),
      offers: (name) => offered.has(name),
    };
    const screen = await this.screenFor(current, judge.mode, call.name);
    if (screen) judge.screen = screen;
    // A chat's sandbox runs under its fixed rules: Bash and Read in a plain chat, every code tool in a merged one that has no
    // folder of its own (yet). A merged chat given a folder goes through the permission mode, as Cowork does.
    const sandboxed = current.mode === 'chat' && (this.unified(current) ? SANDBOX_CODE_TOOLS.has(call.name) && (await this.inSandbox(current)) : SANDBOX_TOOLS.has(call.name));
    const decision = sandboxed ? await this.sandboxDecision(current, subject) : decide(subject, judge);
    if (decision.behavior === 'deny') return { allow: false, message: refusal(decision) };

    const hooks = await this.deps.hooks?.(current);
    const pre = hooks ? await this.runHooks(current, hooks, 'PreToolUse', { tool_name: call.name, tool_input: call.input }, signal, call.name) : null;
    if (signal.aborted) return { allow: false, message: 'The response was stopped.' };
    if (pre?.block) return { allow: false, message: `A PreToolUse hook blocked this call: ${pre.block}` };
    const input = pre?.updatedInput;
    // What runs is the hook's rewrite, so the rules judge that.
    const final = input ? { name: call.name, input } : subject;
    const verdict = input ? decide(final, judge) : decision;
    if (verdict.behavior === 'deny') return { allow: false, message: refusal(verdict) };
    // A hook's "allow" skips the prompt, except for dangerous commands, which the person approves one at a time, and for a
    // call an ask rule holds back: the rule is the person's own word that this asks, in every mode.
    const askRule = verdict.behavior === 'ask' && verdict.rule !== undefined;
    if (!verdict.warning && ((pre?.permission === 'allow' && !askRule) || (pre?.permission !== 'ask' && verdict.behavior === 'allow'))) return { allow: true, ...(input ? { input } : {}) };
    // Auto mode: the reviewing model answers in the person's place; when it can't, the person is asked after all.
    let reason = verdict.reason;
    // A call that takes the screen (a whole-screen look, Full control): once let through, the turn's later looks aren't reviewed.
    const takes = judge.screen === 'whole' || takesScreen(final, judge) !== null;
    // The call comes back to a way Auto mode redirected, in a later reply (where the agent can say why): not reviewed
    // again, the person decides. In the reply that was redirected, the next call is reviewed like any other.
    const way = verdict.behavior === 'review' && pre?.permission !== 'ask' ? redirectKey(final) : null;
    const prior = way !== null ? this.redirects.get(session.id)?.get(way) : undefined;
    const insisted = prior && prior.messageId !== messageId ? prior : undefined;
    if (insisted) {
      reason = `Auto mode suggested another way${insisted.way ? `: ${insisted.way}` : '.'} The assistant asks to do it this way instead.${detail(verdict.reason)}`;
    } else if (verdict.behavior === 'review' && pre?.permission !== 'ask') {
      const review = await this.autoReview(current, asker, final, verdict, ctx.cwd, signal, guest ? await this.guestReview(session, actor) : null);
      if (review.behavior === 'allow') {
        if (takes) this.screenTaken.add(session.id);
        return { allow: true, ...(input ? { input } : {}) };
      }
      if (review.behavior === 'deny') return { allow: false, message: review.message };
      if (review.behavior === 'redirect') {
        const ways = this.redirects.get(session.id) ?? new Map<string, { way: string; messageId: string }>();
        this.redirects.set(session.id, ways.set(way!, { way: review.way, messageId }));
        return { allow: false, message: redirectMessage(review.way) };
      }
      reason = review.reason;
    }

    const position = call.name === 'Edit' ? await this.editPosition(current, final.input, signal) : null;
    const request: PermissionRequest = {
      callId: call.id,
      toolName: call.name,
      input: final.input,
      reason: pre?.permission === 'ask' ? 'A PreToolUse hook asks for your approval.' : reason,
      ...(verdict.warning ? { warning: verdict.warning } : {}),
      suggestedRule: suggestRule(final, ctx),
      ...(session.parentSessionId && !main ? { agent: current.title } : {}),
      ...(position ? { position } : {}),
    };
    // Co-op: the host answers for their folder, terminal and computer (a guest they trust may too), and an unanswered
    // question is denied after a while rather than holding everyone up.
    const answer = await this.interactions.ask<PermissionAnswer>(asker, 'permission', request, signal, { behavior: 'deny', message: 'The response was stopped.' }, hostId ? { approver: hostId, timeoutMs: COOP_QUESTION_TIMEOUT_MS } : {});
    if (answer.behavior === 'deny') {
      return { allow: false, message: answer.message ? `The person declined and said: ${answer.message}` : 'The person declined this action. Do not retry it unchanged; ask them or take another approach.' };
    }
    if (!guest && !hostId) this.allowedByPerson.set(asker, [...(this.allowedByPerson.get(asker) ?? []), allowedAction(final)].slice(-20));
    // Approving resumes Auto mode after it paused.
    this.autoBlocks.delete(asker);
    if (takes) this.screenTaken.add(session.id);
    // The person allowed the way Auto mode redirected: its next call goes to the review again. (Declined, it stays theirs.)
    if (insisted) this.redirects.get(session.id)?.delete(way!);
    // Dangerous commands are approved one call at a time.
    if (verdict.warning) return { allow: true, ...(input ? { input } : {}) };
    // Looking at a folder elsewhere on the machine is approved once for the folder, not once per file: moving or reading a
    // whole project would otherwise ask more than the same work inside the workspace does. Writes stay per call, and
    // credentials and private data never ride along.
    const looked = !answer.remember && LOOKS.has(call.name) ? outsideRoots({ name: call.name, input: (final.input ?? {}) as Record<string, unknown> }, ctx) : null;
    if (looked && !credentialPath(looked)) {
      this.folderRules.set(key(asker), [...(this.folderRules.get(key(asker)) ?? []), request.suggestedRule]);
      return { allow: true, ...(input ? { input } : {}) };
    }
    if (!answer.remember) return { allow: true, ...(input ? { input } : {}) };
    // Every scope covers the rest of this session at once (project files are re-read only every few seconds).
    this.sessionRules.set(key(asker), [...(this.sessionRules.get(key(asker)) ?? []), request.suggestedRule]);
    // Co-op: what lasts beyond this session (the host's own rules, the project's) only for the host's own turns.
    if (guest) return { allow: true, ...(input ? { input } : {}) };
    if (answer.remember === 'project') await this.deps.rememberProjectRule?.(session, request.suggestedRule);
    if (answer.remember === 'always' && session.userId) await this.deps.rememberRule?.(session.userId, request.suggestedRule);
    return { allow: true, ...(input ? { input } : {}) };
  }

  /**
   * Where a pending Edit lands, for the card's line numbers. A slow or unreachable host only costs the numbers: the
   * person is asked after POSITION_WAIT_MS whatever the runner says, and a file outside the workspace stays unread
   * until they allow it (the runner's roots aren't widened for a card).
   */
  private async editPosition(session: SessionRow, input: unknown, signal: AbortSignal): Promise<PermissionRequest['position'] | null> {
    const wait = AbortSignal.any([signal, AbortSignal.timeout(POSITION_WAIT_MS)]);
    const lookup = async () => {
      const workspace = await this.deps.workspace?.(session);
      return workspace ? editPosition(workspace.runner, input, wait) : null;
    };
    const late = new Promise<null>((resolve) => wait.addEventListener('abort', () => resolve(null), { once: true }));
    return Promise.race([lookup().catch(() => null), late]);
  }

  /** The file behind the permission card open in a session; null when nothing with that id is waiting there. */
  async changePreview(sessionId: string, interactionId: string): Promise<ChangePreview | null> {
    if (this.interactions.kindOf(sessionId, interactionId) !== 'permission') return null;
    const request = this.interactions.payloadOf(sessionId, interactionId) as PermissionRequest;
    if (!CHANGE_TOOLS.has(request.toolName)) return { state: 'unreadable', rows: [] };
    // A sub-agent asks in its parent's session and shares its folder.
    const workspace = await this.deps.workspace?.(await this.requireSession(sessionId)).catch(() => null);
    return workspace ? changePreview(workspace.runner, { name: request.toolName, input: request.input }) : { state: 'unreadable', rows: [] };
  }

  /** An Edit this session made, in its file as it is now; null when `callId` isn't an Edit of this session's that went through. */
  async editPreview(sessionId: string, callId: string): Promise<ChangePreview | null> {
    const session = await this.requireSession(sessionId);
    let call: ToolCallPart | undefined;
    let result: ToolResultPart | undefined;
    for (const message of await this.deps.repo.history(sessionId)) {
      for (const part of message.parts) {
        if (part.type === 'tool_call' && part.id === callId) call = part;
        else if (part.type === 'tool_result' && part.callId === callId) result = part;
      }
    }
    if (call?.name !== 'Edit' || !result || result.isError) return null;
    // A sub-agent works in its parent's folder.
    const workspace = await this.deps.workspace?.(session).catch(() => null);
    return workspace ? editedPreview(workspace.runner, call.input, result.edit) : { state: 'unreadable', rows: [] };
  }

  /**
   * Auto mode: what a Screenshot or ComputerAction would take in on the session's computer now (`PermissionContext.screen`),
   * asked of the computer until the turn was let take the screen. Null otherwise, and when the computer doesn't answer:
   * the call then fails by itself.
   */
  private async screenFor(session: SessionRow, mode: PermissionMode, tool: string): Promise<'whole' | 'window' | null> {
    if ((mode !== 'auto' && mode !== 'planAuto') || (tool !== 'Screenshot' && tool !== 'ComputerAction') || !this.deps.computer || this.screenTaken.has(session.id)) return null;
    const state = await this.deps.computer.call(session, 'access.state', {}).catch(() => null);
    if (!state) return null;
    // As the computer decides (apps/desktop/src/computer/controller.ts): one app's window only in the background, without the mouse and keyboard.
    return state.mode === 'full' || state.control || !state.background ? 'whole' : 'window';
  }

  /**
   * Auto mode's review of one call, by the acting session's own model (no swap on a one-model server), ahead of the
   * queue. After too many blocks, or when the model can't answer, the person decides.
   */
  private async autoReview(
    session: SessionRow,
    asker: string,
    call: { name: string; input: unknown },
    decision: Decision,
    cwd: string | null,
    signal: AbortSignal,
    guest: GuestReview | null = null,
  ): Promise<{ behavior: 'allow' } | { behavior: 'deny'; message: string } | { behavior: 'ask'; reason: string } | { behavior: 'redirect'; way: string }> {
    const blocks = this.autoBlocks.get(asker) ?? { row: 0, total: 0 };
    if (blocks.row >= BLOCKS_IN_A_ROW || blocks.total >= BLOCKS_TOTAL) {
      return { behavior: 'ask', reason: `Auto mode paused after ${blocks.row >= BLOCKS_IN_A_ROW ? `${blocks.row} blocked actions in a row` : `${blocks.total} blocked actions`}, so you decide until you allow one.${blocks.last ? ` The last one was blocked because: ${sentence(blocks.last)}` : ''}${detail(decision.reason)}` };
    }
    // The decision model's quick check (ARCHITECTURE §28): on a host's turn only; a guest's action always goes to the reviewer.
    const quick = guest ? null : await this.quickCheck(session, asker, call, decision, cwd, signal);
    if (quick?.approved) {
      this.autoBlocks.set(asker, { ...blocks, row: 0 });
      return { behavior: 'allow' };
    }
    let reply: string;
    try {
      const top = await this.requireSession(asker);
      // The session's model, or the one its turns run with when it names none (the default).
      const ref = session.model ?? top.model ?? (await this.modelRef(top));
      if (!ref) throw new Error('no model');
      // A guest's action is checked by the host's own model: never one that runs on a guest's computer.
      if (guest && parsePeerModelRef(ref)) return { behavior: 'ask', reason: `Auto mode checks guests’ actions with the host’s own model, and this session’s is a guest’s.${detail(decision.reason)}` };
      const model = await this.deps.models.resolve(ref, session.userId);
      const conversation = (await this.deps.repo.branch(asker)).messages;
      const agent = session.id === asker ? undefined : (await this.deps.repo.branch(session.id)).messages;
      const overrides = this.deps.promptOverrides();
      const system = render(template('auto-mode', overrides), { leniency: reviewLeniency(model.adapter.type) });
      reply = await collectText(model, {
        // A guest's turn: the reviewer judges for the host, and knows whose words are whose.
        system: [{ text: guest ? `${system}\n${render(template('auto-mode-coop', overrides), { host: escapeTags(guest.host), guest: escapeTags(guest.guest) })}` : system }],
        user: reviewInput({ conversation, agent, call, reason: decision.reason, cwd, ...(guest ? { authors: guest.authors } : { allowed: this.allowedByPerson.get(asker) }) }),
        maxOutputTokens: 400,
        signal: AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]),
        queue: { priority: 'urgent', timeoutMs: 90_000 },
        // A review belongs to a turn that was let through, so it isn't held back; it counts toward the person's limits.
        onUsage: (usage) => this.deps.recordUsage({ model: model.info, sessionId: session.id, userId: session.userId, mode: session.mode, usage }),
      });
    } catch (error) {
      if (signal.aborted) return { behavior: 'deny', message: 'The response was stopped.' };
      return { behavior: 'ask', reason: `Auto mode couldn't check this action (${error instanceof Error ? error.message : String(error)}).${detail(decision.reason)}` };
    }
    const verdict = parseVerdict(reply);
    if (!verdict) return { behavior: 'ask', reason: `Auto mode couldn't read its reviewer's answer.${detail(decision.reason)}` };
    // How the quick check did against the reviewer: the numbers an admin decides by whether it may approve on its own.
    if (quick)
      void quick.result.then((result) => {
        if (result) this.deps.decisions?.service.compared({ wouldAllow: quickAllows(result), reviewerAllowed: verdict.decision === 'allow', reviewerVerdict: `${verdict.decision.toUpperCase()}${'reason' in verdict && verdict.reason ? `: ${verdict.reason}` : ''}`, tool: call.name, summary: actionSummary(call), ms: result.ms });
      });
    if (verdict.decision === 'allow') {
      this.autoBlocks.set(asker, { ...blocks, row: 0 });
      return { behavior: 'allow' };
    }
    // Probably wanted but not settled by the person's messages: they decide, and it isn't held against the agent.
    if (verdict.decision === 'ask') return { behavior: 'ask', reason: `Auto mode wants your OK${verdict.reason ? `: ${verdict.reason}` : '.'}${detail(decision.reason)}` };
    // Fine for the task but needlessly intrusive: the agent is pointed to the other way, and it isn't held against it either.
    if (verdict.decision === 'redirect') return { behavior: 'redirect', way: sentence(verdict.reason) };
    this.autoBlocks.set(asker, { row: blocks.row + 1, total: blocks.total + 1, last: verdict.reason });
    return {
      behavior: 'deny',
      // A block mustn't quietly shrink the task: when the work needs this, the person is asked now, not told at the end.
      message: `Auto mode blocked this action: ${verdict.reason} Don't reach the same result another way. Take a safer approach; if the task can't be done without it, ask the person now (AskUser where you have it) whether to allow it and why, and keep working on the rest.`,
    };
  }

  /**
   * Co-op: what Auto mode's reviewer is told about a guest's turn: whose session it is, whose turn, and who wrote each
   * message (a message without an author is the host's).
   */
  private async guestReview(session: SessionRow, actor: TurnActor | undefined): Promise<GuestReview | null> {
    const coop = this.deps.coop;
    if (!coop) return null;
    const people = await coop.list(await coop.rootOf(session.id)).catch(() => [] as Participant[]);
    const host = people.find((p) => p.role === 'host');
    const names = new Map(people.map((p) => [p.id, p.name]));
    const guest = actor?.participant && actor.participant.role !== 'host' ? actor.participant.name : 'a guest, whose message joined this turn';
    return {
      host: host?.name ?? 'the host',
      guest,
      authors: (m) => (!m.author || m.author === host?.id ? { name: host?.name ?? 'the host', host: true } : { name: names.get(m.author) ?? 'someone who left', host: false }),
    };
  }

  /**
   * Auto mode's quick check by the decision model, when the admin turned it on: in `approve` it waits for the answer
   * (a few seconds at most) and lets a sure "fine" run without the reviewer; in `compare` it only starts it, and the
   * answer is set against the reviewer's later. Null when there's no check.
   */
  private async quickCheck(session: SessionRow, asker: string, call: { name: string; input: unknown }, decision: Decision, cwd: string | null, signal: AbortSignal): Promise<{ approved: boolean; result: Promise<DecideResult | null> } | null> {
    const d = this.deps.decisions;
    const mode = d?.uses().autoMode ?? 'off';
    if (!d || mode === 'off' || !d.service.ready) return null;
    const conversation = (await this.deps.repo.branch(asker)).messages;
    const agent = session.id === asker ? undefined : (await this.deps.repo.branch(session.id)).messages;
    const state = reviewInput({ conversation, agent, call, reason: decision.reason, cwd });
    // Approving waits for it, so a model that has to load first isn't waited for long; comparing waits for nobody.
    const result = d.service.ask(state, AUTO_CHECK_QUESTIONS, { purpose: 'Auto mode', priority: 'urgent', timeoutMs: mode === 'approve' ? QUICK_CHECK_MS : 30_000, signal });
    if (mode !== 'approve') return { approved: false, result };
    const answer = await result;
    if (!quickAllows(answer)) return { approved: false, result };
    d.service.approvedOne(answer!.ms);
    return { approved: true, result };
  }

  /** Whether the last reply ends on a lead-in, a line ending in a colon, with nothing after it (no call, no block). */
  private async endsOnLeadIn(sessionId: string): Promise<boolean> {
    const { messages } = await this.deps.repo.branch(sessionId);
    const last = messages.at(-1);
    const part = last?.role === 'assistant' ? last.parts.findLast((p) => p.type === 'text' || p.type === 'tool_call') : undefined;
    if (part?.type !== 'text' || !endsOnLeadIn(part.text)) return false;
    // A reply that already drew it this turn and then talks about it ("Here's how it looks") is done.
    const asked = messages.findLastIndex((m) => m.role === 'user' && m.kind !== 'context');
    return !messages.slice(asked + 1).some((m) => m.parts.some((p) => p.type === 'tool_call' && (p.name === 'inline_visual' || p.name === 'Show' || p.name === 'artifact')));
  }

  async lastReply(sessionId: string): Promise<string> {
    const { messages } = await this.deps.repo.branch(sessionId);
    const last = messages.findLast((m) => m.role === 'assistant');
    return last?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('').trim() ?? '';
  }

  /** Whether the turn's last reply ends by asking the person something: then the turn waits for them. */
  private async endsAsking(sessionId: string): Promise<boolean> {
    const text = await this.lastReply(sessionId);
    const asks = asksBack(text);
    const d = this.deps.decisions;
    // The decision model reads it as a person would: "Shall I go on with the migration, or stop here." asks too.
    if (text && d?.uses().helpers && d.service.ready) {
      const result = await d.service.ask(text.slice(-2000), [ENDS_ASKING], { purpose: 'whether the reply asks something', priority: 'background', timeoutMs: 8_000 });
      const answer = result?.answers[0];
      if (answer?.type === 'yesno') return answer.probability >= 0.5;
    }
    return asks;
  }

  /** After each tool call: PostToolUse hook feedback and context, and a nudge when the task list has gone stale. */
  private async afterTool(session: SessionRow, hooks: SessionHooks | null, call: ToolCallPart, output: ToolOutput, signal: AbortSignal, looked?: LookUps): Promise<ToolOutput> {
    const notes: string[] = [];
    if (hooks) {
      const response = output.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
      const post = await this.runHooks(session, hooks, 'PostToolUse', { tool_name: call.name, tool_input: call.input, tool_response: response }, signal, call.name);
      notes.push(...[post.block && `PostToolUse hook feedback: ${post.block}`, post.context].filter((n): n is string => !!n).map(escapeTags));
    }
    const navigator = output.isError ? null : await this.navigatorNote(session, call, signal).catch(() => null);
    if (navigator) notes.push(navigator);
    if (looked && !session.parentSessionId) {
      const shape = output.isError && call.name === 'inline_visual' ? null : answerShapeNote(looked, call.name, this.deps.promptOverrides());
      // Calls of one step can end in any order; the visual's note is the stricter one and stays.
      if (shape && !(looked.note && call.name !== 'inline_visual')) looked.note = shape;
    }
    const updates = [output.isError ? null : await this.nestedInstructions(session, call), await this.todoNudge(session, call)].filter((n): n is string => !!n);
    if (updates.length) notes.push(`<context-update>\n${updates.join('\n\n')}\n</context-update>`);
    return notes.length ? { ...output, content: [...output.content, { type: 'text', text: notes.join('\n') }] } : output;
  }

  /**
   * Co-op: when someone is the navigator, their model looks over each edit made in someone else's turn and answers OK or
   * a short concern, which joins the edit's result (prompts/coop-navigator.md). Their model, their cost: their share of
   * the host's models, or their own. Never in their own turns, and nothing when it fails or takes too long.
   */
  private async navigatorNote(session: SessionRow, call: ToolCallPart, signal: AbortSignal): Promise<string | null> {
    if (!NAVIGATED_TOOLS.has(call.name)) return null;
    const coop = this.deps.coop;
    const actor = this.actors.get(session.id) ?? this.actors.get(askerOf(session));
    if (!coop || !actor?.shared) return null;
    const root = await coop.rootOf(session.id);
    const settings = await coop.settings(root);
    if (!settings.navigator || settings.navigator === actor.participant?.id) return null;
    const navigator = await coop.participant(root, settings.navigator);
    if (!navigator || navigator.role === 'viewer') return null;
    if (navigator.role !== 'host' && navigator.models === 'own' && !settings.allowGuestModels) return null;
    const rootRow = await this.deps.repo.getRow(root);
    const reviewer = actorFor(rootRow?.userId ?? null, navigator);
    if (reviewer.problem || (reviewer.forParticipant && (await coop.sharedCapReached(root, navigator.id)))) return null;
    if (reviewer.payer && (await this.limitError(reviewer.payer))) return null;
    const ref = reviewer.ref ?? rootRow?.model ?? session.model;
    if (!ref) return null;
    const model = await this.deps.models.resolve(ref, reviewer.modelUser);
    const asked = [...(await this.deps.repo.history(askerOf(session)))].reverse().find((m) => m.role === 'user' && m.kind === 'normal');
    const request = asked ? messageText(asked.parts).slice(0, 4000) : '';
    const edit = JSON.stringify(call.input ?? {}).slice(0, 12_000);
    const reply = await collectText(model, {
      system: [{ text: template('coop-navigator', this.deps.promptOverrides()) }],
      user: `<request>\n${escapeTags(request)}\n</request>\n<edit tool="${call.name}">\n${escapeTags(edit)}\n</edit>`,
      maxOutputTokens: 300,
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      queue: { priority: 'background', timeoutMs: 30_000 },
      onUsage: (usage) => this.deps.recordUsage({ model: model.info, sessionId: session.id, userId: reviewer.payer, mode: session.mode, usage, participant: reviewer.forParticipant }),
    });
    const text = reply.trim();
    if (!text || /^ok\b[.!]?$/i.test(text) || /^ok\b/i.test(text.slice(0, 3))) return null;
    return `<navigator name="${escapeTags(navigator.name)}">\n${escapeTags(text.slice(0, 1200))}\n</navigator>`;
  }

  /**
   * Code and Cowork: the first time a file tool works below a folder with its own ATELIER.md, AGENTS.md or CLAUDE.md, that file joins
   * the result (docs/PROMPTS.md §1.5). Whether a branch was told is read back from its tool results.
   */
  private async nestedInstructions(session: SessionRow, call: ToolCallPart): Promise<string | null> {
    const path = (call.input as { file_path?: unknown } | null)?.file_path;
    if ((session.mode === 'chat' && !this.unified(session)) || !FILE_TOOLS.has(call.name) || typeof path !== 'string') return null;
    const workspace = await this.deps.workspace?.(session);
    // A workspace the person hasn't trusted brings no instruction files of its own.
    if (!workspace || !isTrusted(workspace)) return null;
    const { root, pathSep: sep } = workspace;
    // The runner's own platform decides how its paths compare (a Windows laptop can lend its folders to a Linux server).
    const ops = pathOps(sep === '\\' ? 'win32' : 'posix');
    const abs = path.startsWith(sep) || /^[A-Za-z]:/.test(path) ? path : `${root}${sep}${path}`;
    const folders = ops.relative(abs, root)?.split('/').slice(0, -1) ?? [];
    if (!folders.length || folders.some((f) => NOT_INSTRUCTIONS.has(f))) return null;
    const dir = `${root}${sep}${folders.join(sep)}`;
    const cache = this.nested.get(session.id) ?? new Map<string, { path: string; content: string }[]>();
    this.nested.set(session.id, cache);
    let files = cache.get(dir);
    if (!files) {
      const names = instructionNames(this.deps.settings().compat.claudeCode).filter((n) => !n.startsWith('.claude/'));
      const found = await readAncestors((list) => workspace.runner.call('fs.readAncestors', { from: dir, names: list }).then((r) => r.files), names);
      // Below the root only: the root's own files are in the system prompt.
      files = found.filter((f) => ops.relative(f.path, root)?.includes('/'));
      cache.set(dir, files);
    }
    if (!files.length) return null;
    const told = (await this.deps.repo.history(session.id)).flatMap((m) => m.parts.flatMap((p) => (p.type === 'tool_result' ? p.content.map((c) => (c.type === 'text' ? c.text : '')) : []))).join('\n');
    // A folder's name is the repository's: it can't close the attribute or forge a tag.
    const notes = files
      .filter((f) => !told.includes(`<instructions source="${escapeAttr(f.path)}" kind="nested">`))
      .map((f) =>
        renderNote(
          'notes/instructions-nested',
          { dir: escapeTags(f.path.slice(root.length + 1, f.path.lastIndexOf(sep))), path: escapeAttr(f.path), content: escapeTags(f.content.slice(0, NESTED_CHARS).trim()) },
          this.deps.promptOverrides(),
        ),
      );
    return notes.length ? notes.join('\n\n') : null;
  }

  /** Code and Cowork: after ten tool calls without a TodoWrite, a reminder of the open items on the list. */
  private async todoNudge(session: SessionRow, call: ToolCallPart): Promise<string | null> {
    if ((session.mode === 'chat' && !this.unified(session)) || session.parentSessionId) return null;
    const since = call.name === 'TodoWrite' ? 0 : (this.sinceTodo.get(session.id) ?? 0) + 1;
    this.sinceTodo.set(session.id, since % TODO_NUDGE_CALLS);
    if (since < TODO_NUDGE_CALLS || !(await this.deps.person(session.userId)).prefs.code.permanentGoalMode) return null;
    return todoNudge((await this.requireSession(session.id)).todos as Todo[], this.deps.promptOverrides());
  }

  /**
   * SessionStart (a session's first turn) and UserPromptSubmit (a message just sent): their context joins the
   * person's message as a hidden part; a block ends the turn before the model sees it. False when blocked.
   */
  private async beforeTurn(session: SessionRow, hooks: SessionHooks, submitted: boolean, signal: AbortSignal): Promise<boolean> {
    const message = session.headMessageId ? await this.deps.repo.getMessage(session.headMessageId) : undefined;
    if (!message || message.role !== 'user') return true;
    const context: string[] = [];
    if (!session.systemSnapshot) {
      const start = await this.runHooks(session, hooks, 'SessionStart', { source: 'startup' }, signal);
      if (start.context) context.push(start.context);
    }
    if (submitted) {
      const prompt = await this.runHooks(session, hooks, 'UserPromptSubmit', { prompt: messageText(message.parts) }, signal);
      const blocked = prompt.block ?? prompt.stop;
      if (blocked) {
        await this.failTurn(session.id, { code: 'hook_blocked', message: `A UserPromptSubmit hook blocked this message: ${blocked}`, retryable: false });
        return false;
      }
      if (prompt.context) context.push(prompt.context);
    }
    if (context.length) {
      const updated = { ...message, parts: [...message.parts, { type: 'context' as const, text: escapeTags(context.join('\n')) }] };
      await this.deps.repo.updateMessage(message.id, { parts: updated.parts });
      this.emit(session.id, { type: 'message', message: updated });
    }
    return true;
  }

  /** Stop: a block's reason, which sends the model back to work; null to let the turn end. */
  private async stopHooks(session: SessionRow, hooks: SessionHooks, active: boolean, signal: AbortSignal): Promise<string | null> {
    const stop = await this.runHooks(session, hooks, 'Stop', { stop_hook_active: active }, signal);
    return stop.block ?? null;
  }

  private async runHooks(session: SessionRow, hooks: SessionHooks, event: HookEvent, fields: Partial<HookInput>, signal: AbortSignal, toolName?: string): Promise<HookOutcome> {
    const commands = hooksFor(hooks.configs, event, toolName);
    if (!commands.length) return { errors: [] };
    const mode = (await this.requireSession(session.id)).permissionMode ?? this.deps.settings().permissions.defaultMode;
    const outcome = await runHooks(hooks.workspace, commands, { session_id: session.id, cwd: hooks.workspace.root, hook_event_name: event, permission_mode: mode, ...fields }, signal);
    for (const error of outcome.errors) this.deps.hookError?.(session.id, error);
    return outcome;
  }

  /**
   * Background sub-agents that ended since the session's last model request join the conversation, each as a hidden
   * note of its own, so the model reads them before its next step. Each is removed once it is stored: none is lost or
   * told twice.
   */
  private async deliverNotices(sessionId: string): Promise<void> {
    const pending = this.notices.get(sessionId);
    while (pending?.length) {
      const { part, depth } = pending[0]!;
      await this.addContextMessage(sessionId, part);
      if (depth && this.wakeTurns.has(sessionId)) this.chains.set(sessionId, Math.max(this.chains.get(sessionId) ?? 0, depth));
      pending.shift();
    }
    if (pending) this.notices.delete(sessionId);
  }

  /**
   * A background sub-agent ended: its parent hears how, with its result, at its next model request; an idle parent
   * starts a turn for it, unless the person stopped the sub-agent.
   */
  private noteEnded(parentId: string, task: { taskId: string; title: string; sessionId: string }, output: ToolOutput): void {
    const status = agentStatus(output);
    const result = output.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
    const outcome = status === 'stopped' && this.closing ? STOPPED_BY_RESTART : AGENT_OUTCOMES[status];
    const text = renderNote('notes/background-agent', { title: escapeTags(task.title), outcome, result: escapeTags(result) }, this.deps.promptOverrides());
    const pending = this.notices.get(parentId) ?? [];
    pending.push({ part: { type: 'context', text, notice: { kind: 'agent', ...task, status } }, wake: status !== 'stopped' });
    this.notices.set(parentId, pending);
    this.wake(parentId);
  }

  /**
   * News of a command in a terminal beside the session (workspaces/terminals.ts): its assistant hears it at its next
   * model request, and an idle one starts a turn for it, except when the terminal was just closed.
   */
  noteTerminal(sessionId: string, news: TerminalOutcome & { command: string; by: 'assistant' | 'person' }): void {
    if (this.closing || this.discarding.has(sessionId)) return;
    const text = renderNote(
      'notes/terminal',
      {
        link: terminalLink(news.pane, news.title),
        by: news.by === 'person' ? 'the person' : 'you',
        person: news.by === 'person' ? 'yes' : '',
        command: escapeTags(news.command),
        state: TERMINAL_STATES[news.state],
        output: escapeTags(news.text.trim() || '(nothing)'),
      },
      this.deps.promptOverrides(),
    );
    const { pane, title, state } = news;
    const pending = this.notices.get(sessionId) ?? [];
    pending.push({ part: { type: 'context', text, notice: { kind: 'terminal', pane, title, command: news.command.slice(0, 500), state } }, wake: state !== 'closed' });
    this.notices.set(sessionId, pending);
    this.wake(sessionId);
  }

  /**
   * SendMessage (ARCHITECTURE §8, "Messages between sessions"): a note for another of the person's top-level Code or
   * Cowork sessions, for one of the sender's running sub-agents, or from a sub-agent for its parent. A running receiver
   * reads it before its next step; an idle top-level one starts a turn for it, as for a background sub-agent's end,
   * unless MAX_MESSAGE_CHAIN message-started turns already led here or it has woken MAX_WAKES times without the person.
   */
  private async sendSessionMessage(fromId: string, to: string, message: string): Promise<ToolOutput> {
    const fail = (text: string): ToolOutput => ({ content: [{ type: 'text', text }], isError: true });
    const from = await this.requireSession(fromId);
    const id = to.startsWith('agent:') ? to.slice('agent:'.length) : to;
    const unknown = `There is no session or sub-agent "${to}" you can message.${from.parentSessionId ? '' : " ListSessions lists the person's sessions; a sub-agent is named by the task id the Agent tool returned."}`;
    let target: SessionRow | undefined;
    // Who the receiver hears it from: another session, its parent, or one of its sub-agents.
    let relation: 'session' | 'parent' | 'sub-agent';
    if (from.parentSessionId) {
      if (to !== 'parent' && id !== from.parentSessionId) return fail('A sub-agent can message only its parent session: set `to` to "parent".');
      target = await this.deps.repo.getRow(from.parentSessionId);
      relation = 'sub-agent';
    } else {
      if (to === 'parent') return fail('This session has no parent session: it was started by the person.');
      if (id === from.id) return fail("That is this session's own id: a session can't message itself.");
      target = await this.deps.repo.getRow(id);
      // Another person's session reads as unknown: its existence isn't the sender's to learn.
      if (target && (target.userId !== from.userId || (target.parentSessionId && target.parentSessionId !== from.id))) target = undefined;
      relation = target?.parentSessionId ? 'parent' : 'session';
    }
    if (!target) return fail(unknown);
    const title = (row: SessionRow) => row.title || 'Untitled';
    if (target.mode === 'chat' && !this.unified(target)) return fail(`"${title(target)}" is a temporary chat, which can't receive messages; other chats and Code sessions can.`);
    const sent =
      relation === 'session' ? `Sent to the session "${title(target)}" (id ${target.id}).` : relation === 'parent' ? `Sent to the sub-agent "${title(target)}" (task agent:${target.id}).` : `Sent to your parent session "${title(target)}" (id ${target.id}).`;
    if (this.closing || this.discarding.has(target.id)) return fail(`"${title(target)}" can't receive messages right now: it is closing.`);
    if (relation === 'parent' && !this.agentStops.has(target.id)) {
      return fail(`The sub-agent "${title(target)}" has ended, so it can't receive messages. Its result reached you, or arrives, as a note; start a new sub-agent for more work.`);
    }

    const depth = (this.chains.get(from.id) ?? 0) + 1;
    const running = this.runs.has(target.id);
    // Sub-agents never start turns of their own: one that hasn't made its first request yet reads it at that request.
    const held = relation === 'parent' || running ? null : depth > MAX_MESSAGE_CHAIN ? 'chain' : (this.wakes.get(target.id) ?? 0) >= MAX_WAKES ? 'wakes' : null;
    const heldNote = {
      chain: `It waited for the person: ${MAX_MESSAGE_CHAIN} turns in a row had been started by messages between sessions with nobody in between, so Atelier started no turn for it.`,
      wakes: `It waited for the person: this conversation had already started ${MAX_WAKES} turns in a row by itself.`,
    };
    const replyable = await this.offersSendMessage(target);
    const text = renderNote(
      'notes/session-message',
      {
        from: { session: "another of the person's sessions", parent: 'your parent session', 'sub-agent': 'your sub-agent' }[relation],
        title: escapeTags(title(from)),
        where: relation === 'sub-agent' ? `task agent:${from.id}` : `id ${from.id}`,
        held: held ? heldNote[held] : '',
        reply: !replyable ? '' : relation === 'parent' ? 'parent' : relation === 'sub-agent' ? `agent:${from.id}` : from.id,
        message: escapeTags(message),
      },
      this.deps.promptOverrides(),
    );
    const notice = { kind: 'message' as const, from: { sessionId: from.id, title: title(from), relation, mode: from.mode, ...(relation === 'sub-agent' ? { taskId: `agent:${from.id}` } : {}) }, text: message };
    const pending = this.notices.get(target.id) ?? [];
    pending.push({ part: { type: 'context', text, notice }, wake: relation !== 'parent' && !held, depth });
    this.notices.set(target.id, pending);
    this.wake(target.id);

    const answer = ' An answer, if one comes, arrives here as a note.';
    if (running) {
      const waiting = relation === 'sub-agent' && this.tasks.list(target.id).some((t) => t.id === `agent:${from.id}` && !t.background);
      if (waiting) return { content: [{ type: 'text', text: `${sent} Your parent is waiting for your report, so it reads this only after you finish: put what it needs in your report too.` }] };
      return { content: [{ type: 'text', text: `${sent} It is working and reads your message before its next step.${answer}` }] };
    }
    if (relation === 'parent') return { content: [{ type: 'text', text: `${sent} It reads your message before its next step.${answer}` }] };
    if (this.runs.has(target.id)) return { content: [{ type: 'text', text: `${sent} It was idle and has started a turn to read it.${answer}` }] };
    if (this.interactions.asking(target.id)) return { content: [{ type: 'text', text: `${sent} A question there waits for the person; it reads your message once they have answered.${answer}` }] };
    if (!held) return { content: [{ type: 'text', text: `${sent} It reads your message at its next turn.${answer}` }] };
    const why = held === 'chain' ? `${MAX_MESSAGE_CHAIN} turns in a row were already started by messages between sessions with nobody in between` : `it has already started ${MAX_WAKES} turns in a row by itself`;
    return { content: [{ type: 'text', text: `${sent} It is idle and wasn't started for it, as ${why}: it reads your message when the person next writes there. Tell the person if it matters.` }] };
  }

  /** Whether a session has SendMessage, so a note to it can say how to answer: compact-tier models and some defined sub-agents don't. */
  private async offersSendMessage(row: SessionRow): Promise<boolean> {
    const ref = await this.modelRef(row);
    const model = ref ? await this.deps.models.resolve(ref, row.userId).catch(() => null) : null;
    if (model && (model.info.tier === 'compact' || model.info.capabilities.tools === 'none')) return false;
    if (!row.parentSessionId || typeof row.overrides.agent !== 'string') return true;
    const def = (await this.deps.extensions?.(row))?.agents.find((a) => a.name === row.overrides.agent);
    return !def || ((!def.tools || def.tools.includes('SendMessage')) && !def.disallowedTools.includes('SendMessage'));
  }

  /** ListSessions: the person's other top-level Code sessions and Cowork tasks, most recent first. */
  private async sessionsFor(sessionId: string, query: string | null): Promise<SessionListing[]> {
    const from = await this.requireSession(sessionId);
    const found = await this.deps.repo.list({ ...(from.userId ? { userId: from.userId } : {}), ...(query ? { query } : {}), limit: LIST_SESSIONS_MAX * 3 });
    const folders = new Map(from.userId ? ((await this.deps.folders?.(from.userId).catch(() => [])) ?? []).map((f) => [f.id, f.name]) : []);
    const out: SessionListing[] = [];
    for (const s of [...found].sort((a, b) => b.updatedAt - a.updatedAt)) {
      if (out.length >= LIST_SESSIONS_MAX) break;
      if (s.id === from.id || (s.mode === 'chat' && !this.unified({ mode: s.mode, temporary: null }))) continue;
      // Without an owner the list isn't filtered by one: check each row's.
      if (!from.userId && (await this.deps.repo.getRow(s.id))?.userId !== null) continue;
      out.push({ id: s.id, title: s.title, mode: s.mode, status: s.status, folder: (s.workspaceId && folders.get(s.workspaceId)) || null, updatedAt: s.updatedAt });
    }
    return out;
  }

  /** Sets (or with null clears) the session's goal, and tells the model when one is set. */
  async setGoal(sessionId: string, goal: string | null): Promise<void> {
    const session = await this.requireSession(sessionId);
    const { goal: _old, ...rest } = session.overrides;
    const summary = await this.deps.repo.update(sessionId, { overrides: goal ? { ...rest, goal } : rest });
    if (goal) await this.addContextMessage(sessionId, renderNote('notes/goal-set', { goal: escapeTags(goal) }, this.deps.promptOverrides()));
    this.deps.sessionChanged(summary);
  }

  /**
   * Whether a turn without a goal is checked when it ends: where the model works with tools for the person (Code, a
   * chat in a folder), outside Plan mode, and only a turn that used a tool (an answer to a question is left alone).
   */
  /** Whether the turn's last reply is an answer worth a follow-up: some 60 words or more, or work with tools. */
  private async answeredAtLength(sessionId: string): Promise<boolean> {
    const history = await this.deps.repo.history(sessionId);
    const from = history.findLastIndex((m) => m.role === 'user' && m.kind === 'normal');
    const turn = history.slice(from + 1);
    if (turn.some((m) => m.parts.some((p) => p.type === 'tool_call'))) return true;
    const last = turn.findLast((m) => m.role === 'assistant');
    return !!last && messageText(last.parts).split(/\s+/).filter(Boolean).length >= 60;
  }

  private async finishChecked(session: SessionRow): Promise<boolean> {
    if (!this.deps.finishCheck || session.permissionMode === 'plan') return false;
    if (session.mode === 'chat' && !this.unified(session)) return false;
    const history = await this.deps.repo.history(session.id);
    const from = history.findLastIndex((m) => m.role === 'user' && m.kind === 'normal' && m.parts.some((p) => p.type === 'text'));
    // Only a turn that acted (ran something, changed files, used a browser or the computer, started agents) can stop
    // short of its work. One that looked things up or made something to look at (an artifact, a visual, an image) is
    // done when it says so: checking it sent the model back to test a page by rewriting it, or to rewrite an answer at length.
    return history.slice(from + 1).some((m) => m.parts.some((p) => p.type === 'tool_call' && !onlyLooks(p, session.mode === 'chat')));
  }

  /**
   * Whether the conversation shows the goal reached (or, without a goal, what the person last asked finished), read
   * by the session's own model from the conversation's end (the `goal-check` and `finish-check` prompts). Null when
   * it couldn't be checked: the turn then ends as it is.
   */
  private async checkGoal(session: SessionRow, model: ResolvedModel, goal: string | null, signal: AbortSignal): Promise<{ met: boolean; needsPerson: boolean; reason: string } | null> {
    if (!(await this.backgroundAllowed(session.userId))) return null;
    const history = await this.deps.repo.history(session.id);
    const lines: string[] = [];
    for (const m of history) {
      for (const p of m.parts) {
        if (p.type === 'text' && p.text) lines.push(`[${m.role === 'assistant' ? 'assistant' : 'person'}]\n${p.text}`);
        else if (p.type === 'tool_call') lines.push(`[assistant called ${p.name}] ${JSON.stringify(withoutStepField(p.input) ?? {}).slice(0, 300)}`);
        else if (p.type === 'tool_result') lines.push(`[result${p.isError ? ' (error)' : ''}] ${cutResult(p.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join(' '), 1200)}`);
      }
    }
    const end = lines.join('\n\n').slice(-GOAL_CHECK_CHARS);
    const { asked, sentBack } = finishRequest(history);
    const before = goal || !sentBack.length ? '' : `\n\n<sent-back>\n${sentBack.map((reason) => `- ${escapeTags(reason)}`).join('\n')}\n</sent-back>`;
    try {
      const answer = await collectText(model, {
        system: [{ text: render(template(goal ? 'goal-check' : 'finish-check', this.deps.promptOverrides()), { goal: escapeTags(goal ?? asked) }) }],
        user: `<transcript>\n${escapeTags(end)}\n</transcript>${before}`,
        maxOutputTokens: 600,
        signal: AbortSignal.any([signal, AbortSignal.timeout(3 * 60_000)]),
        queue: { priority: 'urgent', timeoutMs: 90_000, owner: session.id },
        onUsage: (usage) => this.deps.recordUsage({ model: model.info, sessionId: session.id, userId: session.userId, mode: session.mode, usage }),
      });
      const json = /\{[\s\S]*\}/.exec(answer)?.[0];
      const parsed = json ? (JSON.parse(json) as { met?: unknown; needs_person?: unknown; reason?: unknown }) : null;
      if (!parsed || typeof parsed.met !== 'boolean') return null;
      return { met: parsed.met, needsPerson: parsed.needs_person === true, reason: typeof parsed.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim().slice(0, 1000) : 'It is not shown to be reached yet.' };
    } catch {
      return null;
    }
  }

  /** A hidden note to the model on the person's side of the conversation. */
  private async addContextMessage(sessionId: string, note: string | ContextPart): Promise<void> {
    const session = await this.requireSession(sessionId);
    const message = await this.deps.repo.insertMessage({
      id: newId(),
      sessionId,
      parentId: session.headMessageId,
      role: 'user',
      parts: [typeof note === 'string' ? { type: 'context', text: note } : note],
      model: null,
      usage: null,
      stopReason: null,
      error: null,
      kind: 'context',
      summarizesThroughId: null,
    });
    this.emit(sessionId, { type: 'message', message });
  }

  private async setStatus(sessionId: string, status: SessionSummary['status'], finished = false): Promise<void> {
    await this.deps.repo.patchQuietly(sessionId, { status, seq: this.seqs.get(sessionId) ?? 0, ...(finished ? { finishedUnseenAt: Date.now(), finishedAsking: status !== 'error' && asksBack(await this.lastReply(sessionId)) } : {}) });
    const startedAt = status === 'running' || status === 'waiting' ? this.runs.get(sessionId)?.startedAt : undefined;
    this.emit(sessionId, { type: 'status', status, ...(startedAt !== undefined ? { runStartedAt: startedAt } : {}) });
    const summary = await this.deps.repo.get(sessionId);
    if (summary) this.deps.sessionChanged(summary);
  }

  /** Whose scheduled work a session's tool handles. */
  private async scheduler(sessionId: string): Promise<string> {
    const { userId } = await this.requireSession(sessionId);
    if (!userId) throw new Error('Nothing can be scheduled here.');
    return userId;
  }

  /**
   * One run of a scheduled task or watch in its chat, as a message marked as such. Settles with the turn; `busy` when the
   * chat is in use. A watch with nothing to say leaves the chat as it was.
   */
  async runScheduled(sessionId: string, item: Pick<ScheduledItem, 'id' | 'kind' | 'title' | 'prompt' | 'runs' | 'live'>): Promise<'busy' | { outcome: 'done' | 'quiet' | 'failed'; text: string; error?: string }> {
    if (this.closing || this.runs.has(sessionId) || this.compacting.has(sessionId) || this.interactions.asking(sessionId)) return 'busy';
    const before = (await this.requireSession(sessionId)).headMessageId;
    const note = renderNote('notes/scheduled-run', { kind: item.kind, title: escapeTags(item.title), id: item.id, run: String(item.runs), watch: item.kind === 'watch' ? 'yes' : '', last: item.live ? escapeTags([item.live.value, item.live.note].filter(Boolean).join(', ')) : '' }, this.deps.promptOverrides());
    const id = newId();
    await this.start(sessionId, true, {
      before: async () => {
        const message = await this.deps.repo.insertMessage({
          id,
          sessionId,
          parentId: before,
          role: 'user',
          parts: [
            { type: 'text', text: item.prompt },
            { type: 'context', text: note, notice: { kind: 'scheduled', itemId: item.id, title: item.title, run: item.runs } },
          ],
          model: null,
          usage: null,
          stopReason: null,
          error: null,
          kind: 'normal',
          summarizesThroughId: null,
        });
        this.emit(sessionId, { type: 'message', message });
      },
    });
    await this.runs.get(sessionId)?.done;
    const { messages } = await this.deps.repo.branch(sessionId);
    const last = messages.slice(messages.findIndex((m) => m.id === id) + 1).findLast((m) => m.role === 'assistant');
    const text = last ? messageText(last.parts).trim() : '';
    if (last?.error) return { outcome: 'failed', text, error: last.error.message };
    if (last?.stopReason === 'aborted') return { outcome: 'failed', text, error: 'It was stopped.' };
    if (item.kind === 'watch' && /^\W*NOTHING_NEW\W*$/.test(text)) {
      if (!this.runs.has(sessionId)) {
        await this.deps.repo.rewind(sessionId, id, before);
        this.emit(sessionId, { type: 'branch' });
        const summary = await this.deps.repo.get(sessionId);
        if (summary) this.deps.sessionChanged(summary);
      }
      return { outcome: 'quiet', text: '' };
    }
    return text ? { outcome: 'done', text } : { outcome: 'failed', text, error: 'It ended without an answer.' };
  }

  /** A reminder came due: a line in the chat it was asked for in, which the model knows of from then on. */
  async remind(sessionId: string, item: Pick<ScheduledItem, 'id' | 'title' | 'prompt'>): Promise<void> {
    const text = item.prompt === item.title ? '' : item.prompt;
    await this.addContextMessage(sessionId, { type: 'context', text: `The person was just reminded, as they had asked: ${escapeTags(item.title)}${text ? ` (${escapeTags(text)})` : ''}`, notice: { kind: 'reminder', itemId: item.id, title: item.title, text } });
  }

  private async requireSession(sessionId: string) {
    const row = await this.deps.repo.getRow(sessionId);
    if (!row) throw new Error('Session not found');
    return row;
  }

  private async failWithoutModel(sessionId: string, error: unknown): Promise<void> {
    if (error instanceof ContextLoopError) {
      await this.failTurn(sessionId, { code: 'context_loop', message: error.message, fix: 'settings/models', retryable: false });
      return;
    }
    await this.failTurn(sessionId, {
      code: error instanceof ModelUnavailableError ? 'no_model' : 'internal',
      message: error instanceof Error ? error.message : 'Something went wrong',
      fix: error instanceof ModelUnavailableError ? error.fix : undefined,
      retryable: !(error instanceof ModelUnavailableError),
    });
  }

  /** Ends the turn with an error reply in place of the model's. */
  /** The error that ends a turn of this person's, if they are over a usage limit; nothing is held back. */
  private async limitError(userId: string | null): Promise<MessageError | null> {
    const admission = await this.deps.limits?.admit(userId);
    if (!admission) return null;
    if (admission.error) return admission.error;
    admission.release();
    return null;
  }

  /** May a request the person didn't ask for (a title, a suggestion, a page's summary) go ahead? Over a limit, it is skipped without a word. */
  private async backgroundAllowed(userId: string | null): Promise<boolean> {
    return !(await this.deps.limits?.check(userId));
  }

  /** After a request was recorded: the person's windows hear once when they pass 80% of a limit (the closest one). */
  private warnAboutLimits(sessionId: string, userId: string | null): void {
    if (!userId || !this.deps.limits) return;
    void this.deps.limits
      .warnings(userId)
      .then((found) => {
        const closest = found.sort((a, b) => b.used / b.max - a.used / a.max)[0];
        if (!closest) return;
        this.limitWarnings.set(sessionId, closest);
        this.emit(sessionId, { type: 'limit_warning', warning: closest });
      })
      .catch(() => undefined);
  }

  private async failTurn(sessionId: string, error: MessageError): Promise<void> {
    const session = await this.deps.repo.getRow(sessionId);
    const message = await this.deps.repo.insertMessage({
      id: newId(),
      sessionId,
      parentId: session?.headMessageId ?? null,
      role: 'assistant',
      parts: [],
      model: null,
      usage: null,
      stopReason: 'error',
      error,
      kind: 'normal',
      summarizesThroughId: null,
    });
    this.emit(sessionId, { type: 'message', message });
    this.emit(sessionId, { type: 'done', messageId: message.id, usage: null, stopReason: 'error', error: message.error });
  }

  /** Whether a session has image generation; a sub-agent's images wouldn't show in the conversation it works for. */
  private async imagesFor(session: SessionRow): Promise<boolean> {
    return !session.parentSessionId && !!(await this.deps.images?.available(session));
  }

  /** Whether a session has video generation; a sub-agent's clips wouldn't show in the conversation it works for. */
  private async videosFor(session: SessionRow): Promise<boolean> {
    return !session.parentSessionId && !!(await this.deps.videos?.available(session));
  }

  /** Whether a session has sound generation; as with clips, a sub-agent's sounds wouldn't reach the person. */
  private async audioFor(session: SessionRow): Promise<boolean> {
    return !session.parentSessionId && !!(await this.deps.audio?.available(session));
  }

  private async toolsFor(session: SessionRow): Promise<Tool[]> {
    const { webSearch, webFetch } = this.deps.settings().capabilities;
    const web = [...(webSearch.enabled ? [this.webSearch] : []), ...(webFetch ? [this.webFetch] : [])];
    const catalog = await this.deps.extensions?.(session);
    const skills = catalog?.skills.some((s) => !s.disableModelInvocation) ? [this.skill] : [];
    // Co-op (ARCHITECTURE §24): a shared session reaches nothing of anyone's beyond it. No other sessions, no moving
    // folders, no new connectors, no computer use, no usage figures or memory; and the connectors are the turn's own
    // person's: the host's on the host's turns, a guest's on theirs when they bring their own, none otherwise.
    const actor = this.actors.get(session.id);
    const shared = actor?.shared ?? (await this.deps.coop?.isShared(session.id)) ?? false;
    const connectorUser = !shared ? session.userId : actor?.participant?.role === 'host' ? session.userId : actor?.participant?.models === 'own' && actor.participant.kind === 'account' ? actor.participant.userId : null;
    const lent = shared && actor?.participant?.kind === 'peer' ? ((await this.deps.coop?.lentTools?.(session.id, actor.participant).catch(() => [])) ?? []) : [];
    const peer = shared && actor?.participant?.kind === 'peer';
    const mcp = [...((await this.deps.mcpTools?.(session, connectorUser, peer ? { peer } : undefined)) ?? []), ...lent];
    // Adding a connector asks the person, which a sub-agent can't.
    const connect = this.deps.addConnector && !session.parentSessionId && !shared ? [this.addConnector] : [];
    // Computer use: top-level Code and Cowork sessions only (a sub-agent can't ask for apps, and several would fight over one mouse).
    const computer = (session.mode === 'code' || this.asTask(session)) && !session.parentSessionId && !shared && (await this.deps.computer?.available(session)) ? this.computerTools : [];
    // Web pages through the extension, where it is connected: top-level Code and Cowork sessions, as computer use.
    const browser = this.browserTool && (session.mode === 'code' || this.asTask(session)) && !session.parentSessionId && !shared && (await browserConnected(this.deps.browser!.call, session.id)).connected ? [this.browserTool] : [];
    const memory = shared ? [] : (this.deps.memory?.tools(session, await this.memoryAccess(session)) ?? []);
    // What only an app window shows: nothing for a person in the terminal app.
    const terminal = this.apps.get(session.id) === 'cli';
    const inlineVisual = !session.parentSessionId && !terminal && (session.mode === 'chat' || session.mode === 'work') ? [createInlineVisualTool()] : [];
    const show = !session.parentSessionId && !terminal ? [this.show[session.mode === 'code' ? 'code' : 'all'][webSearch.enabled ? 'online' : 'offline']] : [];
    // The clock for everyone; the usage figures only where the model's provider has limits or a cost, and not for sub-agents.
    const modelRef = session.parentSessionId || shared ? undefined : await this.modelRef(session);
    const usage = modelRef && this.deps.usage?.offered(modelRef) ? [this.usage] : [];
    const images = (await this.imagesFor(session)) ? [createGenerateImageTool({ generate: (input, ctx) => this.deps.images!.generate(input, ctx) })] : [];
    const videos = (await this.videosFor(session)) ? [createGenerateVideoTool({ generate: (input, ctx) => this.deps.videos!.generate(input, ctx) })] : [];
    const sounds = (await this.audioFor(session)) ? [createGenerateAudioTool({ generate: (input, ctx) => this.deps.audio!.generate(input, ctx) })] : [];
    // Decide, where the backend has a decision model and the admin left the tool on; a shared session's guests don't use the host's.
    const decideTools = !shared && this.deps.decisions?.uses().tool && this.deps.decisions.service.ready ? [this.decideTool] : [];
    // Reminders and scheduled work are the person's own: not in a co-op session, a sub-agent's or a temporary chat.
    const schedule = this.deps.scheduled && session.userId && !session.parentSessionId && !shared && !session.temporary ? [this.schedule] : [];
    // Widgets stay on the person's devices: not from a shared session, a sub-agent's or a temporary chat.
    const widget = this.deps.widgets && session.userId && !session.parentSessionId && !shared && !session.temporary ? [this.widget] : [];
    const attempt: TryWidget | undefined = !widget.length ? undefined : ((code, ctx) => {
        // It is saved by now: the devices that show it take the new version.
        if (session.userId) this.deps.widgets!.touched(session.userId);
        return this.deps.widgets!.attempt(code, { locale: 'en', timeZone: this.timeZone(session.userId) }, (url) => this.readsFreely(ctx.sessionId, url));
      });
    const merged = this.unified(session);
    // A chat given a folder while Chat and Cowork were one (and since turned off) gets no sandbox tools there: they would
    // run in that folder without asking.
    if (session.mode === 'chat' && !merged) return [...(terminal ? [] : [createArtifactTool(this.deps.artifacts, null, attempt), createArtifactStateTool(this.deps.artifacts, { files: false }), ...widget]), ...inlineVisual, ...show, ...images, ...videos, ...sounds, ...((await this.inSandbox(session)) ? this.sandboxTools(session) : []), ...schedule, this.time, ...usage, ...skills, ...web, ...decideTools, ...connect, ...memory, ...mcp];
    const workspace = await this.deps.workspace?.(session);
    let code: Tool[] = [];
    // A merged chat with no folder yet: Cowork's file and command tools, on a sandbox made the first time one runs.
    if (!workspace && merged) code = this.lazyCodeTools(session);
    if (workspace) {
      const checkpoints = this.deps.checkpoints;
      // A sub-agent's background commands are listed with its parent's.
      const background: BackgroundCommands = {
        started: (ctx, command) => void this.topLevel(ctx.sessionId).then((id) => this.tasks.addCommand(id, workspace, command)),
        killed: (ctx, execId) => void this.topLevel(ctx.sessionId).then((id) => this.tasks.commandKilled(id, execId)),
      };
      code =
        this.codeTools.get(workspace) ??
        createCodeTools(workspace, { blobs: this.deps.blobs, background, ...(checkpoints ? { checkpoint: (ctx, path) => checkpoints.capture(workspace, ctx.sessionId, path) } : {}) });
      this.codeTools.set(workspace, code);
      // Settled when the session began, so its tools stay byte-stable however the setting changes (docs/PROMPTS.md §1.3).
      if (session.overrides.explainChanges === true) code = code.map((t) => (CHANGE_TOOLS.has(t.name) ? withChangeReason(t) : t));
    }
    // Sub-agents can't ask the person anything and don't delegate further; a defined one keeps to its tool list.
    if (session.parentSessionId) {
      const def = catalog?.agents.find((a) => a.name === session.overrides.agent);
      const tools = [...code, this.todoWrite, this.sendToParent, this.time, ...skills, ...web, ...decideTools, ...mcp];
      return def ? tools.filter((t) => (!def.tools || def.tools.includes(t.name)) && !def.disallowedTools.includes(t.name)) : tools;
    }
    const agent = createAgentTool((parentId, call, task, signal) => this.delegate(parentId, call, task, signal), catalog?.agents ?? []);
    // Code shows a file it wrote in the Artifact pane, read through the same workspace; a merged chat makes them as Chat does.
    const artifact = terminal
      ? []
      : session.mode === 'code' && workspace
        ? [createArtifactTool(this.deps.artifacts, workspace, attempt), createArtifactStateTool(this.deps.artifacts, { files: true }), ...widget]
        : merged
          ? [createArtifactTool(this.deps.artifacts, null, attempt), createArtifactStateTool(this.deps.artifacts, { files: false }), ...widget]
          : [];
    // Web pages as a browser shows them, in the desktop app's Browser pane (not a co-op session's: the pane is the host's).
    const preview = session.mode === 'code' && workspace && !shared && this.apps.get(session.id) === 'desktop' ? [createPreviewTool(workspace)] : [];
    const panes = session.mode === 'code' && workspace && !shared && !terminal && this.deps.panes?.offered(session.id) ? [createPanesTool({ ask: this.deps.panes.ask, blobs: this.deps.blobs })] : [];
    if (panes.length) code = code.map((t) => (t.name === 'Bash' ? withTerminal(t, this.deps.panes!.run) : t));
    // Background sub-agents (and commands, where they run) can be stopped in every top-level conversation that has them.
    const stopTasks = [this.taskStop];
    // Folders on this computer or an SSH host only: a codespace is one repository, a lent folder belongs to its computer.
    const movable = workspace && this.deps.moveWorkspace && (workspace.kind === undefined || workspace.kind === 'ssh' || (workspace.kind === 'local' && !workspace.deviceId));
    const moveSession = movable && !shared ? [this.changeDirectory] : [];
    // Other sessions are the host's own business.
    const between = shared ? [] : [this.sendMessage, this.listSessions];
    const checkpoints = this.deps.checkpoints;
    // Only with image generation, so a session without an image provider asks the model for exactly what it did before.
    const saveImage = workspace && images.length ? [createSaveImageTool(workspace, { history: (id) => this.deps.repo.history(id), read: (sha) => this.deps.blobs.read(sha), ...(checkpoints ? { checkpoint: (ctx, path) => checkpoints.capture(workspace, ctx.sessionId, path) } : {}) })] : [];
    // The same, with video: SaveVideo exists only where a session can make one.
    const saveVideo = workspace && videos.length ? [createSaveVideoTool(workspace, { history: (id) => this.deps.repo.history(id), read: (sha) => this.deps.blobs.read(sha), ...(checkpoints ? { checkpoint: (ctx, path) => checkpoints.capture(workspace, ctx.sessionId, path) } : {}) })] : [];
    // And with sound: SaveAudio exists only where a session can make one.
    const saveAudio = workspace && sounds.length ? [createSaveAudioTool(workspace, { history: (id) => this.deps.repo.history(id), read: (sha) => this.deps.blobs.read(sha), ...(checkpoints ? { checkpoint: (ctx, path) => checkpoints.capture(workspace, ctx.sessionId, path) } : {}) })] : [];
    return [...code, this.todoWrite, this.askUser, agent, ...between, ...schedule, this.time, ...usage, ...stopTasks, ...moveSession, ...skills, ...(session.mode === 'code' ? [this.exitPlanMode] : []), ...artifact, ...preview, ...panes, ...inlineVisual, ...show, ...images, ...videos, ...sounds, ...saveImage, ...saveVideo, ...saveAudio, ...web, ...decideTools, ...connect, ...computer, ...browser, ...memory, ...mcp];
  }

  /**
   * The lead picture of a page, with its title: the one WebFetch brought into this conversation, or read now, but only
   * where the model could have fetched the page itself without anyone being asked.
   */
  private async pagePicture(url: string, ctx: ToolContext): Promise<{ blob: string; mime: string; title: string | null } | null> {
    const known = pagePicture(await this.deps.repo.history(ctx.sessionId), url);
    if (known) return { ...known, title: null };
    if (!(await this.readsFreely(ctx.sessionId, url))) return null;
    const read = await this.webFetch.run({ url }, ctx);
    const picture = read.pictures?.[0];
    const text = read.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    return picture ? { blob: picture.blob, mime: picture.mime, title: /^Title: (.+)$/m.exec(text)?.[1] ?? '' } : null;
  }

  /** Whether WebFetch could read this address in the session without anyone being asked. */
  async readsFreely(sessionId: string, url: string): Promise<boolean> {
    const judge = this.deps.settings().capabilities.webFetch ? await this.deps.permissionContext?.(await this.requireSession(sessionId)) : null;
    return !!judge && decide({ name: 'WebFetch', input: { url } }, judge).behavior === 'allow';
  }

  /** A widget's question, answered by the small model, or by the one its conversation uses. */
  async answerWidget(userId: string, sessionId: string, prompt: string, system: string | undefined, signal: AbortSignal): Promise<string | null> {
    const session = await this.requireSession(sessionId);
    if (!(await this.backgroundAllowed(userId))) return null;
    const model = (await this.smallModel(session.model)) ?? (await firstUsableModel(this.deps.models, [session.model, this.deps.settings().models.defaults.chat].filter((m): m is string => !!m)));
    if (!model) return null;
    return collectText(model, {
      system: [{ text: `You write the text a small Home Screen widget shows. Answer with that text alone: plain, short, no Markdown, no introduction.${system ? `\n\n${system}` : ''}` }],
      user: prompt,
      maxOutputTokens: Math.min(model.info.maxOutput, 2000),
      signal,
      queue: { priority: 'background' },
      onUsage: (usage) => this.deps.recordUsage({ model: model.info, sessionId, userId, mode: session.mode, usage }),
    });
  }

  /** What memory a session gets (memory/access.ts `memoryFor`); none without the memory service. */
  private async memoryAccess(session: SessionRow): Promise<MemoryAccess> {
    return (await this.deps.memory?.access(session).catch(() => NO_MEMORY)) ?? NO_MEMORY;
  }

  /** The chat sandbox's fixed rules for one call (permissions/engine.ts `sandboxDecide`), against its folder. */
  /**
   * Chat and Cowork are one: a conversation that isn't temporary, and an old Cowork task read as one, works as a Cowork
   * task when its request needs it: in its own sandbox until it is given a folder.
   */
  private unified(session: Pick<SessionRow, 'mode' | 'temporary'>): boolean {
    return (session.mode === 'chat' || session.mode === 'work') && !session.temporary;
  }

  /** The model a session starts with before a choice of its own; with Chat and Cowork in one, an old Cowork task takes Chat's. */
  private defaultModel(session: Pick<SessionRow, 'mode'> & { temporary?: SessionRow['temporary'] }): string | undefined {
    return defaultModelFor(this.deps.settings(), session.mode === 'work' && this.unified({ mode: session.mode, temporary: session.temporary ?? null }) ? 'chat' : session.mode);
  }

  /** Works as a Cowork task: Cowork itself, or a merged chat. */
  private asTask(session: Pick<SessionRow, 'mode' | 'temporary'>): boolean {
    return session.mode === 'work' || this.unified(session);
  }

  /** A merged chat working in its own sandbox: none made yet, or the one made for it (not a folder of the person's). */
  private async inSandbox(session: SessionRow): Promise<boolean> {
    if (!session.workspaceId) return true;
    return !!(await this.deps.workspace?.(session).catch(() => null))?.sandbox;
  }

  /**
   * A merged chat's code tools before it has a folder: Cowork's whole set, described as usual, each running on the chat's
   * sandbox, which the first call makes (a quick question never makes one).
   */
  private lazyCodeTools(session: SessionRow): Tool[] {
    const { chatSandbox } = this.deps;
    if (!chatSandbox || !this.deps.chatSandboxAvailable?.(session)) return [];
    const templates = createCodeTools({ id: '', deviceId: null, host: null, root: '', pathSep: '/' } as unknown as Workspace);
    return templates.map((template) => ({
      ...template,
      run: async (input, ctx) => {
        const workspace = await this.sandboxWithFiles(session.id);
        let tools = this.codeTools.get(workspace);
        if (!tools) {
          const background: BackgroundCommands = {
            started: (c, command) => void this.topLevel(c.sessionId).then((id) => this.tasks.addCommand(id, workspace, command)),
            killed: (c, execId) => void this.topLevel(c.sessionId).then((id) => this.tasks.commandKilled(id, execId)),
          };
          const checkpoints = this.deps.checkpoints;
          this.codeTools.set(workspace, (tools = createCodeTools(workspace, { blobs: this.deps.blobs, background, ...(checkpoints ? { checkpoint: (c, path) => checkpoints.capture(workspace, c.sessionId, path) } : {}) })));
        }
        const real = tools.find((t) => t.name === template.name)!;
        return real.run(input as never, ctx);
      },
    }));
  }

  private async sandboxDecision(session: SessionRow, call: { name: string; input: Record<string, unknown> }): Promise<Decision> {
    try {
      const workspace = await this.deps.chatSandbox!(session);
      const flavor = flavorOfSep(workspace.pathSep);
      return sandboxDecide(call, { root: workspace.root, home: workspace.home, confined: workspace.sandbox?.confined ?? false, flavor });
    } catch (error) {
      return { behavior: 'deny', reason: `The sandbox isn't available: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  /**
   * A chat's Bash and Read, run in its sandbox. The sandbox (a folder, and on a server a runner in the sandbox container)
   * is only made when the model first uses one, so a chat that never needs it costs nothing.
   */
  private sandboxTools(session: SessionRow): Tool[] {
    const { chatSandbox } = this.deps;
    if (!chatSandbox || !this.deps.chatSandboxAvailable?.(session)) return [];
    // Descriptions and schemas don't depend on the workspace; running does, and gets the real one.
    const templates = createCodeTools({ id: '', deviceId: null, host: null, root: '', pathSep: '/' } as unknown as Workspace).filter((t) => SANDBOX_TOOLS.has(t.name));
    return templates.map((template) => ({
      ...template,
      // Background commands need BashOutput and KillShell, which a chat doesn't have.
      inputSchema: withoutProperty(template.inputSchema, 'run_in_background'),
      run: async (input, ctx) => {
        const workspace = await this.sandboxWithFiles(session.id);
        if (!workspace.sandbox) return textOutput('This chat works in a folder, not a sandbox; its commands and files need Chat and Cowork in one turned on.', true);
        let tools = this.codeTools.get(workspace);
        if (!tools) this.codeTools.set(workspace, (tools = createCodeTools(workspace, { blobs: this.deps.blobs })));
        return tools.find((t) => t.name === template.name)!.run(input, ctx);
      },
    }));
  }

  /** A defined sub-agent's `maxTurns`, if it sets one. */
  private async definedAgentTurns(row: SessionRow): Promise<number | null> {
    if (!row.parentSessionId || typeof row.overrides.agent !== 'string') return null;
    return (await this.deps.extensions?.(row))?.agents.find((a) => a.name === row.overrides.agent)?.maxTurns ?? null;
  }

  /** A defined sub-agent's own prompt for its child session. */
  private async definedAgentPrompt(row: SessionRow): Promise<{ agentPrompt?: string }> {
    if (!row.parentSessionId || typeof row.overrides.agent !== 'string') return {};
    const catalog = await this.deps.extensions?.(row);
    const def = catalog?.agents.find((a) => a.name === row.overrides.agent);
    const text = def && (await catalog!.read(def));
    return text ? { agentPrompt: agentPrompt(text) } : {};
  }

  /** A skill's instructions, with its files made reachable for the session's tools where they can be. */
  private async loadSkill(session: SessionRow, catalog: ExtensionCatalog, skill: Skill, args: string): Promise<string> {
    const text = await catalog.read(skill);
    if (text === null) throw new Error(`The skill "${skill.name}" can't be read anymore.`);
    await catalog.reach?.(skill);
    return renderSkill(skill, text, args, { projectDir: catalog.projectDir, sessionId: session.id });
  }

  /** `/name args` from the person starts a skill or a command: its text joins their message as a hidden part. */
  private async expandSlash(session: SessionRow): Promise<void> {
    const message = session.headMessageId ? await this.deps.repo.getMessage(session.headMessageId) : undefined;
    const slash = message?.role === 'user' ? /^\/([\w:-]+)(?:\s+([\s\S]*))?$/.exec(messageText(message.parts).trim()) : null;
    if (!message || !slash) return;
    const [, name, args = ''] = slash;
    const catalog = await this.deps.extensions?.(session);
    if (!catalog) return;
    const skill = catalog.skills.find((s) => s.name === name && s.userInvocable);
    const command = skill ? undefined : catalog.commands.find((c) => c.name === name);
    let text: string | null = null;
    if (skill) text = await this.loadSkill(session, catalog, skill, args).catch(() => null);
    else if (command) text = await catalog.read(command).then((t) => (t === null ? null : renderCommand(t, args, command.pluginRoot)), () => null);
    if (text === null) return;
    const tag = skill ? 'skill' : 'command';
    const parts = [...message.parts, { type: 'context' as const, text: `<${tag} name="${name}">\n${escapeTags(text)}\n</${tag}>` }];
    await this.deps.repo.updateMessage(message.id, { parts });
    this.emit(session.id, { type: 'message', message: { ...message, parts } });
  }

  /**
   * Runs a sub-agent as a child session (same workspace, model and permission mode) and returns its final report. In
   * an Ultracode turn each one counts against the turn's budget, and past it the call fails. One started in the
   * background returns at once; its parent hears how it ended later (`noteEnded`), and only its own stop or its
   * parent's Stop end it early. Outside Ultracode a session has MAX_BACKGROUND_AGENTS working at most: past them the
   * call fails.
   */
  private async delegate(parentId: string, call: { messageId: string; callId: string }, task: Delegation, signal: AbortSignal): Promise<ToolOutput> {
    // Counted before anything is awaited: the Agent calls of one message start together.
    const budget = this.budgets.get(parentId);
    if (budget && budget.subagents >= ULTRACODE_MAX_SUBAGENTS) return { content: [{ type: 'text', text: SUBAGENT_BUDGET_SPENT }], isError: true };
    // Outside Ultracode's budget, a background one holds one of the session's places from now until its end is noted.
    const working = this.backgroundPlaces.get(parentId) ?? 0;
    if (task.background && !budget && working >= MAX_BACKGROUND_AGENTS) return { content: [{ type: 'text', text: BACKGROUND_AGENTS_BUSY }], isError: true };
    if (budget) budget.subagents++;
    if (task.background) this.backgroundPlaces.set(parentId, working + 1);
    // A sub-agent that never starts gives its places back.
    const unstarted = (output: ToolOutput): ToolOutput => {
      if (budget) budget.subagents--;
      if (task.background) this.leaveBackground(parentId);
      return output;
    };
    let parent: SessionRow;
    let child: SessionSummary;
    try {
      parent = await this.requireSession(parentId);
      const def = task.subagentType === GENERAL_PURPOSE ? null : (await this.deps.extensions?.(parent))?.agents.find((a) => a.name === task.subagentType);
      if (def === undefined) return unstarted({ content: [{ type: 'text', text: `There is no sub-agent type "${task.subagentType}"; use one from the Agent tool's list.` }], isError: true });
      const wanted = def ? agentModel(def, this.deps.settings().models.aliases, parent.model) : parent.model;
      child = await this.deps.repo.create({
        mode: parent.mode,
        userId: parent.userId,
        projectId: parent.projectId,
        workspaceId: parent.workspaceId,
        model: wanted && parent.model ? this.helperModel(wanted, parent.model) : wanted,
        // Under Ultracode, sub-agents work at the level it sends and don't orchestrate themselves.
        effort: parent.effort === 'ultracode' ? ULTRACODE_LEVEL : parent.effort,
        permissionMode: parent.permissionMode,
        parentSessionId: parent.id,
        title: task.description,
        overrides: {
          thinking: parent.overrides.thinking !== false,
          originClient: parent.overrides.originClient,
          remoteControl: parent.overrides.remoteControl !== false,
          ...(parent.overrides.explainChanges === true ? { explainChanges: true } : {}),
          ...(def ? { agent: def.name } : {}),
          // Co-op: the sub-agent works for the person whose turn started it: their models, their cost.
          ...(this.actors.get(parent.id)?.participant ? { coopActor: this.actors.get(parent.id)!.participant!.id } : {}),
        },
      });
      await this.linkChild(call.messageId, call.callId, child.id);
      if (this.guestJoined.has(parent.id) || this.guestAgents.has(parent.id)) this.guestAgents.add(child.id);
    } catch (error) {
      unstarted(SUBAGENT_STOPPED);
      throw error;
    }
    // Listed in the Background tasks pane until it reports (Stop there stops its run).
    const taskId = this.tasks.addAgent(parent.id, { childSessionId: child.id, description: task.description, background: task.background });
    const own = new AbortController();
    this.agentStops.set(child.id, own);
    const finished = async (): Promise<ToolOutput> => {
      try {
        // In the background the turn that started it may be long over: it doesn't stop with that turn's signal.
        const output = await this.runChild(child, task.prompt, task.background ? own.signal : AbortSignal.any([signal, own.signal]), budget, this.chains.get(parent.id) ?? 0);
        this.tasks.endAgent(parent.id, taskId, agentStatus(output));
        return withUnread(output, this.takeUnread(child.id));
      } finally {
        this.agentStops.delete(child.id);
        this.notices.delete(child.id);
        this.guestAgents.delete(child.id);
      }
    };
    if (!task.background) return finished();

    const agents = this.backgroundAgents.get(parent.id) ?? new Map<string, Promise<void>>();
    this.backgroundAgents.set(parent.id, agents);
    const ended = finished()
      .catch((error: unknown): ToolOutput => {
        this.tasks.endAgent(parent.id, taskId, 'failed');
        return { content: [{ type: 'text', text: `The sub-agent failed: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
      })
      .then((output) => this.noteEnded(parent.id, { taskId, title: task.description, sessionId: child.id }, output))
      .catch(() => undefined)
      .finally(() => {
        this.leaveBackground(parent.id);
        agents.delete(child.id);
        if (!agents.size && this.backgroundAgents.get(parent.id) === agents) this.backgroundAgents.delete(parent.id);
      });
    agents.set(child.id, ended);
    return { content: [{ type: 'text', text: startedInBackground(task.description, taskId) }] };
  }

  /**
   * Co-op: a parallel track (ARCHITECTURE §24). An agent for `by` works on `task` in the background, in `workspaceId` (a git
   * worktree of the session's folder), while the conversation goes on; its end is noted in the main session like a
   * background sub-agent's, and its changes wait there to be merged. Returns the track's session id.
   */
  async startTrack(parentId: string, opts: { task: string; title: string; workspaceId: string; by: TurnParticipant; track: Record<string, unknown> }): Promise<string> {
    const working = this.backgroundPlaces.get(parentId) ?? 0;
    if (working >= MAX_BACKGROUND_AGENTS) throw new Error(BACKGROUND_AGENTS_BUSY);
    const parent = await this.requireSession(parentId);
    const child = await this.deps.repo.create({
      mode: parent.mode,
      userId: parent.userId,
      projectId: parent.projectId,
      workspaceId: opts.workspaceId,
      model: parent.model,
      effort: parent.effort === 'ultracode' ? ULTRACODE_LEVEL : parent.effort,
      permissionMode: parent.permissionMode,
      parentSessionId: parent.id,
      title: opts.title,
      overrides: { thinking: parent.overrides.thinking !== false, coopActor: opts.by.id, coopTrack: opts.track },
    });
    this.backgroundPlaces.set(parentId, working + 1);
    const taskId = this.tasks.addAgent(parent.id, { childSessionId: child.id, description: opts.title, background: true });
    const own = new AbortController();
    this.agentStops.set(child.id, own);
    const agents = this.backgroundAgents.get(parent.id) ?? new Map<string, Promise<void>>();
    this.backgroundAgents.set(parent.id, agents);
    const ended = this.runChild(child, opts.task, own.signal, undefined, 0)
      .then((output) => (this.tasks.endAgent(parent.id, taskId, agentStatus(output)), output))
      .catch((error: unknown): ToolOutput => {
        this.tasks.endAgent(parent.id, taskId, 'failed');
        return { content: [{ type: 'text', text: `The track failed: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
      })
      .then((output) => this.noteEnded(parent.id, { taskId, title: opts.title, sessionId: child.id }, output))
      .catch(() => undefined)
      .finally(() => {
        this.agentStops.delete(child.id);
        this.notices.delete(child.id);
        this.leaveBackground(parent.id);
        agents.delete(child.id);
        if (!agents.size && this.backgroundAgents.get(parent.id) === agents) this.backgroundAgents.delete(parent.id);
      });
    agents.set(child.id, ended);
    return child.id;
  }

  /** Co-op: whether a track's agent is still working. */
  trackWorking(parentId: string, trackId: string): boolean {
    return this.backgroundAgents.get(parentId)?.has(trackId) ?? false;
  }

  /** Co-op: stops a track's agent (its track is closed). */
  async stopTrack(parentId: string, trackId: string): Promise<void> {
    this.agentStops.get(trackId)?.abort();
    await this.backgroundAgents.get(parentId)?.get(trackId);
  }

  /** Messages a sub-agent got after its last request (during its final reply): it never read them. */
  private takeUnread(childId: string): string[] {
    const pending = this.notices.get(childId) ?? [];
    this.notices.delete(childId);
    return pending.flatMap((n) => (n.part.notice?.kind === 'message' ? [n.part.notice.text] : []));
  }

  /** A background sub-agent's end was noted (or it never started): its place is free. */
  private leaveBackground(parentId: string): void {
    const left = (this.backgroundPlaces.get(parentId) ?? 1) - 1;
    if (left > 0) this.backgroundPlaces.set(parentId, left);
    else this.backgroundPlaces.delete(parentId);
  }

  /**
   * Runs a sub-agent's one turn and returns its report, or SUBAGENT_STOPPED. `signal` stops it: its parent's stop, or its
   * own. A sub-agent stopped (or never started) before its turn came gives its place back without running.
   */
  private async runChild(child: SessionSummary, prompt: string, signal: AbortSignal, budget: { subagents: number } | undefined, chain = 0): Promise<ToolOutput> {
    const unstarted = () => {
      if (budget) budget.subagents--;
      return SUBAGENT_STOPPED;
    };
    // As many sub-agents work at once as their model's server answers requests; the rest wait their turn here,
    // so a one-slot server finishes one sub-agent (with its prompt cache warm) before the next (providers/scheduler.ts).
    const ref = child.model ?? this.defaultModel(child);
    let release = () => {};
    try {
      if (ref && this.deps.models.agentTurn) release = await this.deps.models.agentTurn(ref, signal, (ahead) => this.emit(child.id, { type: 'queued', ahead }), (await this.deps.repo.getRow(child.id))?.userId);
    } catch {
      return unstarted();
    }
    if (signal.aborted) {
      release();
      return unstarted();
    }
    const stop = () => void this.stop(child.id);
    signal.addEventListener('abort', stop, { once: true });
    // The sub-agent spends from the same budget: the whole tree counts.
    if (budget) this.budgets.set(child.id, budget);
    try {
      await this.send(child.id, [{ type: 'text', text: prompt }]);
      // Its messages to the parent continue the chain of the turn that started it.
      this.chains.set(child.id, chain);
      await this.settle(child.id);
    } finally {
      // Messages that came during its last reply stay for `takeUnread`, which hands them back with the report.
      this.chains.delete(child.id);
      signal.removeEventListener('abort', stop);
      this.budgets.delete(child.id);
      // A sub-agent runs once: the instruction files its tools found are no longer needed.
      this.nested.delete(child.id);
      release();
    }
    const { messages } = await this.deps.repo.branch(child.id);
    const last = messages.at(-1);
    if (signal.aborted || last?.stopReason === 'aborted') return SUBAGENT_STOPPED;
    const textOf = (m: Message) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    // At its step cap the run ends after a tool round, with the error on its last reply: what it wrote last is all there is.
    if (messages.findLast((m) => m.role === 'assistant')?.error?.code === 'max_steps') {
      const said = messages.filter((m) => m.role === 'assistant').map(textOf).findLast(Boolean);
      return { content: [{ type: 'text', text: said ? `${STEP_LIMIT_REACHED} Its last message:\n\n${said}` : STEP_LIMIT_REACHED }], isError: true };
    }
    if (last?.error) return { content: [{ type: 'text', text: `The sub-agent failed: ${last.error.message}` }], isError: true };
    const report = last?.role === 'assistant' ? textOf(last) : '';
    return { content: [{ type: 'text', text: report || 'The sub-agent finished without a report.' }] };
  }

  /**
   * Points the parent's tool call at its child session, so the transcript can follow the sub-agent. The parallel Agent
   * calls of one message link one after another: each rewrites the message, and would otherwise undo the others' links.
   */
  private async linkChild(messageId: string, callId: string, childSessionId: string): Promise<void> {
    const before = this.linking.get(messageId);
    const linked = (async () => {
      await before;
      const message = await this.deps.repo.getMessage(messageId);
      const index = message?.parts.findIndex((p) => p.type === 'tool_call' && p.id === callId) ?? -1;
      if (!message || index < 0) return;
      const part = { ...(message.parts[index] as ToolCallPart), childSessionId };
      const parts = message.parts.map((p, i) => (i === index ? part : p));
      await this.deps.repo.updateMessage(messageId, { parts });
      this.emit(message.sessionId, { type: 'part', messageId, index, part });
    })();
    const done = linked.catch(() => undefined);
    this.linking.set(messageId, done);
    try {
      await linked;
    } finally {
      if (this.linking.get(messageId) === done) this.linking.delete(messageId);
    }
  }

  /**
   * WebFetch's `prompt`, answered by the small model (or the conversation's, when the small one would make their
   * server swap models); null when none is set so the main model reads the page.
   */
  private async answerFromPage(content: string, prompt: string, sessionId: string, signal: AbortSignal): Promise<string | null> {
    const session = await this.requireSession(sessionId);
    const model = await this.smallModel(session.model);
    if (!model) return null;
    // Over a usage limit the page goes to the main model instead, whose own next request is refused.
    if (!(await this.backgroundAllowed(session.userId))) return null;
    return collectText(model, {
      system: [{ text: template('web-fetch', this.deps.promptOverrides()) }],
      user: `<page>\n${escapeTags(content)}\n</page>\n\nQuestion: ${prompt}`,
      maxOutputTokens: Math.min(model.info.maxOutput, 4000),
      signal,
      queue: { priority: session.parentSessionId ? 'subagent' : 'foreground' },
      onUsage: (usage) => this.deps.recordUsage({ model: model.info, sessionId, userId: session.userId, mode: session.mode, usage }),
    });
  }

  /** The model for helper work next to `current`: `ref`, unless that would make their shared server swap models. */
  private helperModel(ref: string, current: string): string {
    return this.deps.models.avoidSwap?.(ref, current) ?? ref;
  }

  /** The small model next to `current` when set and usable; null lets the conversation's model do the work. */
  private async smallModel(current: string | null): Promise<ResolvedModel | null> {
    const ref = this.deps.settings().models.defaults.small;
    if (!ref) return null;
    return firstUsableModel(this.deps.models, [current ? this.helperModel(ref, current) : ref, ref]);
  }

  /**
   * Co-op: the lane a session's turn runs in, when it isn't the session's own. A guest's turns keep a system prompt of
   * their own (their model, their tools), so turns that alternate between people don't rebuild one prompt each time and
   * lose its cache. The host's turns use the session's own.
   */
  private laneOf(sessionId: string): string | null {
    const actor = this.actors.get(sessionId);
    return actor?.shared && actor.participant && actor.participant.role !== 'host' ? actor.participant.id : null;
  }

  private async storedSnapshot(sessionId: string): Promise<SystemSnapshot | null> {
    const lane = this.laneOf(sessionId);
    const blob = lane ? await this.deps.repo.lane(sessionId, lane) : (await this.requireSession(sessionId)).systemSnapshot;
    return blob ? (JSON.parse(await this.deps.blobs.readText(blob)) as SystemSnapshot) : null;
  }

  /**
   * The session's frozen system prompt (docs/PROMPTS.md §1.6). With `rebuild` it is built again when the tier, the
   * model, the person's safeguards or the tool set changed; a run's notes then announce the change.
   */
  private async systemFor(row: SessionRow, info: ModelInfo, tools: DescribedTool[], stored: SystemSnapshot | null, rebuild: boolean): Promise<SystemSnapshot> {
    const overrides = this.deps.promptOverrides();
    const person = await this.deps.person(row.userId);
    // Co-op: nothing of the host's own goes into a shared session's prompt (no memory, name or personal instructions),
    // and the safeguards are the strictest any participant's admin set for them.
    const shared = (await this.deps.coop?.isShared(row.id)) ?? false;
    let guard = person.safeguards;
    if (shared && guard !== 'on') {
      for (const p of await this.deps.coop!.list(row.id)) {
        const userId = participantUserId(p.id);
        if (userId && userId !== row.userId && (await this.deps.person(userId)).safeguards === 'on') guard = 'on';
      }
    }
    const safeguards = safeguardsBlock(this.deps.settings().safeguards, guard, info.tier, overrides);
    const live = tools.filter((t) => t.name.startsWith('mcp__')).map(toolDef);
    // Kept while the set of connector tools and the tier stay the same: a compact prompt may have cut their descriptions.
    const known = stored?.tier === info.tier ? (stored.mcpTools ?? []) : [];
    const frozen = known.length === live.length && live.every((t) => known.some((k) => k.name === t.name)) ? known : live;
    const sent = (mcpTools: ToolDef[]) => tools.map((t) => mcpTools.find((m) => m.name === t.name) ?? toolDef(t));
    const hash = (defs: ToolDef[]) => createHash('sha256').update(JSON.stringify(defs)).digest('hex');
    // The person's memory as it is now: a change to it rebuilds the prompt at the next turn.
    const memory = this.deps.memory && !shared ? await this.deps.memory.digest(row, await this.memoryAccess(row), { tier: info.tier, has: (name) => tools.some((t) => t.name === name) }).catch(() => null) : null;
    const memoryHash = memory ? createHash('sha256').update(memory).digest('hex') : '';
    // The model's own system prompt (Admin › Models): editing it rebuilds the prompt at the next turn.
    const modelPrompt = this.deps.settings().models.overrides[info.ref]?.systemPrompt?.trim() ?? '';
    const modelPromptHash = modelPrompt ? createHash('sha256').update(modelPrompt).digest('hex') : '';
    const current =
      stored &&
      stored.tier === info.tier &&
      (stored.size ?? null) === (info.promptSize === 'max' ? 'max' : null) &&
      stored.modelRef === info.ref &&
      stored.safeguardsHash === (safeguards?.hash ?? '') &&
      stored.toolsetHash === hash(sent(frozen)) &&
      (stored.memoryHash ?? '') === memoryHash &&
      (stored.modelPromptHash ?? '') === modelPromptHash;
    if (stored && (current || !rebuild)) return stored;

    const skills = ((await this.deps.extensions?.(row))?.skills ?? []).filter((s) => !s.disableModelInvocation);
    // About 1% of the context window, at four characters a token, but room for a few skills at least.
    const skillBudget = Math.max(2000, info.contextLength * 0.04);
    // A merged chat describes its folder once it has one; its own sandbox isn't the person's folder, and isn't named.
    const code = row.mode === 'chat' && !(this.unified(row) && !(await this.inSandbox(row))) ? null : await this.deps.codeContext?.(row);
    const date = this.date(row.userId);
    // A fresh temporary chat knows nothing about the person, as on a new install; admin text and safeguards stay. Nor does
    // a co-op session: what it knows is shared with everyone in it.
    const personal = usesPersonalContext(row) && !shared;
    const context: PromptContext = {
      mode: this.unified(row) ? 'chat' : row.mode,
      tier: info.tier,
      ...(info.promptSize ? { size: info.promptSize } : {}),
      model: modelFacts(info, this.deps.settings().providers.find((p) => p.id === info.providerId)),
      date: date.long,
      timeZone: this.timeZone(row.userId),
      tools,
      promptedTools: info.capabilities.tools === 'prompted',
      hasEffortControl: info.capabilities.reasoning === 'effort' || info.capabilities.reasoning === 'budget',
      personalization: personal ? person.prefs.personalization : defaultUserPrefs().personalization,
      profileName: personal ? person.prefs.callMe.trim() || person.name : '',
      project: personal && row.projectId && (!row.parentSessionId || isSideChat(row)) ? await this.projectContext(row.projectId) : null,
      subagent: row.parentSessionId !== null && !isSideChat(row),
      ...(row.parentSessionId && !isSideChat(row) ? { subagentFacts: { name: row.title, sessionId: row.id, parentTitle: (await this.deps.repo.getRow(row.parentSessionId))?.title ?? '' } } : {}),
      ...(await this.definedAgentPrompt(row)),
      skills: renderSkillList(skills, skillBudget),
      organization: this.deps.settings().prompts.organizationInstructions,
      ...(modelPrompt ? { modelPrompt } : {}),
      ...(code ? { workspace: code.workspace, instructions: personal ? code.instructions : code.instructions.filter((f) => f.kind !== 'personal') } : {}),
      ...(safeguards ? { safeguards } : {}),
      ...(memory ? { memory } : {}),
      overrides,
    };
    // Small local windows: the compact tier's system prompt and tools share one budget (docs/PROMPTS.md §1.8).
    const { blocks, mcpTools, trimmed } =
      info.tier === 'compact' ? fitCompactBudget(context, sent(frozen), renderSkillList(skills, skillBudget, { namesOnly: true })) : { blocks: buildSystemPrompt(context), mcpTools: frozen, trimmed: [] };
    const snapshot: SystemSnapshot = {
      version: PROMPT_VERSION,
      tier: info.tier,
      ...(info.promptSize === 'max' ? { size: 'max' as const } : {}),
      modelRef: info.ref,
      safeguardsHash: safeguards?.hash ?? '',
      toolsetHash: hash(sent(mcpTools)),
      date: date.iso,
      blocks,
      skills: skills.map((s) => s.name),
      mcpTools,
      ...(trimmed.length ? { trimmed } : {}),
      ...(memoryHash ? { memoryHash } : {}),
      ...(modelPromptHash ? { modelPromptHash } : {}),
    };
    const blob = await this.deps.blobs.putText(JSON.stringify(snapshot), 'application/json');
    const lane = this.laneOf(row.id);
    if (lane) await this.deps.repo.setLane(row.id, lane, blob.sha256);
    else await this.deps.repo.update(row.id, { systemSnapshot: blob.sha256 });
    return snapshot;
  }

  private async projectContext(projectId: string): Promise<ProjectContext | null> {
    const project = await this.deps.projects.get(projectId);
    if (!project) return null;
    // Selected by the token estimate stored at upload, so the project view can show the same selection.
    const files: ProjectContext['files'] = [];
    for (const f of projectFilesInPrompt(await this.deps.files.forProject(projectId))) files.push({ name: f.name, text: await this.textOf(f.blob, f.mime) });
    return { name: project.name, instructions: project.instructions, files };
  }

  /**
   * A PDF's first pages as pictures in the blob store, for a model that sees images but doesn't read PDFs: its text
   * alone loses what is drawn (a worksheet's tasks, a scan, a form). Null when it can't be drawn (locked, broken).
   */
  private pdfPagesOf(blob: string): Promise<{ total: number; blobs: string[] } | null> {
    let drawn = this.drawnPages.get(blob);
    if (!drawn) {
      drawn = (async () => {
        const { total, pages } = await renderPdfPages(await this.deps.blobs.read(blob));
        const blobs: string[] = [];
        for (const page of pages) blobs.push((await this.deps.blobs.put(page.png, 'image/png')).sha256);
        return { total, blobs };
      })().catch(() => null);
      this.drawnPages.set(blob, drawn);
    }
    return drawn;
  }

  private async textOf(blob: string, mime: string): Promise<string> {
    const cached = this.extracted.get(blob);
    if (cached !== undefined) return cached;
    const { text } = await extractText(await this.deps.blobs.read(blob), mime);
    this.extracted.set(blob, text);
    return text;
  }

  /** Adapts stored history to what the model can consume; tool results longer than `resultChars` keep their start and end. */
  private async prepareHistory(history: Message[], info: ModelInfo, resultChars: number, imageIds = false, senders?: Map<string, { name: string; host: boolean }>): Promise<Message[]> {
    const out: Message[] = [];
    // A model with no eyes still gets the ids, so it can have an attached image edited.
    const unseen = (sha: string) => ({ type: 'text' as const, text: `[An image${imageIds ? ` (${imageId(sha)})` : ''} was attached, but this model cannot view images.]` });
    for (const m of history) {
      const parts: Part[] = [];
      for (const p of m.parts) {
        // Atelier's own notes; whatever they quote was escaped when they were written. A part that only records state is silent.
        if (p.type === 'context') {
          if (p.text) parts.push({ type: 'text', text: `<context-update>\n${p.text}\n</context-update>` });
        } else if (p.type === 'text' && m.role === 'user') parts.push({ type: 'text', text: escapeTags(p.text) });
        else if (p.type === 'image' && !info.capabilities.vision) parts.push(unseen(p.blob));
        // Tool results carry images too (screenshots, Read, connectors, generated ones): a model that can't see them
        // would have the whole request refused.
        else if (p.type === 'tool_result' && !info.capabilities.vision && p.content.some((c) => c.type === 'image')) parts.push({ ...p, content: p.content.map((c) => (c.type === 'image' ? { type: 'text' as const, text: `[An image${imageIds ? ` (${imageId(c.blob)})` : ''}, which this model cannot view.]` } : c)) });
        // An image a tool brought in (Read, a screenshot) gets an id too, so it can be edited or saved. GenerateImage says its own.
        else if (p.type === 'tool_result' && imageIds && !p.generated && p.content.some((c) => c.type === 'image')) parts.push({ ...p, content: p.content.flatMap((c) => (c.type === 'image' ? [c, { type: 'text' as const, text: `[Image ${imageId(c.blob)}]` }] : [c])) });
        else if (p.type === 'document' && !(p.mime === 'application/pdf' && info.capabilities.pdf)) {
          // In the folder too (attachments.ts): its path, for the tools.
          const at = p.path ? ` path="${escapeAttr(p.path)}"` : '';
          // A model with eyes sees the pages too: the text layer of a worksheet or scan holds little of it.
          const drawn = p.mime === 'application/pdf' && info.capabilities.vision ? await this.pdfPagesOf(p.blob) : null;
          if (drawn?.blobs.length) {
            const more = drawn.total > drawn.blobs.length ? ` The first ${drawn.blobs.length} of its ${drawn.total} pages are shown as pictures${p.path ? '; Read the file with `pages` for others' : ''}.` : ' Its pages are shown as pictures.';
            parts.push(
              { type: 'text', text: `<document name="${escapeAttr(p.name)}"${at}>\n${escapeTags(await this.textOf(p.blob, p.mime))}\n</document>\n[${escapeTags(p.name)}: the text above is only its text layer.${more}]` },
              ...drawn.blobs.map((sha) => ({ type: 'image' as const, mime: 'image/png', blob: sha })),
            );
            continue;
          }
          parts.push(
            canExtractText(p.mime)
              ? { type: 'text', text: `<document name="${escapeAttr(p.name)}"${at}>\n${escapeTags(await this.textOf(p.blob, p.mime))}\n</document>` }
              : p.path
                ? { type: 'text', text: `[Attached file ${escapeTags(p.name)} (${p.mime}), saved in the folder as ${escapeTags(p.path)}: open, unpack or convert it there with the tools.]` }
                : { type: 'text', text: `[Attached file ${escapeTags(p.name)} (${p.mime}) cannot be read by this model.]` },
          );
        } else if (p.type === 'document' && p.path) {
          // A PDF the model reads itself, and its copy in the folder.
          parts.push(p, { type: 'text', text: `[${escapeTags(p.name)} is also saved in the folder as ${escapeTags(p.path)}.]` });
        } else {
          parts.push(p);
          if (p.type === 'image' && imageIds) parts.push({ type: 'text', text: `[Image ${imageId(p.blob)}]` });
        }
      }
      // Co-op: who wrote it, first, in a tag their own (escaped) text can't produce.
      // A message from someone who left keeps a name of its own: never the host's.
      const sender = senders && m.role === 'user' && m.kind === 'normal' ? (m.author ? (senders.get(m.author) ?? { name: 'someone who left', host: false }) : senders.get('')) : undefined;
      // After Atelier's own notes at the front of the message, before the person's words.
      // (A person's own text is escaped, so only Atelier's notes start with the tag.)
      const words = parts.findIndex((p) => !(p.type === 'text' && p.text.startsWith('<context-update>')));
      if (sender) parts.splice(words === -1 ? parts.length : words, 0, { type: 'text', text: senderTag(sender.name, sender.host) });
      out.push({ ...m, parts });
    }
    // Computer use keeps the newest screenshots only (a compact model sees one), and old generated images leave too.
    const compact = info.tier === 'compact';
    return answerDanglingToolCalls(capToolResults(keepRecentGenerated(keepRecentScreenshots(out, compact ? 1 : 3), compact ? 1 : 4), resultChars));
  }

  // ------------------------------------------------------- context, compaction, titles

  /**
   * The system prompt, tools and window budget a session's requests are built with. Tools come in a fixed order with
   * descriptions for the model's tier, and connector tools as the snapshot froze them, so the prefix stays cacheable.
   * `rebuild`: a run may replace a stale snapshot; measuring and compacting use the stored one.
   */
  private async requestContext(session: SessionRow, model: ResolvedModel, signal: AbortSignal, rebuild: boolean): Promise<RequestContext> {
    const { info } = model;
    // `none`: the model can't call tools at all, natively or prompted (set per model in Settings › Admin › Models).
    // Compact-tier models (small, local) keep to the core tools: a leaner prompt, and they rarely start background work.
    const side = isSideChat(session);
    const all = side ? sideChatTools(session.mode, await this.toolsFor(session)) : await this.toolsFor(session);
    // A chat with the file tools (its sandbox or a folder) carries the task part, so it leaves out more to fit; one
    // without them (no sandbox on this server) keeps inline visuals.
    const skips = this.unified(session) && all.some((t) => t.name === 'Write') ? COMPACT_MERGED_SKIPS : COMPACT_SKIPS;
    const offered = info.capabilities.tools === 'none' ? [] : orderTools(all.filter((t) => !(info.tier === 'compact' && skips.has(t.name))));
    const names = new Set(offered.map((t) => t.name));
    const described = offered.map((t) => compactConnector(describeTool(t, { tier: info.tier, mode: session.mode, has: (name) => names.has(name) }), info.tier));
    const previous = await this.storedSnapshot(session.id);
    const snapshot = await this.systemFor(session, info, described, previous, rebuild);
    const frozen = new Map((snapshot.mcpTools ?? []).map((t) => [t.name, t]));
    const describedTools = described.map((t) => {
      const def = frozen.get(t.name);
      return def ? { ...t, description: def.description, inputSchema: def.inputSchema } : t;
    });
    // Connector tools ask what the step is for too. Added after the snapshot froze them, so it keeps what their server sent.
    const asking = info.tier === 'compact' ? describedTools : describedTools.map(withStepField);
    const deferred = shouldDeferConnectors(describedTools) ? deferConnectors(asking, await this.deps.repo.history(session.id)) : null;
    const tools = deferred?.tools ?? asking;
    const toolDefs = (deferred?.available() ?? tools).map(toolDef);
    const system = snapshot.blocks;
    const effort = this.resolveEffort(session, info);
    // A thinking switch or a model without levels sends High or nothing for Ultracode, and still works as it.
    const ultracode = shownEffort(session.effort as Effort | null, info, session.mode, this.effortOptions(session)) === 'ultracode';
    // Mistral counts a reply's reasoning toward its output limit, and its reasoning models (GLM above all) can reason
    // past 32k tokens before they write a word: the reply is then cut off with nothing in it. Vibe, Mistral's own
    // client, sets no limit there; a turn gets the model's own maximum (within the room the context has left, below).
    const reasoningIsOutput = (model.adapter.type === 'mistral' || model.adapter.type === 'mistral-vibe') && info.capabilities.reasoning !== 'none';
    const maxOutputTokens = reasoningIsOutput ? info.maxOutput : Math.min(info.maxOutput, outputCap(ultracode ? 'ultracode' : effort));
    const limit = info.contextLength;
    return {
      sessionId: session.id,
      model,
      system,
      snapshot,
      previous,
      tools,
      ...(deferred ? { availableTools: deferred.available } : {}),
      toolDefs,
      effort,
      ultracode,
      maxOutputTokens,
      fixedTokens: Math.ceil(requestChars(requestSize(system, toolDefs, [])) / DEFAULT_CHARS_PER_TOKEN),
      threshold: compactThreshold(limit, this.deps.settings().context.autoCompactAt, outputReserve(limit, maxOutputTokens)),
      signal,
      ...(side ? { mainSessionId: session.parentSessionId! } : {}),
    };
  }

  /**
   * What the next request sends (ARCHITECTURE §8), checked before every request of a turn: compacted first when it
   * would pass the threshold, and as a last resort with older tool results left out. Announces the context it fills.
   */
  private async prepareRequest(run: RequestContext): Promise<PreparedRequest> {
    await this.deliverNotices(run.sessionId);
    await this.takeOutbox(run.sessionId, run.signal);
    await this.deliverArtifactStates(run);
    if (run.availableTools) {
      run.toolDefs = run.availableTools().map(toolDef);
      run.fixedTokens = Math.ceil(requestChars(requestSize(run.system, run.toolDefs, [])) / DEFAULT_CHARS_PER_TOKEN);
    }
    let messages = await this.forModel(run);
    let usage = await this.measure(run, messages);
    const midReply = (run.requests = (run.requests ?? 0) + 1) > 1;
    if (usage.used > run.threshold && midReply) {
      // In the middle of a reply, first leave out tool output the model has already read (oldest first, never the
      // newest round) instead of stopping to summarize. Clearing down to well under the threshold keeps the same
      // results cleared for the next requests, so a local server's prompt cache stays valid between them.
      messages = stubOldResults(messages, Math.ceil((usage.used - run.threshold * MID_REPLY_TARGET) * usage.charsPerToken));
      usage = await this.measure(run, messages, false);
    }
    // Co-op: a summary is for everyone and stays, so only the host's turns write one. A guest's model whose window is
    // smaller sees the newest part of the conversation instead, for this request only.
    const guestLane = !!this.laneOf(run.sessionId);
    if (usage.used > run.threshold && !run.compactionFailed && !guestLane && (await this.autoCompact(run))) {
      messages = await this.forModel(run);
      usage = await this.measure(run, messages);
      run.futileCompactions = usage.used > run.threshold * FUTILE_FILL ? (run.futileCompactions ?? 0) + 1 : 0;
    }
    if (usage.used > run.threshold) {
      messages = stubOldResults(messages, Math.ceil((usage.used - run.threshold) * usage.charsPerToken));
      usage = await this.measure(run, messages, false);
    }
    if (guestLane && usage.used > run.threshold) {
      messages = messages.slice(tailStart(messages, Math.max(0, (run.threshold - run.fixedTokens) * usage.charsPerToken)));
      usage = await this.measure(run, messages, false);
    }
    this.emit(run.sessionId, { type: 'context', context: usage });
    return { messages, maxOutputTokens: Math.max(256, Math.min(run.maxOutputTokens, usage.limit - usage.used)) };
  }

  /**
   * What the person picked in an artifact's page since the model last saw it (the page reports on every change, nobody
   * presses Save): told before the next request, so with their next message, or at the next step of a turn in progress.
   */
  private async deliverArtifactStates(run: RequestContext): Promise<void> {
    if (!run.tools.some((t) => t.name === 'artifact')) return;
    for (const entry of this.deps.artifacts.unseenStates(run.sessionId)) {
      const found = await this.deps.artifacts.get(entry.artifactId);
      this.deps.artifacts.markStateSeen(entry.artifactId);
      if (!found) continue;
      const report = renderArtifactState(found.summary.title, entry, found.summary.version, (this.deps.now?.() ?? new Date()).getTime());
      // Hidden like the lead-in note: it is for the model, and the transcript showed it as a muted line in the middle of a reply.
      await this.addContextMessage(run.sessionId, { type: 'context', text: renderNote('notes/artifact-state', { report }, this.deps.promptOverrides(), run.tools.map((t) => t.name)), notice: { kind: 'nudge' } });
    }
  }

  /** The model-visible history as a request sends it. */
  private async forModel(run: RequestContext): Promise<Message[]> {
    const { resultChars, tailChars } = roomBudgets(run.threshold - run.fixedTokens);
    const history = await this.deps.repo.history(run.sessionId);
    const sent = run.mainSessionId ? withSideChatNote(history, await this.mainConversation(run.mainSessionId, tailChars)) : history;
    return this.prepareHistory(sent, run.model.info, resultChars, run.tools.some((t) => t.name === 'GenerateImage' || t.name === 'SaveImage' || t.name === 'GenerateVideo'), await this.senders(run.sessionId));
  }

  /** A side chat's note: the main conversation as it stands, its reply in progress too, in at most `maxChars`. */
  private async mainConversation(mainId: string, maxChars: number): Promise<string> {
    const main = await this.requireSession(mainId);
    const live = this.live.get(mainId);
    const history = (await this.deps.repo.history(mainId)).map((m) => (m.id === live?.messageId ? { ...m, parts: [...live.parts] } : m));
    return sideChatNote({ title: main.title, running: this.runs.has(mainId), transcript: mainTranscript(history, maxChars) }, this.deps.promptOverrides());
  }

  /**
   * `/btw`: a side chat beside `parentId` (ARCHITECTURE › Side chats), asking `question` at once when there is one. It
   * runs on its own, whatever the main session is doing, and never waits for it.
   */
  async startSideChat(parentId: string, question?: string): Promise<SessionSummary> {
    const parent = await this.requireSession(parentId);
    if (parent.parentSessionId) throw new Error('A side chat belongs to a main session.');
    const text = question?.trim() ?? '';
    const child = await this.deps.repo.create({
      mode: parent.mode,
      userId: parent.userId,
      projectId: parent.projectId,
      workspaceId: parent.workspaceId,
      model: parent.model,
      effort: SIDE_CHAT_EFFORT,
      permissionMode: parent.permissionMode,
      parentSessionId: parent.id,
      ...(text ? { title: sideChatTitle(text) } : {}),
      overrides: { [SIDE_CHAT_KEY]: true, thinking: parent.overrides.thinking !== false, originClient: parent.overrides.originClient, remoteControl: parent.overrides.remoteControl !== false },
    });
    if (text) await this.send(child.id, [{ type: 'text', text }]);
    return (await this.deps.repo.get(child.id)) ?? child;
  }

  /** A main session's side chats, oldest first. */
  async sideChats(parentId: string): Promise<SessionSummary[]> {
    return (await this.deps.repo.children(parentId)).filter(isSideChat).map((row) => toSummary(row));
  }

  /** How much of the window `messages` fill; close to the threshold the provider counts, where it can cheaply. */
  private async measure(run: RequestContext, messages: Message[], count = true): Promise<ContextUsage> {
    const { info, adapter } = run.model;
    const size = requestSize(run.system, run.toolDefs, messages);
    const opts = { model: info.ref, charsPerToken: this.calibration.charsPerToken(info.ref), limit: info.contextLength, threshold: run.threshold };
    let usage = contextUsage(size, messages, opts);
    if (count && adapter.countTokens && Math.abs(usage.used - run.threshold) <= run.threshold * 0.15) {
      const exact = await adapter
        .countTokens({
          model: info.modelId,
          system: run.system,
          messages,
          ...(run.toolDefs.length ? { tools: run.toolDefs } : {}),
          maxOutputTokens: run.maxOutputTokens,
          contextLength: info.contextLength,
          signal: AbortSignal.any([run.signal, AbortSignal.timeout(5_000)]),
        })
        .catch(() => null);
      if (exact && this.calibration.observe(info.ref, requestChars(size), exact)) {
        usage = contextUsage(size, messages, { ...opts, charsPerToken: this.calibration.charsPerToken(info.ref), exact });
      }
    }
    run.last = { size, messages, used: usage.used };
    return usage;
  }

  /** A reply's usage calibrates the estimates and gives the exact context, when its count is plausible. */
  private observeUsage(run: RequestContext, usage: Usage): void {
    if (!run.last) return;
    const { info } = run.model;
    const input = usage.input + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
    const counted = this.calibration.observe(info.ref, requestChars(run.last.size), input);
    const exact = (counted ? input : run.last.used) + usage.output;
    const opts = { model: info.ref, charsPerToken: this.calibration.charsPerToken(info.ref), limit: info.contextLength, threshold: run.threshold, exact };
    this.emit(run.sessionId, { type: 'context', context: contextUsage(run.last.size, run.last.messages, opts) });
  }

  /** The context window as the next request would fill it, for Code's context popover; null without a usable model. */
  async contextUsage(sessionId: string): Promise<ContextUsage | null> {
    const session = await this.requireSession(sessionId);
    const ref = session.model ?? this.defaultModel(session);
    const model = ref ? await this.deps.models.resolve(ref, session.userId).catch(() => null) : null;
    if (!model) return null;
    const run = await this.requestContext(session, model, AbortSignal.timeout(10_000), false);
    return this.measure(run, await this.forModel(run), false);
  }

  /** Compacts before a request that would pass the threshold, keeping the newest messages; false when it couldn't. */
  private async autoCompact(run: RequestContext): Promise<boolean> {
    // Summary after summary that leaves the window nearly full is going nowhere: the work doesn't fit this window.
    // Summaries that make room never count, however many a long task needs.
    if ((run.futileCompactions ?? 0) >= MAX_FUTILE_COMPACTIONS) throw new ContextLoopError(run.futileCompactions!);
    const tail = roomBudgets(run.threshold - run.fixedTokens);
    try {
      const compacted = await this.compactNow(run.sessionId, { signal: run.signal, current: run.model, tail, summaryTokens: tail.summaryTokens });
      if (compacted) {
        run.compactions = (run.compactions ?? 0) + 1;
        await this.hintNotes(run);
      }
      return compacted;
    } catch (error) {
      if (run.signal.aborted) return false;
      run.compactionFailed = true;
      const reason = error instanceof Error ? error.message : String(error);
      await this.addContextMessage(run.sessionId, `The conversation could not be summarized (${reason}). Older tool results are left out of what the model sees for the rest of this turn.`);
      return false;
    }
  }

  /** A session summarized several times loses detail each time: the model is told it can keep notes in a file (now and then, never on every summary). */
  private async hintNotes(run: RequestContext): Promise<void> {
    if (!run.tools.some((t) => t.name === 'Write')) return;
    const count = (await this.deps.repo.branch(run.sessionId)).messages.filter((m) => m.kind === 'compaction_summary').length;
    if (count < NOTES_HINT_AFTER || (count - NOTES_HINT_AFTER) % NOTES_HINT_EVERY !== 0) return;
    await this.addContextMessage(run.sessionId, renderNote('notes/many-compactions', { count: String(count) }, this.deps.promptOverrides(), run.tools.map((t) => t.name)));
  }

  /**
   * Summarizes the older part of the model-visible history into a summary node (ARCHITECTURE §8). With `tail`, the
   * newest messages within `tailChars` (as sent, results cut at `resultChars`) stay verbatim after it (auto-compaction);
   * without, everything does but a request still waiting for its answer. False when there was nothing new to summarize.
   */
  private async compactNow(
    sessionId: string,
    opts: { focus?: string; signal: AbortSignal; current: ResolvedModel; tail?: { tailChars: number; resultChars: number }; summaryTokens: number },
  ): Promise<boolean> {
    const session = await this.requireSession(sessionId);
    const history = await this.deps.repo.history(sessionId);
    const last = history.at(-1);
    // A "/compact" the person just sent is not a request left unanswered.
    const echo = last?.parts.some((p) => p.type === 'context' && p.notice?.kind === 'command');
    const waiting = last?.role === 'user' && last.kind !== 'compaction_summary' && !echo ? 1 : 0;
    const start = opts.tail ? tailStart(capToolResults(history, opts.tail.resultChars), opts.tail.tailChars, waiting) : history.length - waiting;
    const summarized = history.slice(0, start);
    if (!summarized.some((m) => m.kind !== 'compaction_summary')) return false;
    const state = renderState(await this.carriedState(session, summarized, history.slice(start)));
    // The handoff of the summary before this one goes to the summarizer to keep (compaction.ts, HANDOFF_HEADING).
    const earlier = handoffOf(summarized.findLast((m) => m.kind === 'compaction_summary'));
    this.emit(sessionId, { type: 'compacting', active: true });
    try {
      const written = await this.summarizeWith(session, opts.current, summarized, [state, earlier && handoffForSummarizer(earlier)].filter(Boolean).join('\n\n'), opts);
      const { model } = written;
      // A summarizer that wrote no handoff (or was cut off in it) leaves the earlier one as it was, never none.
      const { summary: text, handoff: fresh } = splitHandoff(written.text);
      const handoff = fresh ?? earlier;
      const through = summarized.at(-1)!.id;
      const tail = history[start];
      const stored = await this.storedSnapshot(sessionId);
      const carried = afterCompaction(
        {
          ...carriedReference(summarized),
          state: { ...(stored ? snapshotFacts(stored) : {}), ...announcedState(summarized) },
          models: new Map([[opts.current.info.ref, opts.current.info.displayName]]),
        },
        this.deps.promptOverrides(),
      );
      // The handoff goes last: everything after its heading is the handoff (handoffOf).
      const verbatim = [state, handoff && renderHandoff(handoff)].filter(Boolean).join('\n\n');
      const body = `This conversation was compacted. Summary of everything before this point:\n\n${text}${verbatim ? `\n\n## Carried over verbatim\n\n${verbatim}` : ''}`;
      // What it saved: the messages it replaces against its own size, in this model's characters per token.
      const perToken = this.calibration.charsPerToken(opts.current.info.ref) || DEFAULT_CHARS_PER_TOKEN;
      const saved = Math.max(0, Math.round((requestChars(requestSize([], [], summarized)) - body.length) / perToken));
      const summary = await this.deps.repo.insertMessage(
        {
          id: newId(),
          sessionId,
          parentId: through,
          role: 'user',
          parts: [{ type: 'text', text: body }, carried.type === 'context' ? { ...carried, notice: { kind: 'compaction', saved } } : carried],
          model,
          usage: null,
          stopReason: null,
          error: null,
          kind: 'compaction_summary',
          summarizesThroughId: through,
        },
        { setHead: !tail },
      );
      // The verbatim tail continues after the summary.
      if (tail) await this.deps.repo.reparent(tail.id, summary.id);
      this.contexts.delete(sessionId);
      this.emit(sessionId, { type: 'message', message: summary });
      this.emit(sessionId, { type: 'compacted', summaryMessageId: summary.id });
      return true;
    } finally {
      this.emit(sessionId, { type: 'compacting', active: false });
    }
  }

  /**
   * The summary from the small model, else the session's own, else the session's own again with chunks half the size.
   * A transcript longer than the summarizer's window goes in chunks (`summarize`).
   */
  private async summarizeWith(
    session: SessionRow,
    current: ResolvedModel,
    summarized: Message[],
    state: string,
    opts: { focus?: string; signal: AbortSignal; summaryTokens: number },
  ): Promise<{ text: string; model: string }> {
    const helper = await this.smallModel(current.info.ref);
    const small = helper && helper.info.ref !== current.info.ref ? helper : null;
    const queue: QueueOptions = { priority: session.parentSessionId ? 'subagent' : 'foreground', onWait: (ahead) => this.emit(session.id, { type: 'queued', ahead }) };
    const attempts = [...(small ? [{ model: small, scale: 1 }] : []), { model: current, scale: 1 }, { model: current, scale: 0.5 }];
    const system = render(template('compaction', this.deps.promptOverrides()), { focus: opts.focus ? `\nFocus especially on: ${opts.focus}` : '' });
    const blocks = summarized.map(renderForSummary);
    let failure: unknown = new Error('No summary was written');
    for (const { model, scale } of attempts) {
      if (opts.signal.aborted) break;
      const { info } = model;
      const summarizer = {
        contextLength: info.contextLength,
        // Never more than 4 characters a token: a summary request that overflows costs a whole attempt.
        charsPerToken: Math.min(this.calibration.charsPerToken(info.ref), DEFAULT_CHARS_PER_TOKEN),
        complete: (user: string, maxOutputTokens: number) =>
          collectText(model, {
            system: [{ text: system }],
            user,
            maxOutputTokens,
            signal: opts.signal,
            queue,
            onUsage: (usage) => this.deps.recordUsage({ model: info, sessionId: session.id, userId: session.userId, mode: session.mode, usage }),
          }),
      };
      try {
        const text = (await summarize(summarizer, blocks, state, Math.min(opts.summaryTokens, info.maxOutput, Math.floor(info.contextLength / 4)), scale)).trim();
        if (text) return { text, model: info.ref };
        failure = new Error('The summary came back empty');
      } catch (error) {
        failure = error;
      }
    }
    throw opts.signal.aborted ? new Error('Compaction was stopped') : failure;
  }

  /**
   * The current request (unless the verbatim tail has it: an earlier compaction may have summarized it already), the
   * todo list, changed files and skills loaded, kept verbatim.
   */
  private async carriedState(session: SessionRow, summarized: Message[], tail: Message[]): Promise<CarriedState> {
    const turn = await this.deps.repo.currentTurn(session.id);
    const request = turn && !tail.some((m) => m.id === turn) ? await this.deps.repo.getMessage(turn) : undefined;
    const files = new Set((await this.deps.checkpoints?.list(session.parentSessionId ?? session.id))?.flatMap((c) => c.paths));
    const skills = new Set<string>();
    for (const m of summarized) {
      for (const p of m.parts) {
        const input = p.type === 'tool_call' ? ((p.input ?? {}) as Record<string, unknown>) : {};
        if (p.type === 'tool_call' && (p.name === 'Write' || p.name === 'Edit') && typeof input.file_path === 'string') files.add(input.file_path);
        if (p.type === 'tool_call' && p.name === 'Skill' && typeof input.skill === 'string') skills.add(input.skill);
        if (p.type === 'context') for (const [, name] of p.text.matchAll(/^<skill name="([^"]+)">/gm)) skills.add(unescapeAttr(name!));
      }
    }
    return { request: request ? messageText(request.parts) : null, todos: session.todos as Todo[], files: [...files].slice(-50), skills: [...skills] };
  }

  /**
   * A short guess at the person's next message after a turn in Code or Cowork (their prefs' `code.suggestions`), from
   * what they usually say at this point and the reply: the small model's, or the conversation's own. Best-effort, at
   * background priority; a new turn cancels it.
   */
  private async suggestReply(sessionId: string, current: ResolvedModel): Promise<void> {
    const controller = new AbortController();
    this.suggesting.get(sessionId)?.abort();
    this.suggesting.set(sessionId, controller);
    try {
      const session = await this.requireSession(sessionId);
      if (!(await this.deps.person(session.userId)).prefs.code.suggestions) return;
      const { messages } = await this.deps.repo.branch(sessionId);
      const said = messages.flatMap((m) => (m.role === 'user' && m.kind === 'normal' ? [messageText(m.parts).trim()] : [])).filter(Boolean).slice(-SUGGESTION_HISTORY);
      const reply = messages.findLast((m) => m.role === 'assistant' && messageText(m.parts).trim());
      if (!said.length || !reply) return;
      const model = (await this.smallModel(current.info.ref)) ?? current;
      if (!(await this.backgroundAllowed(session.userId))) return;
      const text = await collectText(model, {
        system: [{ text: template('suggestion', this.deps.promptOverrides()) }],
        user: `The person's messages so far, oldest first:\n${said.map((m) => `- ${m.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')}\n\nThe assistant's last reply:\n${messageText(reply.parts).slice(-3000)}`,
        maxOutputTokens: 300,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2 * 60_000)]),
        queue: { priority: 'background', timeoutMs: 60_000, owner: sessionId },
        onUsage: (usage) => this.deps.recordUsage({ model: model.info, sessionId, userId: session.userId, mode: session.mode, usage }),
      });
      const suggestion = sanitizeSuggestion(text);
      // A new turn aborts this request (`dropSuggestion`); the turn that asked for it may still be finishing.
      if (!suggestion || controller.signal.aborted) return;
      this.suggestions.set(sessionId, suggestion);
      this.emit(sessionId, { type: 'suggestion', text: suggestion });
    } catch {
      // Suggestions are best-effort: the box keeps its usual placeholder.
    } finally {
      if (this.suggesting.get(sessionId) === controller) this.suggesting.delete(sessionId);
    }
  }

  /** A file the model names for a web page (Browser `upload`): of the conversation, or in the session's folder. */
  private async uploadFile(ref: string, deps: PictureDeps, ctx: ToolContext): Promise<{ name: string; mime: string; bytes: Uint8Array }> {
    const id = ref.trim().replace(/^atelier-image:/, '');
    const read = async (blob: string) => this.deps.blobs.read(blob).catch(() => null);
    if (/^(img|aud)_/.test(id)) {
      const known = await deps.known(ctx.sessionId, id);
      const bytes = known && (await read(known.blob));
      if (!bytes) throw new Misuse(`There's no picture or sound ${id} in this conversation.`);
      return { name: `${id}.${known.mime.split('/')[1]?.replace('jpeg', 'jpg').replace(/\+.*$/, '') ?? 'bin'}`, mime: known.mime, bytes };
    }
    // The file as the person attached it, also in a chat without a folder; the latest of that name.
    const attached = (await this.deps.repo.history(ctx.sessionId)).flatMap((m) => m.parts).findLast((p) => p.type === 'document' && (p.name === ref || p.path === ref));
    const given = attached?.type === 'document' ? await read(attached.blob) : undefined;
    if (attached?.type === 'document' && given) return { name: attached.name, mime: attached.mime, bytes: given };
    const name = ref.split(/[\\/]/).at(-1)!;
    return { name, mime: fileMime(name), bytes: await folderFile(deps, ref, ctx) };
  }

  /** A file from a web page (Browser `download`), put where attached files go: the folder, or a chat's sandbox, made for it. */
  private async keepDownload({ name, mime, bytes }: { name: string; mime: string; bytes: Uint8Array }, sessionId: string): Promise<string> {
    const session = await this.requireSession(sessionId);
    const folder =
      (session.workspaceId ? await this.deps.attachmentFolder?.(session) : null) ??
      (this.deps.chatSandbox && this.deps.chatSandboxAvailable?.(session) ? { workspace: await this.sandboxWithFiles(sessionId), scratch: true } : null);
    if (!folder) throw new Misuse('This chat has no folder to put a file in.');
    const [placed] = await placeAttachments(
      folder.workspace,
      {
        scratch: folder.scratch,
        untrusted: true,
        read: async () => bytes,
        onError: (_name, e) => {
          throw e;
        },
      },
      [{ type: 'document', name, mime, blob: '' }],
    );
    if (placed?.type !== 'document' || !placed.path) throw new Error(`${name} couldn't be put into the chat's folder.`);
    return placed.path;
  }

  /** Ends a session's control of the computer, if it has it, as its turn ends or waits on the person; best-effort. */
  private async releaseComputer(sessionId: string, waiting?: PendingInteraction['kind']): Promise<void> {
    // The glow in the browser's tabs fades, and those the reply only looked something up in close.
    await this.browserTool?.endTurn(sessionId, !!waiting).catch(() => undefined);
    if (!this.deps.computer) return;
    const session = await this.deps.repo.getRow(sessionId);
    if (!session || (session.mode !== 'code' && !this.asTask(session)) || session.parentSessionId) return;
    const done = waiting ? this.deps.computer.call(session, 'turn.wait', { kind: waiting }) : this.deps.computer.call(session, 'turn.end', {});
    await done.catch(() => undefined);
  }

  private dropSuggestion(sessionId: string): void {
    this.suggesting.get(sessionId)?.abort();
    this.suggesting.delete(sessionId);
    if (this.suggestions.delete(sessionId)) this.emit(sessionId, { type: 'suggestion', text: null });
  }

  /** `from`: how many of the person's first messages it reads (one for the first title, three when it is made again). */
  private async generateTitle(sessionId: string, current: ResolvedModel, from = 1): Promise<void> {
    this.titling.add(sessionId);
    try {
      const { messages } = await this.deps.repo.branch(sessionId);
      const asked = messages.filter((m) => m.role === 'user' && m.kind === 'normal').slice(0, from);
      const firstUser = asked[0];
      if (!firstUser) return;
      const userText = messageText(firstUser.parts) || '(attachment)';
      const prompt = from === 1 ? `First message:\n${userText.slice(0, 2000)}` : `The person's messages so far:\n\n${asked.map((m) => (messageText(m.parts) || '(attachment)').slice(0, 1200)).join('\n\n---\n\n')}`;
      const small = (await this.smallModel(current.info.ref)) ?? current;
      const row = await this.deps.repo.getRow(sessionId);
      const ask = async (model: ResolvedModel) => {
        // Over a usage limit the title is the first words of the message; the person's own turn is what gets the error.
        if (!(await this.backgroundAllowed(row?.userId ?? null))) return '';
        return collectText(model, {
          system: [{ text: template('title', this.deps.promptOverrides()) }],
          user: prompt,
          maxOutputTokens: 400,
          // A short request that goes ahead of the queue; once it runs, 30 seconds is plenty.
          signal: AbortSignal.timeout(5 * 60_000),
          queue: { priority: 'urgent', timeoutMs: 30_000, owner: sessionId },
          onUsage: (usage) => this.deps.recordUsage({ model: model.info, sessionId, userId: row?.userId ?? null, mode: row?.mode ?? 'chat', usage }),
        });
      };
      // A failing small model falls back to the chat's model, then to the first words of the message.
      const generated = await ask(small).catch(() => (small === current ? '' : ask(current).catch(() => '')));
      const title = sanitizeTitle(generated) || (from === 1 ? sanitizeTitle(userText.split(/\s+/).slice(0, 6).join(' ')) : '');
      if (!title) return;
      // Renamed by the person meanwhile: their name stays.
      const now = await this.deps.repo.getRow(sessionId);
      if (!now || (from > 1 && now.title !== now.overrides[AUTO_TITLE_KEY])) return;
      if (title === now.title) return;
      const summary = await this.deps.repo.update(sessionId, { title, overrides: { ...now.overrides, [AUTO_TITLE_KEY]: title } });
      this.emit(sessionId, { type: 'title', title });
      void this.browserTool?.renamed(sessionId).catch(() => undefined);
      this.deps.sessionChanged(summary);
    } catch {
      // Titles are best-effort; the session keeps its fallback label.
    } finally {
      this.titling.delete(sessionId);
    }
  }
}

const CANCELLED = 'Cancelled before the tool ran.';
/** The title Atelier gave a conversation, kept beside it: while the title is still that one, Atelier may improve it. */
const AUTO_TITLE_KEY = 'autoTitle';

/**
 * What the model reads when a call is refused. A deny rule is the person's or an administrator's decision, so the
 * model hears that working around it (`find -delete` for a denied `rm`) is out, not just that this call failed.
 */
function refusal(decision: Decision): string {
  if (!decision.rule) return decision.reason;
  return `${decision.reason} The person's settings rule this out: don't get the same result another way, with another command or tool. Tell them what was blocked.`;
}

/** The reviewer's words as a sentence of their own. */
const sentence = (text: string) => (text && !/[.!?…]$/.test(text) ? `${text}.` : text);

/**
 * What the agent hears when Auto mode points to a less intrusive way: the opposite of a block, it reaches the same result
 * that way; and when it has to be this way after all, it says why and calls again, and the person decides.
 */
function redirectMessage(way: string): string {
  const suggested = way ? `: ${way}` : ' to do this, such as a command, a file or the app’s own tests.';
  return `Auto mode suggests a less intrusive way${suggested} Reach the same result that way. This call didn't run, but nothing is blocked: go on with the task. If it really has to be done this way, say why in your reply and make the same call again; the person then decides.`;
}
/** Tool calls without a TodoWrite before the task list gets a reminder. */
const TODO_NUDGE_CALLS = 10;
/** Tools whose first visit to a folder announces its instruction file. */
const FILE_TOOLS = new Set(['Read', 'Edit', 'Write']);
/** Folders whose instruction files were written for other projects (dependencies, builds); never announced. */
const NOT_INSTRUCTIONS = new Set(['node_modules', 'vendor', '.venv', 'venv', 'target', 'dist', 'build', '.git']);
/** A nested instruction file's text in its note, at most. */
const NESTED_CHARS = 20_000;
/** A compact-tier connector description: its first sentence, at most this long (docs/PROMPTS.md §1.3). */
const COMPACT_CONNECTOR_CHARS = 200;

/** How long a permission prompt waits to learn where an Edit lands before it goes out without line numbers. */
const POSITION_WAIT_MS = 2000;
/** Tools whose path the runner scopes to the workspace's roots. */
const connectorOrNone = (name: string) => name.startsWith('mcp__');
/** Tools that only look at files. */
const LOOKS = new Set(['Read', 'Glob', 'Grep']);
const REACH_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep', 'SaveImage', 'SaveVideo', 'SaveAudio']);
/** What `Show` offers in Code: what a project's own files give to compare; each kind costs every request its description. */
const CODE_SHOWS: readonly ShowKind[] = ['pictures', 'sounds', 'markup'];
/** Tools compact-tier models don't get: their prompt and tools have to fit COMPACT_BUDGET_CHARS, and small models rarely need them. */
const COMPACT_SKIPS = new Set(['TaskStop', 'ChangeDirectory', 'ComputerApps', 'OpenApp', 'SendMessage', 'ListSessions', 'Schedule', 'MemoryView', 'ChatRead', 'Time', 'Usage', 'ArtifactState', 'Widget', 'Show']);
/** A chat with the file tools has artifacts as well: its pictures go there, and commands run in the foreground. */
const COMPACT_MERGED_SKIPS = new Set([...COMPACT_SKIPS, 'inline_visual', 'BashOutput', 'KillShell']);
/** One instruction file of a folder the session moved to, at most this long in the tool's result. */
const MOVED_INSTRUCTION_CHARS = 8_000;

/** Skill bodies kept for the after-compaction note, each at most this long. */
const CARRIED_SKILL_CHARS = 8_000;

/**
 * From the summarized messages: the plan the person approved last, the three skills loaded most recently (their text
 * from the Skill result or the `/name` part) and the ten files read most recently.
 */
function carriedReference(messages: Message[]): { plan: string | null; skills: { name: string; text: string }[]; files: string[] } {
  const calls = new Map<string, Extract<Part, { type: 'tool_call' }>>();
  let plan: string | null = null;
  const skills = new Map<string, string>();
  // Most recent last: a skill loaded again moves to the end.
  const loaded = (name: string, text: string) => {
    skills.delete(name);
    skills.set(name, text);
  };
  const files: string[] = [];
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'tool_call') {
        calls.set(p.id, p);
        const path = (p.input as { file_path?: unknown } | null)?.file_path;
        if (p.name === 'Read' && typeof path === 'string') files.push(path);
      } else if (p.type === 'tool_result' && !p.isError) {
        const call = calls.get(p.callId);
        const text = p.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
        const input = (call?.input ?? {}) as { plan?: unknown; skill?: unknown };
        if (call?.name === 'ExitPlanMode' && approvedMode(text) && typeof input.plan === 'string') plan = input.plan;
        if (call?.name === 'Skill' && typeof input.skill === 'string') loaded(input.skill, text);
      } else if (p.type === 'context') {
        const slash = /^<skill name="([^"]+)">\n([\s\S]*)\n<\/skill>$/.exec(p.text);
        if (slash) loaded(unescapeAttr(slash[1]!), slash[2]!);
      }
    }
  }
  return {
    plan,
    skills: [...skills].slice(-3).map(([name, text]) => ({ name, text: text.slice(0, CARRIED_SKILL_CHARS) })),
    files: [...new Set(files.reverse())].slice(0, 10).reverse(),
  };
}

function withoutProperty(schema: JsonSchema, name: string): JsonSchema {
  const { [name]: _dropped, ...properties } = (schema.properties ?? {}) as Record<string, unknown>;
  return { ...schema, properties };
}

function toolDef(t: DescribedTool | ToolDef): ToolDef {
  return { name: t.name, description: t.description, inputSchema: t.inputSchema };
}

function compactConnector(tool: DescribedTool, tier: ModelInfo['tier']): DescribedTool {
  if (tier !== 'compact' || !tool.name.startsWith('mcp__')) return tool;
  const first = /^[\s\S]*?[.!?](?=\s|$)/.exec(tool.description.trim())?.[0] ?? tool.description.trim();
  return { ...tool, description: first.length > COMPACT_CONNECTOR_CHARS ? `${first.slice(0, COMPACT_CONNECTOR_CHARS - 1)}…` : first };
}

/** Connector (MCP server) names, from their tools' `mcp__<server>__<tool>` names. */
function connectorsOf(toolNames: string[]): string[] {
  return [...new Set(toolNames.filter((n) => n.startsWith('mcp__')).map((n) => n.split('__')[1]!))].sort();
}

/** What a frozen system prompt states, as context-note state: what the model knows without being told. */
function snapshotFacts(s: SystemSnapshot): NoteState {
  const facts: NoteState = {};
  if (s.date) facts.date = s.date;
  if (s.modelRef) facts.model = s.modelRef;
  if (s.safeguardsHash !== undefined) facts.safeguards = s.safeguardsHash;
  if (s.skills) facts.skills = [...s.skills].sort().join('\n');
  if (s.mcpTools) facts.connectors = connectorsOf(s.mcpTools.map((t) => t.name)).join('\n');
  return facts;
}
/** Where a session's questions to the person appear: a sub-agent's in its parent's transcript, a side chat's in its own. */
function askerOf(session: SessionRow): string {
  return session.parentSessionId && !isSideChat(session) ? session.parentSessionId : session.id;
}

/** How many of the person's latest messages count for the apps they named (computer use). */
const COMPUTER_SAID_MESSAGES = 20;

/** How often Stop hooks may send the model back to work in one turn. */
const MAX_STOP_ROUNDS = 3;
/**
 * How long Stop waits for a turn to end by itself. A turn that is still going then waits on something that doesn't hear
 * the stop (a device link that stopped answering, a model server holding the connection): it is let go, so Stop always
 * stops and the person can carry on.
 */
export const STOP_GRACE_MS = 3_000;

/** Whether `promise` settles within `ms`. */
async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), ms)));
  try {
    return await Promise.race([promise.then(() => true, () => true), late]);
  } finally {
    clearTimeout(timer);
  }
}
/** The lead picture of `url`, when WebFetch read it in this conversation. */
function pagePicture(messages: readonly Message[], url: string): { blob: string; mime: string } | null {
  const plain = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '');
  const parts = messages.flatMap((m) => m.parts);
  const reads = new Set(parts.flatMap((p) => (p.type === 'tool_call' && p.name === 'WebFetch' && plain(String((p.input as { url?: unknown } | null)?.url ?? '')) === plain(url) ? [p.id] : [])));
  const found = parts.flatMap((p) => (p.type === 'tool_result' && reads.has(p.callId) ? (p.pictures ?? []) : []))[0];
  return found ? { blob: found.blob, mime: found.mime } : null;
}

/** A picture or sound of the conversation by the id the model knows it by; another conversation's can't be reached by guessing. */
function mediaById(messages: readonly Message[], id: string): { blob: string; mime: string } | null {
  for (const m of messages)
    for (const p of m.parts) {
      const found: { blob: string; mime: string }[] =
        p.type === 'image'
          ? [p]
          : p.type === 'tool_result'
            ? [...p.content.flatMap((c) => (c.type === 'image' ? [c] : [])), ...(p.generated ?? []), ...(p.pictures ?? []), ...(p.shown?.kind === 'pictures' ? p.shown.rows.flatMap((r) => r.photos) : p.shown?.kind === 'products' ? p.shown.items.flatMap((i) => (i.photo ? [i.photo] : [])) : [])]
            : [];
      const hit = found.find((f) => imageId(f.blob) === id || audioId(f.blob) === id);
      if (hit) return { blob: hit.blob, mime: hit.mime };
    }
  return null;
}
/** Tools that only look things up or make something for the person to look at: a turn of these alone isn't checked. */
const LOOKS_AND_SHOWS: ReadonlySet<string> = new Set([
  'WebSearch', 'WebFetch', 'MemorySearch', 'MemoryView', 'MemoryUpdate', 'ChatSearch', 'ChatRead', 'Schedule', 'Time', 'ToolSearch', 'Skill', 'TodoWrite',
  // Reading files is looking things up too: reading an attachment and answering is done when it says so.
  'Read', 'Glob', 'Grep', 'LS', 'Panes',
  'artifact', 'ArtifactState', 'Widget', 'inline_visual', 'Show', 'GenerateImage', 'SaveImage', 'GenerateVideo', 'SaveVideo', 'GenerateAudio', 'SaveAudio', 'Usage',
]);
/** A rule's own reason after another one: left out when it only says that the tool needs an OK, which the card does already. */
const detail = (reason: string): string => (/^\S+ needs your approval\.?$/.test(reason) ? '' : ` ${reason}`);
/** What Bash is asked in a chat to work out a number or a date: nothing is made or changed. */
const CALCULATES = /^\s*(python3?\s+-c|node\s+-[ep]|bc|awk|expr|echo|printf|date|cal)\b/;
const MAKES_SOMETHING = />\s*[\w./~$"']|\b(open|write\w*|savefig|to_csv|to_excel|subprocess|shutil|requests|urllib|socket|require|fetch|curl|wget|rm|mv|cp|tee|mkdir)\b/;
/** Whether a call only looked something up, made something to look at or, in a chat, worked something out. */
export function onlyLooks(call: { name: string; input: unknown }, chat: boolean): boolean {
  if (LOOKS_AND_SHOWS.has(call.name)) return true;
  const input = (call.input ?? {}) as { action?: unknown; command?: unknown };
  if (call.name === 'Browser') return typeof input.action === 'string' && (BROWSER_LOOKS.has(input.action) || ['open', 'navigate', 'back', 'scroll', 'close'].includes(input.action));
  if (call.name !== 'Bash' || !chat || typeof input.command !== 'string') return false;
  return CALCULATES.test(input.command) && !MAKES_SOMETHING.test(input.command);
}
/** A long result as the check gets it: it must not take what it can't see for something the assistant didn't see. */
export function cutResult(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)} … [cut here for this check; the assistant read all ${text.length} characters]` : text;
}
/**
 * What the check of an ended turn judges it by: what the person wrote last and the message before it, which often holds
 * the task itself, with the reply they answered in between ("yeah, do it" says nothing without the proposal). And what
 * earlier checks of the same turn sent the model back for, so one that did it isn't sent on to something new.
 */
export function finishRequest(history: readonly Message[]): { asked: string; sentBack: string[] } {
  const wrote = history.flatMap((m, i) => (m.role === 'user' && m.kind === 'normal' && messageText(m.parts) ? [i] : []));
  const last = wrote.at(-1) ?? -1;
  const earlier = wrote.at(-2);
  const answered = history.slice(0, Math.max(0, last)).findLast((m) => m.role === 'assistant' && messageText(m.parts));
  const asked = [
    earlier === undefined ? '' : messageText(history[earlier]!.parts).slice(0, 3000),
    // A reply says at its end what it proposes.
    answered ? `[the assistant's reply they answered]\n${messageText(answered.parts).slice(-3000)}\n\n[the person's answer]` : '',
    last < 0 ? '' : messageText(history[last]!.parts).slice(0, 3000),
  ];
  const sentBack = history.slice(last + 1).flatMap((m) => m.parts.flatMap((p) => (p.type === 'context' && p.notice?.kind === 'continued' && p.notice.reason ? [p.notice.reason] : [])));
  return { asked: asked.filter(Boolean).join('\n\n'), sentBack };
}

/** Times a turn that ended with open items on its task list goes back to work. */
const MAX_CONTINUE_ROUNDS = 4;
/** Times a turn goes back to work for a goal (`/goal`) before it waits for the person. */
export const MAX_GOAL_ROUNDS = 25;
/** Times a turn without a goal is sent back to work by the check of what the person asked. */
/**
 * How often a turn that ended short is sent back without a /goal. Long briefs ("work for two hours") need more than a
 * few; a round that uses no tool ends it sooner (two in a row), and so does a check that finds only the person can go on.
 */
const MAX_FINISH_ROUNDS = 8;
/** In a chat someone is reading: each round replaces the answer in front of them. */
const MAX_CHAT_FINISH_ROUNDS = 2;

/**
 * A reply whose last line announces something that should follow, outside a code block: "…here:", or a sentence that
 * points at something to look at or try "below" or "here" ("Try moving the Sun toward the horizon below.").
 */
export function endsOnLeadIn(text: string): boolean {
  // Lines of bare tags at the end (`<style></style>`) are a visual begun as text and dropped; the line before them counts.
  const t = text.trimEnd().replace(/(?:\n[ \t]*(?:<\/?[a-z][^<>]*>[ \t]*)+)+$/i, '').trimEnd();
  if ((t.match(/^```/gm)?.length ?? 0) % 2 === 1) return false;
  const line = t.slice(t.lastIndexOf('\n') + 1).replace(/[*_]+$/, '');
  if (/^\s*(\||[-*+] |\d+\.)/.test(line)) return false;
  if (/:$/.test(line)) return !/\b\d{1,2}:$/.test(line);
  const sentence = line.split(/(?<=[.!?])\s+/).at(-1) ?? '';
  if (/\b(below|here)[.!]$/i.test(sentence) && /\b(try|drag|move|slide|play|explore|see|watch|look|shows?|visual|diagram|slider|animation|interactive)\b/i.test(sentence)) return true;
  // The last paragraph presents a picture that isn't there: "Here's roughly how I'd imagine it looking. The values are
  // illustrative." or "I've put together a little interactive concept of what I'm imagining." The caller asks only when
  // the turn drew nothing.
  const paragraph = t.slice(t.lastIndexOf('\n\n') + 1);
  return /\bhere(['’]s| is)\b[^.!?\n]*\b(look|looks|looking|mock-?up|concept|visual|diagram|sketch|preview|prototype|demo)\b/i.test(paragraph)
    || /\bI(['’]ve| have)? (put together|made|built|sketched|drawn|drew|mocked up|prepared)\b[^.!?\n]*\b(mock-?up|concept|visual|diagram|sketch|preview|prototype|demo|chart)\b/i.test(paragraph);
}

/** How much of the conversation's end the goal check reads. */
const GOAL_CHECK_CHARS = 16_000;
/** Auto mode's quick check, when it may approve: a loaded decision model answers in a fraction of this. */
const QUICK_CHECK_MS = 4_000;
/** The decision model's question about a reply's end. */
const ENDS_ASKING: DecisionQuestion = {
  name: 'asks',
  type: 'yesno',
  instructions: 'This is the end of an AI agent’s reply to the person it works for. Does it end by asking the person something they must answer before the work can go on: a question, a choice between options, or a permission?',
};

type SessionHooks = { workspace: Workspace; configs: HooksConfig[] };

/** The skills and commands one session can use, and how to read them. */
export interface ExtensionCatalog {
  skills: Skill[];
  commands: Command[];
  agents: AgentDef[];
  read(item: Skill | Command | AgentDef): Promise<string | null>;
  /** Lets the session's tools reach the skill's own files, where its machine allows. */
  reach?(skill: Skill): Promise<void>;
  /** For `${CLAUDE_PROJECT_DIR}`; empty without a workspace. */
  projectDir: string;
}
/** How much of a running tool's live output a reconnecting client gets. */
const OUTPUT_TAIL_CHARS = 30_000;
/** What a person is told when they start a turn while the server installs an update: it takes a few seconds. */
export const UPDATING_MESSAGE = 'Atelier is installing an update right now. Try again in a few seconds.';

/**
 * Every tool call needs a result right after it, or providers reject the whole history (Anthropic 400s on
 * a `tool_use` without `tool_result`). Calls cut off by Stop, a restart or a stream error get one.
 */
export function answerDanglingToolCalls(input: Message[]): Message[] {
  const history = [...input];
  const out: Message[] = [];
  for (let i = 0; i < history.length; i++) {
    const m = history[i]!;
    out.push(m);
    if (m.role !== 'assistant') continue;
    const next = history[i + 1];
    const answered = new Set(next?.role === 'tool' ? next.parts.flatMap((p) => (p.type === 'tool_result' ? [p.callId] : [])) : []);
    const missing: ToolResultPart[] = m.parts.flatMap((p) =>
      p.type === 'tool_call' && !answered.has(p.id) ? [{ type: 'tool_result', callId: p.id, isError: true, content: [{ type: 'text', text: CANCELLED }] }] : [],
    );
    if (missing.length === 0) continue;
    if (next?.role === 'tool') {
      history[i + 1] = { ...next, parts: [...next.parts, ...missing] };
    } else {
      out.push({ ...m, id: `${m.id}:cancelled`, parentId: m.id, role: 'tool', parts: missing, model: null, usage: null, stopReason: null, error: null });
    }
  }
  return out;
}

/**
 * The passages a reply quotes (`notice.kind === 'quote'`): at most QUOTE_MAX_COUNT of QUOTE_MAX_CHARS, and what the model
 * is told is written here from the passage itself (escaped, as a block quote), whatever the client put in `text`.
 */
export function withQuotes(parts: Part[]): Part[] {
  let count = 0;
  return parts.flatMap((p): Part[] => {
    if (p.type !== 'context' || p.notice?.kind !== 'quote') return [p];
    const quoted = p.notice.text.slice(0, QUOTE_MAX_CHARS).trim();
    if (!quoted || ++count > QUOTE_MAX_COUNT) return [];
    const block = escapeTags(quoted)
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    return [{ type: 'context', text: `The person is replying to this passage from earlier in the conversation:\n${block}`, notice: { kind: 'quote', text: quoted } }];
  });
}

/** At most one marked area to a message: a second would be a second mask for the same call. */
const AREA_MAX_COUNT = 1;

/**
 * Areas the person brushed (`notice.kind === 'area'`): each is checked (both images are this conversation's, the mask is
 * a real mask for that image, an image model exists) and the note to the model is written from the two images alone.
 * Throws what the person should read, so a mask that can't work is refused when it is sent.
 */
export async function withAreas(images: ChatServiceDeps['images'], sessionId: string, parts: Part[]): Promise<Part[]> {
  let count = 0;
  const out: Part[] = [];
  for (const p of parts) {
    if (p.type !== 'context' || p.notice?.kind !== 'area') {
      out.push(p);
      continue;
    }
    if (++count > AREA_MAX_COUNT) continue;
    if (!images) throw new Error('No image model is available. An admin adds one in Settings › Image providers.');
    const { image, mask } = p.notice;
    const note = await images.areaNote(sessionId, { image, mask });
    out.push({ type: 'context', text: note, notice: { kind: 'area', image, mask } });
  }
  return out;
}

/** The person's own messages a suggestion is guessed from, at most (their habits show in the recent ones). */
const SUGGESTION_HISTORY = 12;

/** A suggested next message as the box shows it: one line, no quotes, at most 120 characters; NONE is none. */
export function sanitizeSuggestion(raw: string): string | null {
  const line = (raw.split('\n').map((l) => l.trim()).find(Boolean) ?? '').replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '').trim();
  if (!line || /^none\.?$/i.test(line) || line.length > 120) return null;
  return line;
}

export function sanitizeTitle(raw: string): string {
  const line = raw.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  // A bold word inside it is only stars where titles show.
  return line.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '$1').replace(/^["'“”‘’#*\s]+|["'“”‘’.!?*\s]+$/g, '').slice(0, 80);
}

/**
 * The level for helper work (titles, summaries, page answers): a leveled model's lowest where leaving the level out
 * means the provider's default reasoning (gpt-oss on Ollama spent half of a 723-token summary budget reasoning at its
 * default and the summary was cut off; OpenAI's reasoning models default to medium). Anthropic models get none: there
 * a level turns adaptive thinking on, and without one they don't think.
 */
function helperEffort(model: ResolvedModel): Effort | null {
  if (model.info.capabilities.reasoning !== 'effort' || model.adapter.type === 'anthropic') return null;
  return nativeEfforts(model.info)[0] ?? null;
}

/** Runs a one-shot, tool-less request and returns the concatenated text. */
export async function collectText(
  model: ResolvedModel,
  req: { system: SystemBlock[]; user: string; maxOutputTokens: number; signal: AbortSignal; queue?: QueueOptions; onUsage?(usage: Usage): void },
): Promise<string> {
  let text = '';
  const now = Date.now();
  for await (const ev of model.adapter.stream({
    model: model.info.modelId,
    system: req.system,
    messages: [{ id: 'x', sessionId: 'x', parentId: null, role: 'user', parts: [{ type: 'text', text: req.user }], model: null, usage: null, stopReason: null, error: null, kind: 'normal', summarizesThroughId: null, createdAt: now }],
    maxOutputTokens: req.maxOutputTokens,
    effort: helperEffort(model),
    contextLength: model.info.contextLength,
    signal: req.signal,
    ...(req.queue ? { queue: req.queue } : {}),
  })) {
    if (ev.type === 'text') text += ev.delta;
    if (ev.type === 'text_snapshot') text = ev.text;
    if (ev.type === 'usage') req.onUsage?.(ev.usage);
    if (ev.type === 'finish' && ev.error) throw new Error(ev.error.message);
  }
  return text;
}

/** Steps of a Code turn without a word to the person before the model is reminded, and between two reminders. */
export const QUIET_STEPS = 12;

/**
 * A reminder to say how the work goes (prompts/notes/progress.md). The prompt asks for it, but far into a long turn a model
 * can forget it and work for hours in silence, and the transcript is then one closed run of hundreds of steps.
 */
export function progressNote(quiet: { steps: number }, said: boolean, overrides: Partial<Record<string, string>>): string | null {
  quiet.steps = said ? 0 : quiet.steps + 1;
  if (quiet.steps < QUIET_STEPS) return null;
  quiet.steps = 0;
  return renderNote('notes/progress', {}, overrides);
}

/** Calls that only look something up; after a few, the answer that follows is easily a report. */
const LOOK_UPS = new Set(['WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob', 'Bash', 'ChatSearch', 'ChatRead', 'MemorySearch', 'MemoryView', 'ToolSearch']);
/** Calls that change something: such a turn reports work, and its own rules apply. */
const CHANGES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'artifact', 'GenerateImage', 'GenerateVideo', 'GenerateAudio']);
/** The reminder rides on every look-up from the third on. */
const SHAPE_FIRST = 3;

export interface LookUps {
  count: number;
  changed: boolean;
  /** In a Code session: work is reported there, and most commands read, so the turn would never count as changing something. */
  code?: boolean;
  /** The names of the tools the model has: the reminder names one only when it is there. */
  tools?: readonly string[];
  /** What to say once the step's results are in (afterStep). */
  note?: string | null;
}

/**
 * A reminder, after a look-up, of how an answer to a question is shaped (prompts/notes/answer-shape.md): after a
 * few searches a model forgets the length rule from the top of its prompt and writes a report of everything it read.
 * Not once the turn has changed something. A visual brings its own (prompts/notes/visual-shown.md): it is the
 * explanation, and without a word at that point a model goes on to explain everything again in sections.
 */
export function answerShapeNote(looked: LookUps, tool: string, overrides: Partial<Record<string, string>>): string | null {
  if (CHANGES.has(tool)) looked.changed = true;
  if (looked.changed) return null;
  if (tool === 'inline_visual') return renderNote('notes/visual-shown', {}, overrides, looked.tools ?? []);
  if (looked.code || !LOOK_UPS.has(tool)) return null;
  looked.count++;
  // On every look-up from the third on: the answer follows the last one, and a note further back (before a long page) is ignored.
  return looked.count >= SHAPE_FIRST ? renderNote('notes/answer-shape', {}, overrides, looked.tools ?? []) : null;
}
