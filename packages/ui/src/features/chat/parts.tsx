import { createContext, Fragment, memo, useContext, useEffect, useState, type ReactNode } from 'react';
import { inExtension } from '../../panel/link.ts';
import { hasThought, resultText, summarize } from '@atelier/client';
import { ChevronRight, CircleAlert, OctagonX, Pencil, RotateCcw } from 'lucide-react';
import { withoutStepField } from '@atelier/protocol';
import type { MessageError as MessageErrorData, RunPhase, ToolCallPart, ToolResultPart, TranscriptView } from '@atelier/protocol';
import { Button, Icon, ThinkingDots, cn } from '../../components/ui/index.ts';
import { useOpenSettings } from '../../app/navigation.ts';
import { blobUrl } from '../../lib/platform.ts';
import type { ActivityStepView } from './turns.ts';
import { WithViewedImages, ZoomableImage } from './images.tsx';
import { MEMORY_TOOLS, MemoryStep, MemoryStepRow, memoryStepLabel, splitMemorySteps } from './memory-steps.tsx';
import { activityPhrases, bareCall, joinPhrases, onlyPurpose, stepPurposes } from '@atelier/client/tools.ts';
import { activityLabel, errorPhrase, withErrors, withStreamedPurpose } from '@atelier/client/activity.ts';
import { usePhaseText } from './run-phase.tsx';

/** The newest thought, as a one-line live summary. */
export function lastLine(text: string): string {
  const trimmed = text.trimEnd();
  return trimmed
    .slice(trimmed.lastIndexOf('\n') + 1)
    .replace(/^[\s#>*-]+|\*\*/g, '')
    .trim();
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <Icon
      icon={ChevronRight}
      className={cn('text-fg-muted transition-transform duration-(--at-duration-snap) ease-snap', open && 'rotate-90')}
    />
  );
}

/** Collapsed summary line (14/21, secondary) with a chevron that turns down when open. */
export function Summary({ open, onToggle, children }: { open: boolean; onToggle(): void; children: ReactNode }) {
  // The browser's side panel is the minimal Atelier: a step or a thought is one line, not something to open.
  if (inExtension) return <span className="flex min-h-6 max-w-full items-center gap-1.5 self-start text-body leading-[21px] text-fg-secondary">{children}</span>;
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex min-h-6 max-w-full items-center gap-1.5 self-start rounded-sm text-body leading-[21px] text-fg-secondary outline-none focus-ring hover:text-fg"
    >
      {children}
      <Chevron open={open} />
    </button>
  );
}

export function ThinkingText({ text, className }: { text: string; className?: string }) {
  // A line that is all one **heading** (as reasoning summaries start their parts) reads as a heading, without the stars.
  const lines = text.split('\n');
  return (
    <div
      className={cn(
        'ml-1.5 border-l-2 border-line pl-4 font-serif text-prose-sm whitespace-pre-wrap text-fg-muted',
        className,
      )}
    >
      {lines.map((line, i) => {
        const heading = /^\s*\*\*([^*]+)\*\*\s*$/.exec(line)?.[1];
        return (
          <Fragment key={i}>
            {heading ? <strong className="font-medium text-fg-secondary">{heading}</strong> : line}
            {i < lines.length - 1 && '\n'}
          </Fragment>
        );
      })}
    </div>
  );
}

/** How much of a transcript starts expanded (Settings › Code › Default transcript view, or a session's own pick). */
export const TranscriptDetail = createContext<TranscriptView>('normal');

export const TRANSCRIPT_VIEWS: { value: TranscriptView; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'thinking', label: 'Thinking' },
  { value: 'verbose', label: 'Verbose' },
];

/**
 * The run's one line in a chat, kept from its first step to its last: between two steps it says "Thinking…" itself, as a
 * second line under it, coming and going with every step, would move the whole conversation up and down.
 */
export interface RunLine {
  phase: RunPhase | null;
}

