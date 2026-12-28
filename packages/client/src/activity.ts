/**
 * Code's compact transcript (design/components.md › Code activity): a running run of tool calls reads as what it does
 * right now ("Creating launch.json"); a finished one as its summary (`activitySummary` in tool-cards.tsx).
 */
import { OWN_STEP_FIELDS, STEP_FIELD, stepLine } from '@atelier/protocol';
import type { ActivityStepView } from './turns.ts';
import { displayPath } from './paths.ts';

type ToolView = Extract<ActivityStepView, { kind: 'tool' }>;

/** Calls that keep their own card in the compact transcript: a plan to read, a sub-agent to follow, memory steps with their links. */
export const OWN_CARD = new Set(['ExitPlanMode', 'Agent', 'MemorySearch', 'MemoryView', 'MemoryUpdate', 'ChatSearch', 'ChatRead']);

/** What `Show` is getting ready, while it looks things up. */
const SHOWING: Record<string, string> = { pictures: 'Finding pictures', products: 'Putting the products side by side', sounds: 'Getting the sounds ready', quiz: 'Making a quiz', places: 'Finding the places', weather: 'Getting the forecast', timer: 'Setting up the timer' };

const input = (step: ToolView) => (step.call.input && typeof step.call.input === 'object' ? (step.call.input as Record<string, unknown>) : {});
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Calls in the run that failed: an error result, or a command that exited with another code than 0. */
export function failedCount(steps: readonly ActivityStepView[]): number {
  return steps.filter((step) => {
    if (step.kind !== 'tool' || !step.result) return false;
    if (step.result.isError) return true;
    if (step.call.name !== 'Bash') return false;
    const result = step.result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    const exit = /\n\nExit code (-?\d+)\.$/m.exec(result);
    return !!exit && exit[1] !== '0';
  }).length;
}

/**
 * The steps, with what the model already wrote about one whose input is still arriving (`inputs`, by the step's key):
 * a long file being written then says what it is for from the start. Only a finished line counts, not half a word.
 */
