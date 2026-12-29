/**
 * What a run waits on, at the end of the transcript and focused (design/components.md › PermissionPrompt,
 * PlanApproval): a permission prompt, plan approval, AskUser questions (Code), or a connector's request for input
 * (MCP elicitation, Chat and Code). Answers go back with chat.respond.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { APP } from '@atelier/protocol';
import { Check, ChevronDown, ExternalLink, Maximize2, TriangleAlert } from 'lucide-react';
import type {
  AppGrant,
  AppTier,
  ElicitationAnswer,
  ElicitationRequest,
  PendingInteraction,
  PermissionAnswer,
  PermissionRequest,
  PreparedApp,
  OptionLook,
  Question,
  QuestionAnswer,
  QuestionRequest,
} from '@atelier/protocol';
import { Badge, Button, Field, GrowingField, Icon, IconButton, Kbd, Menu, MenuContent, MenuItem, MenuTrigger, Select, TextField, cn, toast } from '../../components/ui/index.ts';
import { isComposing } from '../../lib/composing.ts';
import { refreshComputer, useComputerHere, useComputerStatus, useRemoteComputer } from '../../lib/computer.ts';
import { blobUrl, desktop, isMac, openExternal } from '../../lib/platform.ts';
import { changeLending, isLocalAddress, useLending } from '../../lib/lending.ts';
import { useAppInfo } from '../../lib/queries.ts';
import { useIsActiveCell } from '../../lib/split-cell.tsx';
import { describeError, errorCode, rpc } from '../../lib/rpc.ts';
import { Markdown } from '../chat/markdown.tsx';
import { ChangeView } from './change-view.tsx';
import { CommandCode } from './command-code.tsx';
import { DiffCard, placedEditRows, writeRows, type DiffRow } from './inline-diff.tsx';
import { displayPath, languageOf } from './paths.ts';
import { planComments, revisionMessage, usePlanComments } from './plan-comments.ts';
import { WorkspaceRoot, actionWords, asRecord, computerActions, str, summarize } from './tool-cards.tsx';
import { countdown, mayAnswer, reportError, useCoopView, useNow, type CoopView } from '../coop/coop.ts';

/** Settles to whether the answer arrived. */
type Respond = (answer: PermissionAnswer | QuestionAnswer | ElicitationAnswer) => Promise<boolean>;

/** Whether the card sits in the message box's dock: then it has no frame of its own, the box's is its. */
const Docked = createContext(false);

/** What was picked and typed for asks not answered yet, by ask: a look at another chat doesn't cost it. */
const begun = new Map<string, Map<string, unknown>>();
/** An ask answered elsewhere leaves its entry behind: only the latest few are kept. */
const MAX_BEGUN = 30;
const Ask = createContext('');

/** For tests: forget every answer begun. */
export function forgetAskAnswers(): void {
  begun.clear();
}

/** State of the ask on screen that is still there when the card is drawn again; `field` tells one from another. */
function useBegun<T>(field: string, initial: () => T): [T, (next: T | ((now: T) => T)) => void] {
  const ask = useContext(Ask);
  const [value, setValue] = useState<T>(() => (begun.get(ask)?.has(field) ? (begun.get(ask)!.get(field) as T) : initial()));
  const latest = useRef(value);
  const set = (next: T | ((now: T) => T)) => {
    latest.current = typeof next === 'function' ? (next as (now: T) => T)(latest.current) : next;
    if (!begun.has(ask) && begun.size >= MAX_BEGUN) begun.delete(begun.keys().next().value!);
    begun.set(ask, (begun.get(ask) ?? new Map<string, unknown>()).set(field, latest.current));
    setValue(latest.current);
  };
  return [value, set];
}

/** Render with `key={pending.id}` so a new question starts fresh. */
export function InteractionCard({
  sessionId,
  pending,
  docked = false,
  onOpenPlan,
}: {
  sessionId: string;
  pending: PendingInteraction;
  docked?: boolean;
  /** Shows the plan in the Plan pane; without it a plan is read in the card itself. */
  onOpenPlan?: () => void;
}) {
  const [sending, setSending] = useState(false);
  const coop = useCoopView();
  const ask = `${sessionId}:${pending.id}`;
  const respond: Respond = (answer) => {
    setSending(true);
    return rpc()
      .call('chat.respond', { sessionId, interactionId: pending.id, answer })
      .then(
        () => {
          begun.delete(ask);
          return true;
        },
        (e: unknown) => {
          // Answered from another window, or the run stopped: the card goes away with the next session event.
          if (errorCode(e) === 'not_waiting') {
            begun.delete(ask);
            return false;
          }
          setSending(false);
          reportError(sessionId, e);
          return false;
        },
      );
  };
  const request = pending.payload as PermissionRequest;
  const card = !mayAnswer(pending, coop) ? (
      <WaitingForApprover pending={pending} coop={coop} />
    ) : pending.kind === 'question' ? (
      <QuestionCard request={pending.payload as QuestionRequest} sending={sending} respond={respond} />
    ) : pending.kind === 'elicitation' ? (
      <ElicitationCard request={pending.payload as ElicitationRequest} sending={sending} respond={respond} />
    ) : request.toolName === 'ChangeDirectory' ? (
      <FolderRequest request={request} sending={sending} respond={respond} />
    ) : request.toolName === 'AddConnector' ? (
      <ConnectorRequest request={request} sending={sending} respond={respond} />
    ) : request.toolName === 'ComputerAccess' ? (
      <ComputerAccessRequest sessionId={sessionId} request={request} sending={sending} respond={respond} />
    ) : request.toolName === 'FullControl' ? (
      <FullControlRequest sessionId={sessionId} request={request} sending={sending} respond={respond} />
    ) : request.toolName === 'ExitPlanMode' ? (
      <PlanApproval sessionId={sessionId} request={request} sending={sending} respond={respond} onOpenPlan={onOpenPlan} />
    ) : (
      <PermissionPrompt sessionId={sessionId} interactionId={pending.id} request={request} sending={sending} respond={respond} />
    );
  return (
    <Ask.Provider value={ask}>
      <Docked.Provider value={docked}>{card}</Docked.Provider>
    </Ask.Provider>
  );
}

const MOD = isMac ? '⌘' : 'Ctrl';
const SHIFT = isMac ? '⇧' : 'Shift';
const ENTER = isMac ? '↵' : 'Enter';

/**
 * What an ask answers to while it is on screen. Digits and letters count inside the card and its full-screen view, outside
 * text fields; Esc and the ⌘↵ chords from the message box too, or with nothing focused.
 */
interface AskKeys {
  escape?: (() => void) | undefined;
  /** ⌘↵ / Ctrl+Enter: the main action, from the message box as well. */
  mod?: (() => void) | undefined;
  /** ⇧⌘↵: the next one. */
  modShift?: (() => void) | undefined;
  digit?: ((n: number) => void) | undefined;
  letters?: Record<string, () => void> | undefined;
}

/**
 * The key caps beside an action's name. They are decoration: the button's name carries the label. A card's actions stay
 * on one line: below a wide card only an action's own key (a digit or letter) shows, not the chords that also work
 * ("Shift Ctrl Enter" is long on Windows and Linux), and in a narrow pane none.
 */
function Caps({ keys, className }: { keys: readonly string[]; className?: string }) {
  const own = keys.length > 0 && /^[0-9A-Z]$/.test(keys[0]!) ? 1 : 0;
  return (
    <span aria-hidden className={cn('flex items-center gap-1', className)}>
      {keys.map((k, i) => (
        <Kbd key={i} className={cn('text-current/70', i >= own && '@max-3xl:hidden')}>
          {k}
        </Kbd>
      ))}
    </span>
  );
}

/** One of the ask's actions: the label, then its keys. The accessible name is the label alone. */
function Action({
  label,
  caps = [],
  primary = false,
  className,
  ...props
}: { label: string; caps?: readonly string[]; primary?: boolean } & Omit<React.ComponentProps<typeof Button>, 'children' | 'variant' | 'size' | 'aria-label'>) {
  return (
    <Button size="md" variant={primary ? 'primary' : 'secondary'} aria-label={label} className={cn('gap-2.5', className)} {...props}>
      {label}
      {/* In a narrow pane the keys would push the buttons onto two staggered lines; they still work when hidden. */}
      <Caps keys={caps} className="@max-sm:hidden" />
    </Button>
  );
}