export const ThinkingBlock = memo(function ThinkingBlock({ text, active, turnSince }: { text: string; active: boolean; turnSince?: number }) {
  const [open, setOpen] = useState(useContext(TranscriptDetail) !== 'normal');
  const now = useNow(active && turnSince !== undefined);
  if (!active && !hasThought(text)) return null;
  return (
    <div className="flex flex-col">
      <Summary open={open} onToggle={() => setOpen((o) => !o)}>
        {active && <ThinkingDots />}
        <span className="truncate">{active ? lastLine(text) || 'Thinking…' : 'Thought process'}</span>
        {active && turnSince !== undefined && <span className="shrink-0 text-fg-muted tabular-nums">{elapsed(now, turnSince)}</span>}
      </Summary>
      {open && <ThinkingText text={text} className="mt-2" />}
    </div>
  );
});

/** Wall-clock time, ticking every second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** "12s", "36m 32s", "2h 5m". */
export { formatElapsed } from '@atelier/client/phase.ts';
import { formatElapsed } from '@atelier/client/phase.ts';

export const elapsed = (now: number, since: number) => formatElapsed(now - since);

/** First string argument of a call, e.g. the path or query, shown after the tool name. */
export { inputPreview } from '@atelier/client/phase.ts';

const isActive = (step: ActivityStepView) => (step.kind === 'tool' ? step.running : step.kind === 'thinking' && step.active);

type NoticeStep = Extract<ActivityStepView, { kind: 'notice' }>;
/**
 * How a message from another agent (or a background agent that ended) shows as a step: the transcript provides the
 * row Code uses (tool-cards.tsx imports this file, so it can't be imported here).
 */
export const NoticeRows = createContext<(step: NoticeStep) => ReactNode>(() => null);
/** Phrases for the summary line ("4 messages from sub-agents"), provided the same way. */
export const NoticePhrases = createContext<(steps: readonly ActivityStepView[]) => string[]>(() => []);

/**
 * "ToolActivity": a run of tool calls (and the thinking between them) as one summary line ("Searched the web, read 4
 * pages, looked at memories and 2 more") that opens into a bordered list; each 36px row opens to its input and output.
 * Memory and past-chat steps are rows of their own that open to the memories or chats they touched.
 */
export function ToolActivity({ steps, live = false, line, turnSince }: { steps: ActivityStepView[]; live?: boolean; line?: RunLine; turnSince?: number }) {
  const between = live && line ? line : undefined;
  // A chat doesn't show the end-of-turn check that sent the model on (Code does): the reply reads as one.
  const shown = steps.filter((s) => !(s.kind === 'notice' && s.notice.kind === 'continued'));
  // Only looks at memory (or one save): that line itself opens to the memories, not to a second line saying the same.
  const [only, ...more] = splitMemorySteps(shown);
  if (only?.kind === 'memory' && !more.length && !between && !shown.some(isActive)) return <MemoryStep steps={only.steps} />;
  const error = shown.length === 1 && !between ? shown[0]! : null;
  if (error?.kind === 'error') return <PastError error={error.error} />;
  return shown.length ? <GenericActivity steps={shown} line={between} turnSince={turnSince} /> : null;
}

/** Tool-call input still streaming in, by the call's part key: what has arrived of it (a plan being written). */
export const StreamingInputs = createContext<Record<string, string>>({});

/** A row's words on one line: what the step is for and, paler, what it did; or only what it did. */
export function StepText({ purpose, children }: { purpose: string | undefined; children: ReactNode }) {
  if (!purpose) return <span className="min-w-0 flex-1 truncate">{children}</span>;
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-2">
      <span className="max-w-full shrink-0 truncate text-fg-secondary">{purpose}</span>
      <span className="min-w-0 truncate text-footnote text-fg-muted">{children}</span>
    </span>
  );
}

/** An opened run: its steps as a plain list under its line, close together, without a frame. */
export const STEP_LIST = 'mt-1 ml-1.5 border-l border-line pl-2';
/** One of them. */
export const STEP_ROW = 'flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-body outline-none focus-ring hover:bg-fill-ghost-hover';