export function withStreamedPurpose(steps: readonly ActivityStepView[], inputs: Record<string, string>): ActivityStepView[] {
  return steps.map((step) => {
    const json = step.kind === 'tool' && step.running ? inputs[step.key] : undefined;
    if (step.kind !== 'tool' || !json || stepLine(step.call)) return step;
    for (const field of [STEP_FIELD, OWN_STEP_FIELDS[step.call.name]]) {
      const written = field && new RegExp(`"${field}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(json)?.[1];
      if (!written) continue;
      try {
        return { ...step, call: { ...step.call, input: { ...input(step), [STEP_FIELD]: JSON.parse(written) as string } } };
      } catch {
        // Not valid text after all: the plain label stands.
      }
    }
    return step;
  });
}

/**
 * What a running run of calls is doing now: the step still running, else the latest one. `asking`: the call an open
 * card belongs to (the person is being asked about it), so "Asking…" shows only while it really asks. The model's own
 * words for the step come first, when it gave any.
 */
export function activityLabel(steps: readonly ActivityStepView[], root: string | null, asking: string | null = null): string {
  const step = steps.findLast((s) => s.kind === 'tool' && s.running) ?? steps.at(-1);
  if (!step) return 'Working';
  // After an error the conversation goes on from, the next thing is thought about.
  if (step.kind === 'thinking' || step.kind === 'error') return 'Thinking';
  if (step.kind === 'notice') {
    if (step.notice.kind === 'continued') return 'Not finished yet, carrying on';
    if (step.notice.kind === 'terminal') return 'Reading the terminal';
    return step.notice.kind === 'agent' ? 'A background agent finished' : `Reading a message from ${MESSAGE_FROM[step.notice.from.relation]}`;
  }
  const purpose = asking === step.call.id ? null : stepLine(step.call);
  if (purpose) return purpose;
  const args = input(step);
  const path = () => displayPath(text(args.file_path), root);
  switch (step.call.name) {
    case 'Bash':
      return text(args.description) || 'Running a command';
    case 'Read': {
      // A folder can't be told from a file before the answer comes, except the folder itself.
      const target = text(args.file_path).replace(/[\\/]+$/, '');
      return !target || target === '.' || (root && target === root.replace(/[\\/]+$/, '')) ? 'Looking through the folder' : `Reading ${path()}`;
    }
    case 'Write':
      return `Creating ${path()}`;
    case 'Edit':
      return `Editing ${path()}`;
    case 'SaveImage':
    case 'SaveVideo':
    case 'SaveAudio':
      return `Saving ${path()}`;
    case 'Glob':
    case 'Grep':
      return `Searching for ${text(args.pattern)}`;
    case 'WebFetch':
      return `Fetching ${text(args.url)}`;
    case 'WebSearch':
      return 'Searching the web';
    case 'Show':
      return SHOWING[text(args.kind)] ?? 'Making a card';
    case 'Schedule':
      return args.action === 'create' ? 'Scheduling' : 'Checking what is scheduled';
    case 'TodoWrite':
      return 'Updating the task list';
    case 'Skill':
      return 'Loading a skill';
    case 'AskUser':
      return 'Asking a question';
    case 'BashOutput':
      return 'Checking a command';
    case 'KillShell':
      return 'Stopping a command';
    case 'TaskStop':
      return 'Stopping a background task';
    case 'ChangeDirectory':
      return 'Changing folder';
    case 'AddConnector':
      return `Adding ${text(args.name) || 'a connector'}`;
    case 'ComputerAccess':
      return asking === step.call.id ? 'Asking to use your computer' : 'Using your computer';
    case 'ComputerApps':
      return 'Looking up apps';
    case 'OpenApp':
      // It asks for an app it may not use yet on the same card as ComputerAccess.
      return asking === step.call.id ? 'Asking to use your computer' : `Opening ${text(args.app)}`;
    case 'Screenshot':
      return 'Taking a screenshot';
    case 'FullControl':
      if (args.action === 'release') return 'Handing back the mouse and keyboard';
      return asking === step.call.id ? 'Asking for the mouse and keyboard' : 'Using your computer';
    case 'ComputerAction':
      return 'Using your computer';
    case 'SendMessage':
      return `Messaging ${messageTargetKind(text(args.to))}`;
    case 'ListSessions':
      return 'Looking up sessions';
    case 'ArtifactState':
      return 'Checking the artifact';
    case 'Widget':
      return args.action === 'offer' ? 'Thinking' : args.action === 'data' ? 'Updating a widget' : 'Reading how widgets are made';
    case 'Time':
      return 'Checking the time';
    case 'Usage':
      return 'Checking usage';
    default:
      return step.call.name.startsWith('mcp__') ? 'Using a connector' : `Using ${step.call.name}`;
  }
}

/** Who a message another agent sent came from, as the transcript says it. */
export const MESSAGE_FROM = { session: 'another session', parent: 'the parent session', 'sub-agent': 'a sub-agent' } as const;

type NoticeView = Extract<ActivityStepView, { kind: 'notice' }>;

/**
 * The part of a run's summary for what other agents said: "a message from a sub-agent", "4 messages from sub-agents",
 * "2 background agents finished". Empty when there is none.
 */
export function noticePhrases(steps: readonly ActivityStepView[]): string[] {
  const notices = steps.filter((s): s is NoticeView => s.kind === 'notice');
  const phrases: string[] = [];
  const from = new Map<string, number>();
  for (const n of notices) if (n.notice.kind === 'message') from.set(n.notice.from.relation, (from.get(n.notice.from.relation) ?? 0) + 1);
  const many = { session: 'other sessions', parent: 'the parent session', 'sub-agent': 'sub-agents' } as const;
  for (const [relation, count] of from) {
    const key = relation as keyof typeof MESSAGE_FROM;
    phrases.push(count === 1 ? `a message from ${MESSAGE_FROM[key]}` : `${count} messages from ${many[key]}`);
  }
  const ended = notices.filter((n) => n.notice.kind === 'agent').length;
  if (ended) phrases.push(ended === 1 ? 'a background agent finished' : `${ended} background agents finished`);
  const terminal = notices.filter((n) => n.notice.kind === 'terminal').length;
  if (terminal) phrases.push('heard from the terminal');
  const checked = notices.filter((n) => n.notice.kind === 'continued').length;
  if (checked) phrases.push(checked === 1 ? 'carried on after a check' : `carried on after ${checked} checks`);
  return phrases;
}

/** How a run's line names the errors in it that the conversation went on from; null without any. */
export function errorPhrase(steps: readonly ActivityStepView[]): string | null {
  const n = steps.filter((s) => s.kind === 'error').length;
  return n ? (n === 1 ? 'an error occurred' : `${n} errors occurred`) : null;
}

/** A run's line with its errors at the end: "Ran 3 commands, an error occurred", or "An error occurred" alone. */
export function withErrors(line: string, errors: string | null): string {
  if (!errors) return line;
  return line ? `${line}, ${errors}` : errors.charAt(0).toUpperCase() + errors.slice(1);
}

/** Who a SendMessage call writes to, from its `to`: "parent", a sub-agent's task id, or a session id. */
export function messageTargetKind(to: string): string {
  return to === 'parent' ? 'the parent session' : to.startsWith('agent:') ? 'a sub-agent' : 'another session';
}