/** A button with a chevron segment beside it that opens `menu`. */
function SplitAction({ main, menu, menuLabel }: { main: ReactNode; menu: ReactNode; menuLabel: string }) {
  return (
    <span className="flex items-center">
      {main}
      <Menu>
        <MenuTrigger
          render={
            <Button
              iconOnly
              size="md"
              variant="secondary"
              aria-label={menuLabel}
              className="-ml-px rounded-l-none border-l border-line"
            />
          }
        >
          <Icon icon={ChevronDown} />
        </MenuTrigger>
        <MenuContent className="w-80" align="end">
          {menu}
        </MenuContent>
      </Menu>
    </span>
  );
}

const isTextField = (el: Element | null): boolean => !!el?.closest('input, textarea, [contenteditable="true"]');

/** The card, its full-screen view, or the message box it is docked to. */
const isAsks = (card: HTMLElement | null, el: Element | null): boolean =>
  !!el && !!card && (card.contains(el) || !!el.closest('[data-ask-view]') || !!card.closest('.rounded-composer')?.contains(el));

function useAskKeys(card: React.RefObject<HTMLElement | null>, keys: AskKeys): void {
  const latest = useRef(keys);
  // Side by side, each session has its own ask: a key answers only the one in the cell the person works in.
  const active = useIsActiveCell();
  const here = useRef(active);
  useEffect(() => {
    latest.current = keys;
    here.current = active;
  });
  useEffect(() => {
    // Capture: the message box under the card also answers to Enter and Esc, and the ask comes first.
    const onKey = (e: KeyboardEvent) => {
      if (isComposing(e) || e.altKey) return;
      const target = e.target instanceof Element ? e.target : null;
      const typing = isTextField(target);
      const own = isAsks(card.current, target);
      // Keys in a terminal, a filter, Find or a comment on the plan are for that: vim's Esc must not refuse a command.
      if (!own && (!here.current || typing)) return;
      const inside = !!target && (!!card.current?.contains(target) || !!target.closest('[data-ask-view]'));
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const keysNow = latest.current;
      if (e.repeat) {
        // Held down, a key would go on to answer the prompt that comes next, or reach the message box and stop the reply.
        if (!(e.key === 'Enter' && mod && keysNow.mod) && !(e.key === 'Escape' && own && keysNow.escape)) return;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.shiftKey && keysNow.escape) {
        if (!own && target && target !== document.body && target !== document.documentElement) return;
        // A menu, a list or the Reply offered on selected text closes first, and so does a full-screen view: Esc leaves it, it doesn't
        // refuse what is being read. Only the reason field, which that view holds too, comes before the view.
        if (!target?.closest('[data-reason-field]') && (document.querySelector('[role="menu"], [role="dialog"], [role="listbox"], [data-selection-reply]') || target?.closest('[aria-expanded="true"]'))) return;
        e.preventDefault();
        e.stopPropagation();
        keysNow.escape();
      } else if (e.key === 'Enter' && mod && !e.shiftKey && keysNow.mod) {
        e.preventDefault();
        e.stopPropagation();
        keysNow.mod();
      } else if (e.key === 'Enter' && mod && e.shiftKey && keysNow.modShift) {
        e.preventDefault();
        e.stopPropagation();
        keysNow.modShift();
      } else if (/^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.shiftKey && !typing && keysNow.digit && inside) {
        e.preventDefault();
        keysNow.digit(Number(e.key));
      } else if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !typing && inside) {
        const letter = keysNow.letters?.[e.key.toLowerCase()];
        if (!letter) return;
        // Not typed into the field it may open.
        e.preventDefault();
        letter();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [card]);
}

/** Saying why along with a refusal: `R` or the card's button opens a field, Enter sends it, Esc puts it away. */
function useDenyReason(deny: (message: string) => void, sending: boolean) {
  const [open, setOpen] = useBegun('refusing', () => false);
  const [text, setText] = useBegun('reason', () => '');
  const message = text.trim();
  const send = () => {
    if (!sending && message) deny(message);
  };
  const toggle = () => {
    // The field is going away: back to the ask, where its keys count.
    if (open) document.activeElement?.closest<HTMLElement>('[data-ask], [data-ask-view]')?.focus();
    setOpen(!open);
  };
  return { open, toggle, send, message, text, setText };
}

type DenyReason = ReturnType<typeof useDenyReason>;

/** While the field is open its keys are the only ones: a ⌘↵ there sends the refusal, it must never approve. */
const withReason = (why: DenyReason, keys: AskKeys): AskKeys => (why.open ? { escape: why.toggle, mod: why.send } : { ...keys, letters: { ...keys.letters, r: why.toggle } });

function ReasonField({ why, sending }: { why: DenyReason; sending: boolean }) {
  return (
    <form
      data-reason-field
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        why.send();
      }}
    >
      <GrowingField
        autoFocus
        aria-label="Why not"
        placeholder={`Tell ${APP.name} why, or what to do instead`}
        value={why.text}
        maxLength={2000}
        onChange={(e) => why.setText(e.target.value)}
        className="flex-1"
      />
      <Button type="submit" size="md" variant="primary" disabled={sending || !why.message}>
        Send reason
      </Button>
    </form>
  );
}

/** The button beside a refusal that isn't called Deny, where "with reason" wouldn't read. */
function SayWhy({ why, disabled }: { why: DenyReason; disabled: boolean }) {
  return <Action label="Say why…" caps={['R']} aria-expanded={why.open} disabled={disabled} onClick={why.toggle} />;
}

/**
 * A question from the run, in the message box's dock (design/components.md › Asks). It takes focus when it comes up (so Tab
 * reaches its buttons), unless the person is typing somewhere: focus never lands on a button, so an Enter meant for the
 * message box can't approve anything.
 */