/** What a running step says, in the model's words when it gave some: "Searching the web", "Looking at memories", or the thinking's last line. */
function runningLabel(step: ActivityStepView): string {
  if (step.kind === 'thinking') return lastLine(step.text) || 'Thinking…';
  if (step.kind !== 'tool') return 'Working';
  return MEMORY_TOOLS.has(step.call.name) ? memoryStepLabel(step.call, true) : activityLabel([step], null);
}

/** `turnSince`: when the person's message was sent. The line counts the whole turn from there, not the step it is in. */
function GenericActivity({ steps, line, turnSince }: { steps: ActivityStepView[]; line?: RunLine; turnSince?: number }) {
  const [open, setOpen] = useState(useContext(TranscriptDetail) === 'verbose');
  const phaseText = usePhaseText(line?.phase ?? null);
  const streaming = useContext(StreamingInputs);
  const current = withStreamedPurpose(steps, streaming).findLast(isActive);
  const since = turnSince ?? (current?.kind === 'tool' ? current.since : undefined);
  const working = !!current || !!line;
  const now = useNow(working && since !== undefined);
  const tools = steps.filter((s) => s.kind === 'tool');
  const failed = tools.filter((s) => s.result?.isError).length;
  const said = useContext(NoticePhrases)(steps);
  const errors = errorPhrase(steps);
  const finished = onlyPurpose(steps) ?? withErrors(joinPhrases([...activityPhrases(tools.map((s) => s.call), null), ...said]) || (errors ? '' : 'Thought'), errors);
  const purposes = stepPurposes(steps);

  return (
    <div className="flex flex-col">
      <WithViewedImages steps={steps}>
        <Summary open={open} onToggle={() => setOpen((o) => !o)}>
          {working ? (
            <>
              <ThinkingDots />
              <span className="truncate">{current ? runningLabel(current) : `${phaseText ?? 'Thinking'}…`}</span>
              {since !== undefined && <span className="shrink-0 text-fg-muted tabular-nums">{elapsed(now, since)}</span>}
            </>
          ) : (
            <span className="truncate">
              {finished}
              {failed > 0 && failed === tools.length && !errors && <span className="text-danger-text"> · failed</span>}
            </span>
          )}
        </Summary>
      </WithViewedImages>
      {open && (
        <ul className={STEP_LIST}>
          {splitMemorySteps(steps).flatMap((segment) =>
            segment.kind === 'memory'
              ? [<MemoryStepRow key={segment.steps[0]!.key} steps={segment.steps} />]
              : segment.steps.map((step) => <StepRow key={step.key} step={step} purpose={purposes.get(step.key)} now={now} />),
          )}
        </ul>
      )}
    </div>
  );
}

function StepRow({ step, purpose, now }: { step: ActivityStepView; purpose: string | undefined; now: number }) {
  const [open, setOpen] = useState(useContext(TranscriptDetail) === 'verbose');
  const notice = useContext(NoticeRows);
  if (step.kind === 'notice') return <li className="px-2">{notice(step)}</li>;
  // A sentence, as everywhere else: "Searched the web for Sony FX5", "Opened sony.de", not the tool's name and its input.
  const said = step.kind === 'tool' ? summarize(bareCall(step.call), step.result ? resultText(step.result) : null, null) : null;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(STEP_ROW, 'text-fg-muted')}
      >
        <StepText purpose={purpose}>
          {step.kind === 'thinking' ? (
            lastLine(step.text) || 'Thought process'
          ) : step.kind === 'error' ? (
            <span className="text-fg-secondary">An error occurred</span>
          ) : (
            <>
              <span className={purpose ? undefined : 'text-fg-secondary'}>{said!.verb}</span>
              {said!.target && ` ${said!.target}`}
              {said!.meta && <span className="text-fg-muted"> · {said!.meta}</span>}
            </>
          )}
        </StepText>
        {isActive(step) && <ThinkingDots />}
        {step.kind === 'tool' && step.running && <span className="tabular-nums">{elapsed(now, step.since)}</span>}
        {step.kind === 'tool' && step.result?.isError && <span className="text-danger-text">Failed</span>}
        <Chevron open={open} />
      </button>
      {open &&
        (step.kind === 'thinking' ? (
          <ThinkingText text={step.text} className="mx-2 my-2" />
        ) : step.kind === 'error' ? (
          <div className="px-2 pt-1 pb-2">
            <PastErrorText error={step.error} />
          </div>
        ) : (
          <ToolDetail call={step.call} result={step.result} />
        ))}
    </li>
  );
}

