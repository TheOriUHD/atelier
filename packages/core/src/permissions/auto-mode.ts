/**
 * Auto mode (docs/ARCHITECTURE.md §8): a reviewing model decides the calls that would otherwise ask the person. It reads
 * everything the person said or allowed (messages, answers to questions, an approved plan, actions they let through) and
 * the agent's earlier calls, never what a tool brought back, so a hostile file or page can't talk to it.
 */
import { withoutStepField, type Message } from '@atelier/protocol';
import { approvedMode } from '../tools/exit-plan-mode.ts';

/** Blocks in a row, and in all, after which Auto mode pauses and the person is asked again. */
export const BLOCKS_IN_A_ROW = 3;
export const BLOCKS_TOTAL = 20;

/** Calls that only look: left out of the review's history, as they change nothing. */
const LOOKUPS = new Set(['Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'BashOutput', 'WebSearch', 'Time', 'Usage', 'Screenshot', 'ComputerApps']);
const REQUESTS = 14;
/** A message this short may be a yes: the reviewer needs what it answered. */
const SHORT = 240;
const ACTIONS = 30;

export interface ReviewSubject {
  /** The person's messages: the top-level session's, where they write. */
  conversation: readonly Message[];
  /** The acting session's messages, when a sub-agent acts; its task is its first message. */
  agent?: readonly Message[] | undefined;
  call: { name: string; input: unknown };
  /** Why the engine sent it for review (a dangerous command's warning, a protected file). */
  reason: string;
  cwd: string | null;
  /** Co-op: who wrote each message (a guest's turn is reviewed for the host, who must know whose words are whose). */
  authors?: (m: Message) => { name: string; host: boolean };
  /** Actions the person allowed on a card in this session, oldest first (`allowedAction`). */
  allowed?: readonly string[] | undefined;
}

/** Co-op: a guest's turn as the review sees it (agent/chat-service.ts guestReview, prompts/auto-mode-coop.md). */
export interface GuestReview {
  /** The host's name: the folder, the terminal and the computer are theirs. */
  host: string;
  /** Whose turn it is. */
  guest: string;
  authors: (m: Message) => { name: string; host: boolean };
}

/** Every tag escaped, not only Atelier's: nothing the agent wrote can close or forge one here. */
const escapeTags = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const said = (m: Message) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();

/**
 * An Edit's or Write's `reason` (Settings › Code › Explain each change) is the agent arguing for its own call, and it
 * may have been talked into it by what it read: the review judges what the call does. So is what it says a step is for.
 */
function withoutPlea(name: string, sent: unknown): unknown {
  const input = withoutStepField(sent);
  if ((name !== 'Edit' && name !== 'Write') || !input || typeof input !== 'object') return input ?? {};
  const { reason: _, ...rest } = input as Record<string, unknown>;
  return rest;
}

/** An action the person let through, as the review's list of them shows it. */
export const allowedAction = (call: { name: string; input: unknown }): string => `- ${call.name} ${clip(JSON.stringify(withoutPlea(call.name, call.input)), 400)}`;

/**
 * What the person said, in order: their messages (a short one with the end of the reply it answers, or "yes" would say
 * nothing), what they chose when the agent asked, and the plan they approved. The questions and the plan are the agent's
 * words, but the person read them and agreed. In co-op it isn't known who answered, so only messages count there.
 */
function personsWords(conversation: readonly Message[], from: ((m: Message) => string) | null): string[] {
  const calls = new Map<string, { name: string; input: unknown }>();
  let reply = '';
  return conversation.flatMap((m) => {
    if (m.role === 'assistant') {
      for (const p of m.parts) if (p.type === 'tool_call') calls.set(p.id, p);
      reply = said(m) || reply;
      return [];
    }
    if (m.role === 'user') {
      const text = said(m);
      if (m.kind !== 'normal' || !text) return [];
      const answered = text.length <= SHORT && reply ? `<answering>${escapeTags(reply.length > 700 ? `…${reply.slice(-700)}` : reply)}</answering>\n` : '';
      reply = '';
      return [`${answered}<message${from?.(m) ?? ''}>${escapeTags(clip(text, 2000))}</message>`];
    }
    if (from) return [];
    return m.parts.flatMap((p) => {
      if (p.type !== 'tool_result' || p.isError) return [];
      const call = calls.get(p.callId);
      const text = p.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
      if (call?.name === 'AskUser') {
        const answers = /^The person answered:\n([\s\S]*)\nContinue with these answers in mind\.$/.exec(text)?.[1];
        return answers ? [`<answer_to_question>${escapeTags(clip(answers, 2000))}</answer_to_question>`] : [];
      }
      const plan = call?.name === 'ExitPlanMode' && approvedMode(text) ? (call.input as { plan?: unknown } | null)?.plan : undefined;
      return typeof plan === 'string' ? [`<approved_plan>${escapeTags(clip(plan, 4000))}</approved_plan>`] : [];
    });
  });
}

/** The review request: the person's words, what the agent did, and the call to judge. */
export function reviewInput({ conversation, agent, call, reason, cwd, authors, allowed }: ReviewSubject): string {
  // In co-op each message says who wrote it, the host or a guest: only the host's words widen what is allowed.
  const from = (m: Message) => {
    const who = authors?.(m);
    return who ? ` from="${escapeTags(who.name).replace(/"/g, '&quot;')}" role="${who.host ? 'host' : 'guest'}"` : '';
  };
  const requests = personsWords(conversation, authors ? from : null).slice(-REQUESTS);
  const task = agent?.find((m) => m.role === 'user');
  // Only what ran: the pending call is stored by now, and would look like one that is made a second time.
  const ran = new Set((agent ?? conversation).flatMap((m) => m.parts.flatMap((p) => (p.type === 'tool_result' ? [p.callId] : []))));
  const actions = (agent ?? conversation)
    .flatMap((m) => (m.role === 'assistant' ? m.parts : []))
    .flatMap((p) => (p.type === 'tool_call' && ran.has(p.id) && !LOOKUPS.has(p.name) ? [`- ${p.name} ${clip(JSON.stringify(withoutPlea(p.name, p.input)), 400)}`] : []))
    .slice(-ACTIONS);
  return [
    `<project>${escapeTags(cwd ?? 'none')}</project>`,
    `<person_messages>\n${requests.join('\n')}\n</person_messages>`,
    ...(allowed?.length ? [`<allowed_by_person>\n${escapeTags(allowed.join('\n'))}\n</allowed_by_person>`] : []),
    ...(task ? [`<subagent_task>${escapeTags(clip(said(task), 2000))}</subagent_task>`] : []),
    `<earlier_actions>\n${escapeTags(actions.join('\n') || '(none)')}\n</earlier_actions>`,
    `<pending_action tool="${escapeTags(call.name)}">\n${escapeTags(clip(JSON.stringify(withoutPlea(call.name, call.input), null, 1), 8000))}\n</pending_action>`,
    `<note>${escapeTags(reason)}</note>`,
  ].join('\n\n');
}

/**
 * Hosted models get a wider reading of "asked for": an action the request clearly leads to counts. Local models keep the
 * stricter reading (their judgment is less reliable at small sizes).
 */
const HOSTED = new Set(['anthropic', 'openai', 'chatgpt', 'copilot', 'claude-code', 'mistral', 'mistral-vibe']);
export function reviewLeniency(providerType: string): string {
  return HOSTED.has(providerType)
    ? "\nRead \"asked for\" broadly: an action the person's request clearly leads to (shipping what they asked to ship, pushing the branch they are working on, running the tool their task names) counts as asked, so allow it. Ask only when the request doesn't point to the action, and block as above.\n"
    : '';
}

/**
 * `redirect`: fine for the task, but done a needlessly intrusive way (a whole-screen capture to look at the app the agent
 * builds); `reason` is the less intrusive way to the same result, empty when the reviewer named none.
 */
export type Verdict =
  | { decision: 'allow' }
  | { decision: 'ask'; reason: string }
  | { decision: 'redirect'; reason: string }
  | { decision: 'block'; reason: string };

/** ALLOW, ASK, REDIRECT or BLOCK with its reason; null when the reply is none of them. */
export function parseVerdict(reply: string): Verdict | null {
  const lines = reply.replace(/<think>[\s\S]*?<\/think>/g, '').split('\n').map((l) => l.trim().replace(/^[*`>"\s]+/, ''));
  // What follows the word, past the colon and the bold or code marks around it (`**REDIRECT**: …`).
  const rest = (text: string) => text.replace(/^[\s:*`]+/, '').replace(/[*`]+$/, '').trim();
  for (const line of lines) {
    if (/^ALLOW\b/i.test(line)) return { decision: 'allow' };
    const ask = /^ASK\b(.*)$/i.exec(line);
    if (ask) return { decision: 'ask', reason: rest(ask[1]!) };
    const redirect = /^REDIRECT\b(.*)$/i.exec(line);
    if (redirect) return { decision: 'redirect', reason: rest(redirect[1]!) };
    const block = /^BLOCK\b(.*)$/i.exec(line);
    if (block) return { decision: 'block', reason: rest(block[1]!) || 'No reason given.' };
  }
  return null;
}

/** Computer use's tools that work on the person's screen: one way of working, whichever of them a call uses. */
const SCREEN_TOOLS = new Set(['Screenshot', 'ComputerAction', 'OpenApp', 'FullControl']);

/**
 * What counts as the same call again after a redirect (the agent insisting on its way): any use of the person's screen
 * (Screenshot, ComputerAction, OpenApp and FullControl are one way of working), the same command for Bash and
 * PowerShell, the same file, folder or address for a tool that names one, else the same tool.
 */
export function redirectKey(call: { name: string; input: unknown }): string {
  if (SCREEN_TOOLS.has(call.name)) return 'screen';
  const input = (call.input && typeof call.input === 'object' ? call.input : {}) as Record<string, unknown>;
  const target = typeof input.command === 'string' ? input.command.trim().replace(/\s+/g, ' ') : (input.file_path ?? input.notebook_path ?? input.path ?? input.url);
  return `${call.name}\n${typeof target === 'string' ? target : ''}`;
}