function Card({ title, warning, action, keys, children }: { title: string; warning?: string; action?: ReactNode; keys?: AskKeys; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const docked = useContext(Docked);
  const activeCell = useIsActiveCell();
  useAskKeys(ref, keys ?? {});
  useEffect(() => {
    const active = document.activeElement;
    const own = isAsks(ref.current, active);
    // A terminal's field is always empty, so what is typed there doesn't show: any field but the message box is left alone.
    const typing = active instanceof HTMLElement && (active.isContentEditable || ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && (!own || active.value !== '')));
    if (!typing && (activeCell || own)) ref.current?.focus();
    // Only when it comes up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={title}
      data-ask
      className={cn('overflow-hidden outline-none focus-visible:shadow-[var(--at-shadow-focus)]', !docked && 'rounded-2xl inset-ring inset-ring-line')}
    >
      {warning && (
        <p role="alert" className="flex items-center gap-2 bg-danger-subtle px-4 py-2 text-body text-danger-text">
          <Icon icon={TriangleAlert} />
          {warning}
        </p>
      )}
      <div className="flex flex-col gap-3 px-4 py-3.5">
        <div className="flex items-start justify-between gap-4">
          <h3 className="min-w-0 text-section-heading text-fg break-words">{title}</h3>
          {action}
        </div>
        {children}
      </div>
    </section>
  );
}

/** "Allow Atelier to <what the command is for>?", or "Allow sub-agent “Write notes” to run this command?" when a sub-agent asks. */
function permissionTitle(request: PermissionRequest, root: string | null): string {
  const input = asRecord(request.input);
  const who = request.agent ? `sub-agent “${request.agent}”` : APP.name;
  switch (request.toolName) {
    case 'Bash': {
      const what = str(input.description).trim();
      if (!what || request.agent) return `Allow ${who} to run this command?`;
      // Written as "Switch the Deck to Gaming Mode": it reads on from "to". Anything else is what is run.
      const action = /^[A-Z][a-z]+ /.test(what) ? what[0]!.toLowerCase() + what.slice(1) : `run ${what}`;
      return `Allow ${who} to ${action.replace(/[.?!]+$/, '')}?`;
    }
    case 'Edit':
    case 'Write': {
      const verb = request.toolName === 'Edit' ? 'edit' : 'write';
      return `Allow ${who} to ${verb} ${displayPath(str(input.file_path), root)}?`;
    }
    case 'GenerateImage': {
      const count = typeof input.count === 'number' && input.count > 1 ? input.count : 1;
      return `Allow ${who} to make ${count > 1 ? `${count} images` : 'an image'}?`;
    }
    case 'GenerateVideo':
      return `Allow ${who} to make a video? It can take minutes and cost more than an image.`;
    case 'GenerateAudio': {
      const kind = str(input.kind);
      return `Allow ${who} to make ${kind === 'music' ? 'music' : kind === 'sound' ? 'a sound effect' : 'speech'}?`;
    }
    case 'SaveImage':
    case 'SaveVideo':
    case 'SaveAudio':
      return `Allow ${who} to save ${displayPath(str(input.file_path), root)}?`;
    case 'ComputerAction':
      return `Allow ${who} to use your computer?`;
    case 'OpenApp':
      return `Allow ${who} to open ${str(input.app) || 'an app'}?`;
    default:
      return `Allow ${who} to use ${lentTool(request.toolName) ?? request.toolName}?`;
  }
}

/**
 * Co-op: a guest's own connector, lent to their turns in someone else's session, reaches the host as
 * `coop_<keyId>__<tool>` and asks its owner. The tool's own name, or null for any other tool.
 */
export function lentTool(toolName: string): string | null {
  return /^coop_[A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)*?__(.+)$/.exec(toolName)?.[1] ?? null;
}

/**
 * Co-op: what the run waits on is someone else's to answer (whoever owns what is at risk). Read-only, with how long
 * it waits for them before it is denied by itself.
 */
function WaitingForApprover({ pending, coop }: { pending: PendingInteraction; coop: CoopView }) {
  const root = useContext(WorkspaceRoot);
  const docked = useContext(Docked);
  const approver = coop.person(pending.approver ?? coop.hostId).name;
  const now = useNow(pending.expiresAt ? 1000 : null);
  const request = pending.payload as PermissionRequest;
  const what = pending.kind === 'permission' ? permissionTitle(request, root) : pending.kind === 'question' ? `${APP.name} asked a question.` : 'A connector asks for input.';
  const ends = pending.kind === 'permission' ? 'denied' : 'skipped';
  return (
    <section aria-label={`Waiting for ${approver} to approve`} className={cn('flex flex-col gap-2 px-4 py-3.5', !docked && 'rounded-2xl inset-ring inset-ring-line')}>
      <h3 className="text-section-heading text-fg">Waiting for {approver} to approve…</h3>
      <p className="text-body break-words text-fg-secondary">{what}</p>
      {pending.kind === 'permission' && request.toolName !== 'ExitPlanMode' && <CallPreview request={request} />}
      {pending.expiresAt !== undefined && (
        <p className="text-footnote text-fg-muted tabular-nums">
          {pending.expiresAt > now ? `${ends === 'denied' ? 'Denied' : 'Skipped'} in ${countdown(pending.expiresAt, now)} unless ${approver} answers.` : `No answer from ${approver}: it’s ${ends}.`}
        </p>
      )}
    </section>
  );
}


/** An Edit's or Write's change as the card shows it, numbered (with the lines around it) once the backend said where an Edit lands. */
function fileChange(request: PermissionRequest): { path: string; rows: DiffRow[]; numbered: boolean } | null {
  const input = asRecord(request.input);
  const path = str(input.file_path);
  if (request.toolName === 'Write') return { path, rows: writeRows(str(input.content)), numbered: true };
  if (request.toolName !== 'Edit') return null;
  return { path, rows: placedEditRows(str(input.old_string), str(input.new_string), request.position), numbered: !!request.position };
}

/** What the call would do: the command, the change as a diff, or the call's own summary. */
function CallPreview({ request }: { request: PermissionRequest }) {
  const root = useContext(WorkspaceRoot);
  const input = asRecord(request.input);
  const box = 'rounded-lg bg-code-background px-3 py-2 font-mono text-code break-words whitespace-pre-wrap text-fg inset-ring inset-ring-line';
  switch (request.toolName) {
    case 'Bash':
      return (
        <div className="flex flex-col gap-1.5">
          {request.agent && str(input.description) && <p className="text-body text-fg-secondary">{str(input.description)}</p>}
          <pre className={box}>
            <CommandCode command={str(input.command)} />
          </pre>
        </div>
      );
    case 'Edit':
    case 'Write': {
      const change = fileChange(request)!;
      return (
        <div className="flex flex-col gap-1.5">
          <DiffCard rows={change.rows} language={languageOf(change.path)} lineNumbers={change.numbered} limit={20} />
          {request.position && request.position.matches > 1 && (
            <p className="text-footnote text-fg-muted">
              This changes {request.position.matches} places. The first is shown, at line {request.position.line}.
            </p>
          )}
        </div>
      );
    }
    case 'GenerateImage':
    case 'GenerateVideo':
      return (
        <div className="flex flex-col gap-1.5">
          <p className={cn(box, 'font-sans')}>{str(input.prompt)}</p>
          {str(input.model) && <p className="text-footnote text-fg-muted">With {str(input.model)}</p>}
        </div>
      );
    case 'GenerateAudio': {
      // Speech shows the words it will say, and in which voice; music and sound what was asked for.
      const speech = str(input.kind) !== 'music' && str(input.kind) !== 'sound';
      const with_ = [str(input.voice) && `in the voice ${str(input.voice)}`, str(input.model) && `with ${str(input.model)}`].filter(Boolean).join(', ');
      return (
        <div className="flex flex-col gap-1.5">
          <p className={cn(box, 'font-sans')}>{speech ? str(input.text) : str(input.prompt)}</p>
          {with_ && <p className="text-footnote text-fg-muted">{with_.charAt(0).toUpperCase() + with_.slice(1)}</p>}
        </div>
      );
    }
    case 'ComputerAction':
      // Each step as it says it, with what it would type or press spelled out: that is what is approved.
      return (
        <ol aria-label="Steps" className={cn(box, 'list-inside list-decimal font-sans')}>
          {computerActions(input).map((a, i) => (
            <li key={i}>
              {actionWords(a, true)}
              {a.action === 'type' && str(a.summary) ? ` (types “${str(a.text)}”)` : a.action === 'type' ? ` “${str(a.text)}”` : ''}
              {a.action === 'type' && a.replace === true ? ', replacing what the field holds' : ''}
              {a.action === 'key' && str(a.summary) ? ` (${str(a.text)})` : ''}
            </li>
          ))}
        </ol>
      );
    default: {
      // A connector's tool shows every argument: approving it approves all of them.
      const { verb, target } = summarize({ name: request.toolName, input }, null, root);
      return <pre className={box}>{target && !request.toolName.startsWith('mcp__') && !lentTool(request.toolName) ? `${verb} ${target}` : JSON.stringify(input, null, 2)}</pre>;
    }
  }
}

/**
 * Deny, Deny with reason…, Always allow (for this project; the chevron picks this session or everywhere, each showing the
 * rule it adds) and Allow once. Digits pick them, `R` opens the reason, Esc denies, ⌘↵ allows once and ⇧⌘↵ always allows.
 * Dangerous commands are approved one call at a time. Without a folder (Chat) there is no project: Always allow is for
 * this person everywhere. An Edit or Write also opens in the whole file (`F`), where all of this works the same, except
 * that Esc only leaves that view.
 */
function PermissionPrompt({ sessionId, interactionId, request, sending, respond }: { sessionId: string; interactionId: string; request: PermissionRequest; sending: boolean; respond: Respond }) {
  const root = useContext(WorkspaceRoot);
  const coop = useCoopView();
  // Co-op: a guest's approval holds for this session at most (the host's rules are the host's to set), and one of
  // their own connectors' calls asks them.
  const guest = coop.shared && !coop.isHost;
  const lent = lentTool(request.toolName);
  const inProject = root !== null;
  const rememberable = !request.warning && request.suggestedRule !== '';
  const rule = <code className="font-mono text-caption">{request.suggestedRule}</code>;
  const run = (answer: PermissionAnswer) => !sending && respond(answer);
  const deny = () => run({ behavior: 'deny' });
  const once = () => run({ behavior: 'allow' });
  const always = () => run({ behavior: 'allow', remember: guest ? 'session' : inProject ? 'project' : 'always' });
  const onceDigit = rememberable ? 3 : 2;
  const why = useDenyReason((message) => run({ behavior: 'deny', message }), sending);
  const [wholeFile, setWholeFile] = useState(false);
  const change = fileChange(request);
  const title = permissionTitle(request, root);
  // The model's own words on why, with "Explain each change" on.
  const reason = change ? str(asRecord(request.input).reason).trim() : '';
  const actions = (
    <>
      {why.open && <ReasonField why={why} sending={sending} />}
      <div className="@container flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Action label="Deny" caps={wholeFile ? ['1'] : ['1', 'Esc']} disabled={sending} onClick={deny} />
          <Action label="Deny with reason…" caps={['R']} aria-expanded={why.open} disabled={sending} onClick={why.toggle} />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {rememberable && guest && <Action label="Allow for this session" caps={['2', SHIFT, MOD, ENTER]} disabled={sending} onClick={always} />}
          {rememberable && !guest && (
            <SplitAction
              menuLabel="Where to always allow"
              main={<Action label="Always allow" caps={['2', SHIFT, MOD, ENTER]} disabled={sending} onClick={always} className="rounded-r-none" />}
              menu={
                <>
                  <MenuItem onClick={() => respond({ behavior: 'allow', remember: 'session' })}>{inProject ? 'Allow for this session' : 'Allow in this conversation'}</MenuItem>
                  {inProject && (
                    <MenuItem description={rule} onClick={() => respond({ behavior: 'allow', remember: 'project' })}>
                      Always allow in this project
                    </MenuItem>
                  )}
                  <MenuItem description={rule} onClick={() => respond({ behavior: 'allow', remember: 'always' })}>
                    Always allow everywhere
                  </MenuItem>
                </>
              }
            />
          )}
          <Action primary label="Allow once" caps={[String(onceDigit), MOD, ENTER]} disabled={sending} onClick={once} />
        </div>
      </div>
    </>
  );
  return (
    <Card
      title={title}
      {...(request.warning ? { warning: request.warning } : {})}
      action={change && <IconButton icon={Maximize2} label="Show the whole file" onClick={() => setWholeFile(true)} className="shrink-0" />}
      keys={withReason(why, {
        escape: deny,
        mod: once,
        modShift: rememberable ? always : undefined,
        digit: (n) => (n === 1 ? deny() : n === 2 && rememberable ? always() : n === onceDigit ? once() : undefined),
        letters: change ? { f: () => setWholeFile(true) } : undefined,
      })}
    >
      {lent && <p className="text-footnote text-fg-muted">Your connector</p>}
      {reason && <p className="line-clamp-3 text-body break-words text-fg-secondary">{reason}</p>}
      <CallPreview request={request} />
      {/* "Bash needs your approval." says nothing the card doesn't: only a reason with something in it is shown. */}
      {request.reason && !/^\S+ needs your approval\.?$/.test(request.reason) && <p className="text-footnote text-fg-muted">{request.reason}</p>}
      {!wholeFile && actions}
      {wholeFile && change && (
        <ChangeView source={{ sessionId, interactionId }} title={title} reason={reason} language={languageOf(change.path)} change={change.rows} onClose={() => setWholeFile(false)}>
          {actions}
        </ChangeView>
      )}
    </Card>
  );
}

/**
 * ChangeDirectory: the agent wants the session in another folder. The folder is a field the person can correct, with
 * Browse… on this computer; the session moves there and the conversation goes on.
 */
function FolderRequest({ request, sending, respond }: { request: PermissionRequest; sending: boolean; respond: Respond }) {
  const input = asRecord(request.input);
  const from = str(input.from);
  const host = str(input.host);
  const reason = str(input.reason);
  const [path, setPath] = useBegun('path', () => str(input.path));
  // Folders of this computer can be picked; on an SSH host the path is typed.
  const canBrowse = !!desktop && !host;
  const move = (to: string) => respond({ behavior: 'allow', path: to.trim() });
  const stay = () => !sending && respond({ behavior: 'deny' });
  const why = useDenyReason((message) => respond({ behavior: 'deny', message }), sending);
  return (
    <Card
      title={path ? 'Work in another folder?' : 'Choose a folder to work in'}
      keys={withReason(why, { escape: stay, mod: path.trim() && !sending ? () => move(path) : undefined, digit: (n) => (n === 1 ? stay() : undefined) })}
    >
      {reason && <p className="text-body text-fg-secondary">{reason}</p>}
      <Field label={host ? `Folder on ${host}` : 'Folder'} description={input.noFolder === true ? 'It has no folder yet' : from ? `Now in ${from}` : undefined}>
        <TextField
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isComposing(e) && path.trim() && !sending) {
              e.preventDefault();
              move(path);
            }
          }}
          placeholder={host ? '~/projects/app' : '/path/to/folder'}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
        />
      </Field>
      {why.open && <ReasonField why={why} sending={sending} />}
      <div className="@container flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Action label="Stay here" caps={['1', 'Esc']} disabled={sending} onClick={stay} />
          <SayWhy why={why} disabled={sending} />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {canBrowse && (
            <Button
              size="md"
              disabled={sending}
              onClick={() =>
                void desktop!.folders.pick().then((picked) => {
                  if (picked) setPath(picked);
                })
              }
            >
              Browse…
            </Button>
          )}
          <Action primary label="Move here" caps={[MOD, ENTER]} disabled={sending || !path.trim()} onClick={() => move(path)} />
        </div>
      </div>
    </Card>
  );
}