export const detailClass =
  'max-h-80 overflow-auto rounded-lg bg-code-background p-3 font-mono text-code whitespace-pre-wrap break-words';

function ToolDetail({ call, result }: { call: ToolCallPart; result: ToolResultPart | undefined }) {
  const text = result?.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
  const images = (result?.content ?? []).flatMap((c) => (c.type === 'image' ? [{ src: blobUrl(c.blob), alt: 'Tool result' }] : []));
  return (
    <div className="flex flex-col gap-2 px-2 pt-1 pb-2">
      <pre className={cn(detailClass, 'text-fg')}>{JSON.stringify(withoutStepField(call.input), null, 2)}</pre>
      {text && <pre className={cn(detailClass, result?.isError ? 'text-danger-text' : 'text-fg')}>{text}</pre>}
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {images.map((image, i) => (
            <ZoomableImage key={i} group={images} index={i} className="max-h-32 max-w-48 rounded-lg object-cover inset-ring inset-ring-line" />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The model provider stopped the reply (docs/PROMPTS.md §9.1): said as the provider's doing, not Atelier's, with Edit
 * and Retry where the person can use them. Atelier never retries on its own.
 */
export function ProviderStopped({ onEdit, onRetry }: { onEdit?: () => void; onRetry?: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-body">
      <Icon icon={OctagonX} className="text-fg-muted" />
      <span className="text-fg-secondary">The model provider stopped this response.{(onEdit || onRetry) && ' Edit your message or try again.'}</span>
      {onEdit && (
        <Button size="sm" leadingIcon={Pencil} onClick={onEdit}>
          Edit
        </Button>
      )}
      {onRetry && (
        <Button size="sm" leadingIcon={RotateCcw} onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

/** The links that lead to what fixes an error. */
function ErrorLinks({ error }: { error: MessageErrorData }) {
  const openSettings = useOpenSettings();
  const fixPage = error.fix?.replace(/^settings\//, '');
  const link = 'rounded-xs text-interactive-text underline-offset-2 outline-none hover:underline focus-ring';
  return (
    <>
      {fixPage && (
        <button type="button" onClick={() => openSettings(fixPage)} className={link}>
          Fix in Settings
        </button>
      )}
      {error.code === 'limit_reached' && (
        <button type="button" onClick={() => openSettings('usage')} className={link}>
          See your usage
        </button>
      )}
    </>
  );
}

/** An error the conversation went on from, opened: its full message, without alarm. */
export function PastErrorText({ error }: { error: MessageErrorData }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-fg-secondary">
      <span data-selectable className="min-w-0 break-words whitespace-pre-wrap">{error.message}</span>
      <ErrorLinks error={error} />
    </div>
  );
}

/** An error the conversation went on from, with no steps around it to join: one muted line that opens to the message. */
export function PastError({ error }: { error: MessageErrorData }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col">
      <Summary open={open} onToggle={() => setOpen((o) => !o)}>
        <span className="truncate">An error occurred</span>
      </Summary>
      {open && (
        <div className="mt-2 ml-1.5 border-l-2 border-line pl-4">
          <PastErrorText error={error} />
        </div>
      )}
    </div>
  );
}

/** Failed reply, while it is the last thing in the conversation: what went wrong, a link to the settings page that fixes it, and Retry. */
export function MessageError({ error, onRetry }: { error: MessageErrorData; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-body">
      <Icon icon={CircleAlert} className="text-danger-text" />
      <span className="text-danger-text">{error.message}</span>
      <ErrorLinks error={error} />
      {onRetry && (
        <Button size="sm" leadingIcon={RotateCcw} onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