/**
 * AddConnector: the assistant wants an MCP server the person gave it among their connectors. On a server, an address on
 * this computer's network is allowed here first (this desktop lends it under the connector's id), so the server reaches
 * it through this desktop; a browser can't, and the card says where it can be.
 */
function ConnectorRequest({ request, sending, respond }: { request: PermissionRequest; sending: boolean; respond: Respond }) {
  const input = asRecord(request.input);
  const [id, name, url, reason] = [str(input.id), str(input.name), str(input.url), str(input.reason)];
  const { data: app } = useAppInfo();
  const lending = useLending();
  const [allowing, setAllowing] = useState(false);
  const server = app?.surface === 'web';
  const local = server && isLocalAddress(url);
  const here = local && lending.lends('http');
  const host = URL.parse(url)?.host ?? url;
  const busy = sending || allowing;
  const add = async () => {
    if (busy) return;
    setAllowing(true);
    try {
      if (here) await changeLending({ kind: 'http', id, baseUrl: new URL(url).origin, allowed: true });
      respond({ behavior: 'allow' });
    } catch (e) {
      toast.error(describeError(e).message);
    } finally {
      setAllowing(false);
    }
  };
  const skip = () => !busy && respond({ behavior: 'deny' });
  const why = useDenyReason((message) => respond({ behavior: 'deny', message }), busy);
  const where = !server
    ? 'It joins Settings › Connectors on this computer'
    : here
      ? `It joins your connectors, reached through this computer: ${host} is on its network`
      : local
        ? `It joins your connectors. ${host} is on a computer’s network: allow it in Customize › Connectors in the Atelier desktop app on that computer`
        : 'It joins your connectors';
  return (
    <Card title={`Add ${name} to your connectors?`} keys={withReason(why, { escape: skip, mod: () => void add(), digit: (n) => (n === 1 ? skip() : n === 2 ? void add() : undefined) })}>
      {reason && <p className="text-body text-fg-secondary">{reason}</p>}
      <pre className="rounded-lg bg-code-background px-3 py-2 font-mono text-code break-all whitespace-pre-wrap text-fg inset-ring inset-ring-line">{url}</pre>
      <p className="text-footnote text-fg-muted">{where}, and its tools can be used in this conversation.</p>
      {why.open && <ReasonField why={why} sending={busy} />}
      <div className="@container flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Action label="Don’t add" caps={['1', 'Esc']} disabled={busy} onClick={skip} />
          <SayWhy why={why} disabled={busy} />
        </div>
        <Action primary label="Add connector" caps={['2', MOD, ENTER]} disabled={busy} onClick={() => void add()} />
      </div>
    </Card>
  );
}

/** A computer use card that only the desktop app running the session can allow (no other computer named). */
const NOT_HERE = `Allow this in the ${APP.name} desktop app on the computer running this session.`;

const remoteNote = (computer: { name: string }) => `For ${computer.name}, where this session runs: its ${APP.name} desktop app allows what you pick here.`;

const TIER_LABEL: Record<AppTier, string> = { view: 'See only', click: 'See and click', full: 'Full use' };
const TIER_ORDER: AppTier[] = ['view', 'click', 'full'];

/**
 * The macOS permissions computer use needs, when one is missing: asked for here so allowing apps isn't the end of it.
 * Granting Screen recording takes effect once macOS restarts the helper, which main does.
 */
function ComputerPermissions() {
  const status = useComputerStatus();
  const qc = useQueryClient();
  const computer = desktop?.computer;
  if (!computer || status?.platform !== 'darwin') return null;
  const missing = (['accessibility', 'screenRecording'] as const).filter((kind) => !status.permissions[kind]);
  if (!missing.length) return null;
  const names = { accessibility: 'Accessibility', screenRecording: 'Screen recording' };
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-warning-subtle px-3 py-2.5">
      <p className="text-body text-fg">macOS needs {missing.map((k) => names[k]).join(' and ')} for Atelier before it can use apps.</p>
      <div className="flex flex-wrap gap-2">
        {missing.map((kind) => (
          <Button key={kind} size="sm" onClick={() => void refreshComputer(qc, () => computer.requestPermission(kind)).catch((e: unknown) => toast.error(describeError(e).message))}>
            Grant {names[kind]}…
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => void computer.openPermissionSettings(missing[0]!)}>
          Open System Settings
        </Button>
      </div>
    </div>
  );
}

/**
 * ComputerAccess: the assistant wants to use apps on this computer. Each app comes with the most it may do (browsers
 * see only, terminals and editors see and click, unless the person picks otherwise); allowed for this session or for
 * good on that computer. The desktop app running the session allows it; for a session on another of the person's
 * computers (Remote Control) the answer goes there, and its desktop app allows what was picked. Elsewhere (no computer
 * named) the card can only decline.
 */
function ComputerAccessRequest({ sessionId, request, sending, respond }: { sessionId: string; request: PermissionRequest; sending: boolean; respond: Respond }) {
  const input = asRecord(request.input);
  const apps = (Array.isArray(input.apps) ? input.apps : []) as PreparedApp[];
  const reason = str(input.reason);
  const here = useComputerHere(input);
  const remote = useRemoteComputer(input);
  // Here, or for another of the person's computers (Remote Control), whose desktop app then allows what is picked here.
  const can = !!here || !!remote;
  const status = useComputerStatus();
  const background = status?.settings.mode === 'background' && status.background;
  const [tiers, setTiers] = useBegun<Record<string, AppTier>>('tiers', () => Object.fromEntries(apps.map((a) => [a.app.id, a.tier ?? 'view'])));
  const [allowing, setAllowing] = useState(false);
  const busy = sending || allowing;
  const allow = async (always: boolean) => {
    if (busy || !can) return;
    const grants = apps.map((a) => ({ id: a.app.id, tier: tiers[a.app.id] ?? 'view' }));
    if (!here) return respond({ behavior: 'allow', computer: { grants, always } });
    setAllowing(true);
    try {
      await desktop!.computer!.grant({ backend: here, sessionId, grants, always });
      respond({ behavior: 'allow' });
    } catch (e) {
      toast.error(describeError(e).message);
    } finally {
      setAllowing(false);
    }
  };
  const deny = () => !busy && respond({ behavior: 'deny' });
  const why = useDenyReason((message) => respond({ behavior: 'deny', message }), busy);
  const title = apps.length === 1 ? `Let ${APP.name} use ${apps[0]!.app.name}?` : `Let ${APP.name} use ${apps.length} apps?`;
  return (
    <Card
      title={title}
      keys={withReason(why, {
        escape: deny,
        mod: can ? () => void allow(false) : undefined,
        modShift: can ? () => void allow(true) : undefined,
        digit: (n) => (n === 1 ? deny() : !can ? undefined : n === 2 ? void allow(true) : n === 3 ? void allow(false) : undefined),
      })}
    >
      {reason && <p className="text-body text-fg-secondary">{reason}</p>}
      {here && <ComputerPermissions />}
      <ul aria-label="Apps" className="flex flex-col divide-y divide-line-subtle rounded-lg inset-ring inset-ring-line">
        {apps.map((a) => {
          const top = a.maxTier ?? 'view';
          const options = TIER_ORDER.slice(0, TIER_ORDER.indexOf(top) + 1).map((t) => ({ value: t, label: TIER_LABEL[t] }));
          return (
            <li key={a.app.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
              <span className="min-w-0 truncate text-body text-fg">{a.app.name}</span>
              {can ? (
                <Select
                  variant="ghost"
                  aria-label={`What ${APP.name} may do in ${a.app.name}`}
                  options={options}
                  value={tiers[a.app.id] ?? 'view'}
                  onValueChange={(tier) => setTiers((all) => ({ ...all, [a.app.id]: tier }))}
                  disabled={busy || options.length === 1}
                />
              ) : (
                <span className="text-body text-fg-muted">{TIER_LABEL[a.tier ?? 'view']}</span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-footnote text-fg-muted">
        {here
          ? background
            ? `${APP.name} works in these apps in the background, one at a time, without your mouse and keyboard, and sees only their windows.`
            : `${APP.name} sees only these apps in its screenshots. Taking over your mouse and keyboard asks again, unless Settings › System says otherwise.`
          : remote
            ? remoteNote(remote)
            : NOT_HERE}
      </p>
      {why.open && <ReasonField why={why} sending={busy} />}
      <div className="@container flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Action label="Don’t allow" caps={['1', 'Esc']} disabled={busy} onClick={deny} />
          <SayWhy why={why} disabled={busy} />
        </div>
        {can && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Action label="Always allow" caps={['2', SHIFT, MOD, ENTER]} disabled={busy} onClick={() => void allow(true)} />
            <Action primary label="Allow for this session" caps={['3', MOD, ENTER]} disabled={busy} onClick={() => void allow(false)} />
          </div>
        )}
      </div>
    </Card>
  );
}

/**
 * FullControl: the assistant wants the mouse and keyboard. While it has them the other apps are hidden, the screen's
 * edges glow, and holding Esc for a second takes them back. "Always" switches Settings › System to Full control.
 */
function FullControlRequest({ sessionId, request, sending, respond }: { sessionId: string; request: PermissionRequest; sending: boolean; respond: Respond }) {
  const input = asRecord(request.input);
  const apps = (Array.isArray(input.apps) ? input.apps : []) as AppGrant[];
  const reason = str(input.reason);
  const here = useComputerHere(input);
  const remote = useRemoteComputer(input);
  const can = !!here || !!remote;
  const [allowing, setAllowing] = useState(false);
  const busy = sending || allowing;
  const allow = async (always: boolean) => {
    if (busy || !can) return;
    if (!here) return respond({ behavior: 'allow', computer: { always } });
    setAllowing(true);
    try {
      await desktop!.computer!.allowControl({ backend: here, sessionId, always });
      respond({ behavior: 'allow' });
    } catch (e) {
      toast.error(describeError(e).message);
    } finally {
      setAllowing(false);
    }
  };
  const keep = () => !busy && respond({ behavior: 'deny' });
  const why = useDenyReason((message) => respond({ behavior: 'deny', message }), busy);
  return (
    <Card
      title={`Let ${APP.name} take over your mouse and keyboard?`}
      keys={withReason(why, {
        escape: keep,
        mod: can ? () => void allow(false) : undefined,
        modShift: can ? () => void allow(true) : undefined,
        digit: (n) => (n === 1 ? keep() : !can ? undefined : n === 2 ? void allow(true) : n === 3 ? void allow(false) : undefined),
      })}
    >
      {reason && <p className="text-body text-fg-secondary">{reason}</p>}
      {here && <ComputerPermissions />}
      <p className="text-body text-fg-secondary">
        {apps.length ? `It works in ${apps.map((g) => g.app.name).join(', ')}; other apps are hidden meanwhile. ` : 'Other apps are hidden meanwhile. '}
        Hold <Kbd>Esc</Kbd> for a second to take your computer back.
      </p>
      {!here && <p className="text-footnote text-fg-muted">{remote ? remoteNote(remote) : NOT_HERE}</p>}
      {why.open && <ReasonField why={why} sending={busy} />}
      <div className="@container flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Action label="Keep control" caps={['1', 'Esc']} disabled={busy} onClick={keep} />
          <SayWhy why={why} disabled={busy} />
        </div>
        {can && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Action label="Always allow" caps={['2', SHIFT, MOD, ENTER]} disabled={busy} onClick={() => void allow(true)} />
            <Action primary label="Allow" caps={['3', MOD, ENTER]} disabled={busy} onClick={() => void allow(false)} />
          </div>
        )}
      </div>
    </Card>
  );
}

/**
 * ExitPlanMode: "Atelier proposed a plan" with Open plan (the plan itself is read in the Plan
 * pane, where text can be selected to comment on it), then Reject, Revise… (Esc), Accept (⇧⌘↵) and Accept and auto mode
 * (⌘↵) with a chevron for the other modes. Comments made on the plan go with a revision.
 */
function PlanApproval({
  sessionId,
  request,
  sending,
  respond,
  onOpenPlan,
}: {
  sessionId: string;
  request: PermissionRequest;
  sending: boolean;
  respond: Respond;
  onOpenPlan: (() => void) | undefined;
}) {
  const [revising, setRevising] = useBegun('revising', () => false);
  const [feedback, setFeedback] = useBegun('feedback', () => '');
  const comments = usePlanComments(sessionId);
  // The comments go once the answer has arrived: one that couldn't be sent leaves them to send again.
  const answer = (given: PermissionAnswer) => void respond(given).then((sent) => sent && planComments.clear(sessionId));
  const accept = (mode: 'auto' | 'default' | 'acceptEdits') => {
    if (sending) return;
    answer({ behavior: 'allow', mode });
  };
  const reject = () => {
    if (sending) return;
    answer({ behavior: 'deny' });
  };
  const message = revisionMessage(feedback, comments);
  const revise = () => {
    if (sending || !message) return;
    answer({ behavior: 'deny', message });
  };
  // Revise… and Esc open and close the field; comments already made go with what is typed there.
  const toggleRevising = () => setRevising((r) => !r);
  return (
    <Card
      title={`${APP.name} proposed a plan`}
      action={
        onOpenPlan && (
          <button type="button" onClick={onOpenPlan} className="shrink-0 rounded-xs text-body text-interactive-text underline-offset-2 outline-none hover:underline focus-ring">
            Open plan
          </button>
        )
      }
      // While what should change is being written ⌘↵ sends that; it must never accept.
      keys={revising ? { escape: toggleRevising, mod: revise } : { escape: toggleRevising, mod: () => accept('auto'), modShift: () => accept('default') }}
    >
      {!onOpenPlan && (
        <div className="max-h-[480px] overflow-y-auto rounded-xl px-4 py-3 inset-ring inset-ring-line">
          <Markdown text={str(asRecord(request.input).plan)} streaming={false} />
        </div>
      )}
      {comments.length > 0 && (
        <p className="text-footnote text-fg-muted">
          {comments.length} comment{comments.length === 1 ? '' : 's'} on the plan will go with your revision.
        </p>
      )}
      {revising && (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            revise();
          }}
        >
          <GrowingField
            autoFocus
            aria-label="What should change"
            placeholder="What should change?"
            value={feedback}
            maxLength={1500}
            onChange={(e) => setFeedback(e.target.value)}
            className="flex-1"
          />
          <Button type="submit" size="md" variant="primary" disabled={sending || !message}>
            Send revision
          </Button>
        </form>
      )}
      <div className="@container flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Action label="Reject" disabled={sending} onClick={reject} />
          <Action label="Revise…" caps={['Esc']} aria-expanded={revising} disabled={sending} onClick={toggleRevising} />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Action label="Accept" caps={[SHIFT, MOD, ENTER]} disabled={sending} onClick={() => accept('default')} />
          <SplitAction
            menuLabel="Other ways to accept"
            main={<Action primary label="Accept and auto mode" caps={[MOD, ENTER]} disabled={sending} onClick={() => accept('auto')} className="rounded-r-none" />}
            menu={
              <>
                <MenuItem description="Edits go ahead; other actions still ask" onClick={() => accept('acceptEdits')}>
                  Accept and auto-accept edits
                </MenuItem>
                <MenuItem description="Every edit asks first" onClick={() => accept('default')}>
                  Accept and approve each edit
                </MenuItem>
              </>
            }
          />
        </div>
      </div>
    </Card>
  );
}

/** One question's state: the chosen option labels, and the person's own answer (null while "Other" is not chosen). */
export interface Choice {
  picked: string[];
  other: string | null;
  /** Their own words while another option is chosen, for when they come back to them. */
  typed?: string;
  /** Where they pointed in the question's picture, in percent. */
  spots?: { x: number; y: number }[];
}

/** The answer sent for a question: chosen labels in option order, then the person's own text, joined by ", ". */
export function answerText(question: Question, choice: Choice): string {
  const picked = question.options.map((o) => o.label).filter((label) => choice.picked.includes(label));
  const spots = (choice.spots ?? []).map((s, i, all) => `${all.length > 1 ? `spot ${i + 1}: ` : ''}${Math.round(s.x)}% from the left, ${Math.round(s.y)}% from the top`).join('; ');
  return [...picked, spots, choice.other?.trim() ?? ''].filter(Boolean).join(', ');
}

function QuestionCard({ request, sending, respond }: { request: QuestionRequest; sending: boolean; respond: Respond }) {
  const [choices, setChoices] = useBegun<Choice[]>('choices', () => request.questions.map(() => ({ picked: [], other: null })));
  const answers = Object.fromEntries(request.questions.map((q, i) => [q.question, answerText(q, choices[i]!)]));
  const complete = Object.values(answers).every(Boolean);
  const update = (index: number, next: (c: Choice) => Choice) => setChoices((cs) => cs.map((c, i) => (i === index ? next(c) : c)));
  const submit = () => !sending && complete && respond({ answers });
  const skip = () => !sending && respond({ answers: {} });
  // Esc in an answer being written leaves the field; the words aren't thrown away with one key.
  const escape = () => {
    const field = document.activeElement;
    const card = field instanceof HTMLTextAreaElement && field.value.trim() ? field.closest<HTMLElement>('[data-ask]') : null;
    if (card) card.focus();
    else skip();
  };
  const choose = (label: string) => (c: Choice): Choice => ({ ...c, picked: [label], other: null, typed: c.other ?? c.typed });
  // With one question its options are numbered, and a digit picks (or, for several answers, toggles) the option.
  const single = request.questions.length === 1 ? request.questions[0]! : null;
  const pick = (n: number) => {
    const o = single?.options[n - 1];
    if (!single || !o) return;
    update(0, (c) => (single.multiSelect ? { ...c, picked: c.picked.includes(o.label) ? c.picked.filter((l) => l !== o.label) : [...c.picked, o.label] } : choose(o.label)(c)));
  };

  return (
    <Card title={request.questions.length === 1 ? 'A question for you' : `${request.questions.length} questions for you`} keys={{ escape, mod: complete ? submit : undefined, digit: single ? pick : undefined }}>
      {request.questions.map((q, i) => {
        const choice = choices[i]!;
        const type = q.multiSelect || (q.mark && !q.options.length) ? 'checkbox' : 'radio';
        const name = `${request.callId}:${i}`;
        return (
          <fieldset key={i} className="flex flex-col gap-0.5">
            <legend className="mb-2 flex items-center gap-2">
              <Badge>{q.header}</Badge>
              <span className="text-body-strong text-fg">{q.question}</span>
            </legend>
            {q.mark && (
              <PointAt
                picture={q.mark}
                spots={choice.spots ?? []}
                onChange={(spots) => update(i, (c) => ({ ...c, spots }))}
              />
            )}
            <div className={q.options.some((o) => o.look) ? 'mb-1 grid grid-cols-2 gap-2 @lg:grid-cols-3' : 'contents'}>
            {q.options.map((o, j) => (
              <Option
                key={j}
                look={o.look}
                type={type}
                name={name}
                label={o.label}
                number={single ? j + 1 : undefined}
                description={o.description}
                checked={choice.picked.includes(o.label)}
                onChange={() =>
                  update(i, (c) =>
                    q.multiSelect
                      ? { ...c, picked: c.picked.includes(o.label) ? c.picked.filter((l) => l !== o.label) : [...c.picked, o.label] }
                      : choose(o.label)(c),
                  )
                }
              />
            ))}
            </div>
            <Option
              type={type}
              name={name}
              label={q.mark && !q.options.length ? 'Add a note' : 'Other'}
              checked={choice.other !== null}
              onChange={() => update(i, (c) => (q.multiSelect || q.mark ? { ...c, other: c.other === null ? (c.typed ?? '') : null, typed: c.other ?? c.typed } : { ...c, picked: [], other: c.other ?? c.typed ?? '' }))}
            />
            {choice.other !== null && (
              <GrowingField
                autoFocus
                aria-label={`Your answer to “${q.question}”`}
                placeholder="Type your answer"
                value={choice.other}
                maxLength={4000}
                onChange={(e) => update(i, (c) => ({ ...c, other: e.target.value }))}
                className="mt-1 ml-[38px] w-auto"
              />
            )}
          </fieldset>
        );
      })}
      <div className="@container flex flex-wrap items-center justify-between gap-2">
        <Action label="Skip" caps={['Esc']} disabled={sending} onClick={skip} />
        <Action primary label="Submit" caps={[MOD, ENTER]} disabled={!complete || sending} onClick={submit} />
      </div>
    </Card>
  );
}

function Option({
  type,
  name,
  label,
  number,
  description,
  look,
  checked,
  onChange,
}: {
  type: 'radio' | 'checkbox';
  name: string;
  label: string;
  /** The digit that picks it (single questions). */
  number?: number | undefined;
  description?: string;
  /** What it looks like: then it is a tile to look at. */
  look?: OptionLook | undefined;
  checked: boolean;
  onChange(): void;
}) {
  if (look)
    return (
      <label className={cn('relative flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl has-focus-visible:shadow-[var(--at-shadow-focus)]', checked ? 'bg-fill-ghost-selected inset-ring-2 inset-ring-interactive' : 'inset-ring inset-ring-line hover:bg-fill-ghost-hover')}>
        <input type={type} name={name} checked={checked} onChange={onChange} className="sr-only" />
        <Look look={look} />
        <span className="flex items-start gap-2 px-3 py-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-body text-fg">{label}</span>
            {description && <span className="line-clamp-2 text-footnote text-fg-muted">{description}</span>}
          </span>
          {checked ? <Icon icon={Check} className="mt-0.5 shrink-0" /> : number !== undefined && <Caps keys={[String(number)]} className="mt-0.5" />}
        </span>
      </label>
    );
  return (
    <label
      className={cn(
        // Relative: the visually hidden input is positioned inside its label, not somewhere far down the transcript.
        'relative flex items-start gap-3 rounded-lg px-2.5 py-1.5 has-focus-visible:shadow-[var(--at-shadow-focus)]',
        checked ? 'bg-fill-ghost-selected' : 'hover:bg-fill-ghost-hover',
      )}
    >
      <input type={type} name={name} checked={checked} onChange={onChange} className="sr-only" />
      <span
        aria-hidden
        className={cn(
          'mt-0.5 flex size-4 shrink-0 items-center justify-center text-on-interactive',
          type === 'radio' ? 'rounded-full' : 'rounded-xs',
          checked ? 'bg-interactive' : 'inset-ring inset-ring-line-strong',
        )}
      >
        {checked && (type === 'radio' ? <span className="size-1.5 rounded-full bg-current" /> : <Icon icon={Check} className="size-3" />)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body text-fg">{label}</span>
        {description && <span className="text-footnote text-fg-muted">{description}</span>}
      </span>
      {number !== undefined && <Caps keys={[String(number)]} className="mt-0.5" />}
    </label>
  );
}

/** A drawing is shown as a picture, so nothing in it can run or load. White behind it, as it was most likely drawn for. */
function Look({ look }: { look: OptionLook }) {
  const src = look.picture ? blobUrl(look.picture.blob) : look.svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNamespace(look.svg))}` : null;
  return (
    <span aria-hidden="true" className="m-1 mb-0 flex h-28 overflow-hidden rounded-lg bg-[#fff]">
      {src ? <img src={src} alt="" className={cn('size-full', look.picture ? 'object-cover' : 'object-contain p-2')} /> : look.colors?.map((c, i) => <span key={i} className="h-full flex-1" style={{ background: c }} />)}
    </span>
  );
}

/** An SVG shown as a picture needs its namespace, which models leave out. */
export const withNamespace = (svg: string) => (/^<svg[^>]*\sxmlns=/i.test(svg) ? svg : svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"'));

const MAX_SPOTS = 9;

/** A picture to point at: a click puts a numbered pin, a click on a pin takes it away; the arrow keys move the last one. */
function PointAt({ picture, spots, onChange }: { picture: { blob: string }; spots: readonly { x: number; y: number }[]; onChange(spots: { x: number; y: number }[]): void }) {
  const put = (x: number, y: number) => onChange([...spots.slice(0, MAX_SPOTS - 1), { x, y }]);
  const bound = (n: number) => Math.max(0, Math.min(100, n));
  return (
    <div className="mb-2 flex flex-col gap-1.5">
      <div className="relative mx-auto w-fit max-w-full overflow-hidden rounded-xl inset-ring inset-ring-line">
        <button
          type="button"
          aria-label="Click where you mean. With the keyboard: Enter puts a pin, the arrow keys move it."
          className="block cursor-crosshair outline-none focus-ring"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            // From the keyboard a click has no place: the middle, to be moved from there.
            if (e.detail === 0) put(50, 50);
            else put(bound(((e.clientX - box.left) / box.width) * 100), bound(((e.clientY - box.top) / box.height) * 100));
          }}
          onKeyDown={(e) => {
            const by = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[e.key];
            const last = spots.at(-1);
            if (!by || !last) return;
            e.preventDefault();
            onChange([...spots.slice(0, -1), { x: bound(last.x + by[0]!), y: bound(last.y + by[1]!) }]);
          }}
        >
          <img src={blobUrl(picture.blob)} alt="" draggable={false} className="block max-h-[clamp(160px,100dvh-500px,45vh)] max-w-full" />
        </button>
        {spots.map((s, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Remove pin ${i + 1}`}
            onClick={() => onChange(spots.filter((_, j) => j !== i))}
            className="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-[#fff] bg-[#ea580c] text-caption font-medium text-[#fff] shadow-md outline-none focus-ring"
            style={{ left: `${s.x}%`, top: `${s.y}%` }}
          >
            {i + 1}
          </button>
        ))}
      </div>
      <p className="text-center text-footnote text-fg-muted">{spots.length ? 'Click a pin to take it away.' : 'Click the spot you mean.'}</p>
    </div>
  );
}

/** One field of a connector's form, read from its flat JSON Schema property. */
export interface ElicitationField {
  name: string;
  label: string;
  description?: string;
  required: boolean;
  kind: 'text' | 'number' | 'integer' | 'boolean' | 'choice' | 'choices';
  /** Text fields: the input type their `format` asks for. */
  inputType?: 'text' | 'email' | 'url' | 'date' | 'datetime-local';
  /** Choices from `enum` (named by `enumNames`) or from `oneOf`/`anyOf` entries of `{ const, title }`. */
  options?: { value: string; label: string }[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
}

type FieldValue = string | boolean | string[];

const INPUT_TYPES: Record<string, ElicitationField['inputType']> = { email: 'email', uri: 'url', date: 'date', 'date-time': 'datetime-local' };

function choiceOptions(schema: Record<string, unknown>): ElicitationField['options'] {
  const names: unknown[] = Array.isArray(schema.enumNames) ? schema.enumNames : [];
  if (Array.isArray(schema.enum)) return schema.enum.map((v, i) => ({ value: String(v), label: str(names[i]) || String(v) }));
  const variants: unknown[] | undefined = Array.isArray(schema.oneOf) ? schema.oneOf : Array.isArray(schema.anyOf) ? schema.anyOf : undefined;
  return variants?.map(asRecord).map((v) => ({ value: String(v.const), label: str(v.title) || String(v.const) }));
}

/** The form a connector asks for, one field per property; properties of other types are left out. */
export function elicitationFields(schema: Record<string, unknown> | undefined): ElicitationField[] {
  const required = new Set(Array.isArray(schema?.required) ? schema.required.map(String) : []);
  return Object.entries(asRecord(schema?.properties)).flatMap(([name, raw]): ElicitationField[] => {
    const p = asRecord(raw);
    const base = { name, label: str(p.title) || name, required: required.has(name), ...(str(p.description) ? { description: str(p.description) } : {}) };
    const options = choiceOptions(p);
    const items = choiceOptions(asRecord(p.items));
    if (p.type === 'array' && items) return [{ ...base, kind: 'choices', options: items }];
    if (options) return [{ ...base, kind: 'choice', options }];
    if (p.type === 'boolean') return [{ ...base, kind: 'boolean' }];
    if (p.type === 'number' || p.type === 'integer')
      return [{ ...base, kind: p.type, ...(typeof p.minimum === 'number' ? { minimum: p.minimum } : {}), ...(typeof p.maximum === 'number' ? { maximum: p.maximum } : {}) }];
    if (p.type === 'string')
      return [{ ...base, kind: 'text', inputType: (Object.hasOwn(INPUT_TYPES, str(p.format)) && INPUT_TYPES[str(p.format)]) || 'text', ...(typeof p.maxLength === 'number' ? { maxLength: p.maxLength } : {}) }];
    return [];
  });
}

function initialValue(field: ElicitationField, schema: Record<string, unknown> | undefined): FieldValue {
  const given = asRecord(asRecord(schema?.properties)[field.name]).default;
  if (field.kind === 'boolean') return given === true;
  if (field.kind === 'choices') return Array.isArray(given) ? given.map(String) : [];
  return given === undefined ? '' : String(given);
}

/** The answer's content, or null while a required field is empty or a number doesn't parse. */
export function elicitationContent(fields: ElicitationField[], values: Record<string, FieldValue>): NonNullable<ElicitationAnswer['content']> | null {
  const content: NonNullable<ElicitationAnswer['content']> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (typeof value === 'boolean') content[field.name] = value;
    else if (Array.isArray(value) && value.length) content[field.name] = value;
    else if (typeof value === 'string' && value.trim()) {
      if (field.kind === 'number' || field.kind === 'integer') {
        const n = Number(value);
        if (!Number.isFinite(n) || (field.kind === 'integer' && !Number.isInteger(n))) return null;
        content[field.name] = n;
      } else content[field.name] = value;
    } else if (field.required) return null;
  }
  return content;
}

/** A connector asks during a tool call: for a few values (form mode), or to open a link (URL mode). */
function ElicitationCard({ request, sending, respond }: { request: ElicitationRequest; sending: boolean; respond: Respond }) {
  return request.url ? (
    <ElicitationLink request={request} url={request.url} sending={sending} respond={respond} />
  ) : (
    <ElicitationForm request={request} sending={sending} respond={respond} />
  );
}

function ElicitationForm({ request, sending, respond }: { request: ElicitationRequest; sending: boolean; respond: Respond }) {
  const [fields] = useState(() => elicitationFields(request.requestedSchema));
  const [values, setValues] = useBegun<Record<string, FieldValue>>('values', () => Object.fromEntries(fields.map((f) => [f.name, initialValue(f, request.requestedSchema)])));
  const content = elicitationContent(fields, values);
  const set = (name: string, value: FieldValue) => setValues((v) => ({ ...v, [name]: value }));

  return (
    <Card title={`${request.server} asks for information`}>
      <p className="text-body break-words whitespace-pre-wrap text-fg-secondary">{request.message}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (content) respond({ action: 'accept', content });
        }}
      >
        {fields.map((f) => {
          const value = values[f.name]!;
          const label = (
            <>
              {f.label}
              {!f.required && <span className="font-normal text-fg-muted"> (optional)</span>}
            </>
          );
          if (f.kind === 'boolean')
            return <Option key={f.name} type="checkbox" name={f.name} label={f.label} description={f.description} checked={value === true} onChange={() => set(f.name, value !== true)} />;
          if (f.kind === 'choice' || f.kind === 'choices')
            return (
              <fieldset key={f.name} className="flex flex-col gap-0.5">
                <legend className="mb-1.5 text-body-strong text-fg">{label}</legend>
                {f.description && <p className="mb-1 text-footnote text-fg-muted">{f.description}</p>}
                {f.options!.map((o, j) => {
                  const picked = Array.isArray(value) ? value.includes(o.value) : value === o.value;
                  return (
                    <Option
                      key={j}
                      type={f.kind === 'choice' ? 'radio' : 'checkbox'}
                      name={`${request.server}:${f.name}`}
                      label={o.label}
                      checked={picked}
                      onChange={() => set(f.name, Array.isArray(value) ? (picked ? value.filter((v) => v !== o.value) : [...value, o.value]) : o.value)}
                    />
                  );
                })}
              </fieldset>
            );
          return (
            <Field key={f.name} label={label} description={f.description}>
              <TextField
                type={f.kind === 'text' ? f.inputType : 'number'}
                step={f.kind === 'integer' ? 1 : 'any'}
                min={f.minimum}
                max={f.maximum}
                maxLength={f.maxLength}
                value={value as string}
                onChange={(e) => set(f.name, e.target.value)}
              />
            </Field>
          );
        })}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" variant="primary" disabled={!content || sending}>
            Submit
          </Button>
          <Button size="sm" disabled={sending} onClick={() => respond({ action: 'decline' })}>
            Decline
          </Button>
          <Button size="sm" variant="ghost" disabled={sending} onClick={() => respond({ action: 'cancel' })}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** URL mode: the full address, opened only when the person chooses to. */
function ElicitationLink({ request, url, sending, respond }: { request: ElicitationRequest; url: string; sending: boolean; respond: Respond }) {
  return (
    <Card title={`${request.server} asks you to open a link`}>
      <p className="text-body break-words whitespace-pre-wrap text-fg-secondary">{request.message}</p>
      <div className="flex items-center gap-2 rounded-lg bg-code-background py-1.5 pr-1.5 pl-3 inset-ring inset-ring-line">
        <code className="min-w-0 flex-1 font-mono text-code break-all text-fg">{url}</code>
        <Button size="xs" variant="ghost" leadingIcon={ExternalLink} disabled={!/^https?:\/\//i.test(url)} onClick={() => openExternal(url)}>
          Open link
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={sending} onClick={() => respond({ action: 'accept' })}>
          Accept
        </Button>
        <Button size="sm" variant="ghost" disabled={sending} onClick={() => respond({ action: 'decline' })}>
          Decline
        </Button>
      </div>
    </Card>
  );
}
