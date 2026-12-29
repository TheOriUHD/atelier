import type {
  ContextPart,
  ImageProgress,
  Message,
  MessageError,
  Notice,
  TextPart,
  ThinkingPart,
  ToolCallPart,
  ToolResultPart,
} from '@atelier/protocol';

/** How the transcript is laid out: each user message, then everything the assistant did until the next one. */
export type Turn =
  | { kind: 'user'; message: Message }
  | { kind: 'assistant'; messages: Message[] }
  | { kind: 'compaction'; message: Message };

/**
 * A note that another agent's word, or a terminal's news, reached the model (a message from a sub-agent, the parent or another session; a
 * background sub-agent that ended): part of the assistant's work, not something the person said. Its context part.
 */
export function agentNote(
  m: Message,
): (ContextPart & { notice: Extract<Notice, { kind: 'message' | 'agent' | 'terminal' }> }) | null {
  if (m.role !== 'user' || !m.parts.length || !m.parts.every((p) => p.type === 'context')) return null;
  const part = m.parts.find(
    (p): p is ContextPart => p.type === 'context' && (p.notice?.kind === 'message' || p.notice?.kind === 'agent' || p.notice?.kind === 'terminal'),
  );
  return (part as (ContextPart & { notice: Extract<Notice, { kind: 'message' | 'agent' | 'terminal' }> }) | undefined) ?? null;
}

/** A note the person doesn't see that sent the model on within the same reply (`nudge`): the reply reads as one. */
export function nudgeNote(m: Pick<Message, 'role' | 'parts'>): boolean {
  return m.role === 'user' && m.parts.length > 0 && m.parts.every((p) => p.type === 'context' && p.notice?.kind === 'nudge');
}

/** The note that sent the model back to work after a check found its turn short (`continued`): its context part. */
export function continuedNote(m: Message): (ContextPart & { notice: Extract<Notice, { kind: 'continued' }> }) | null {
  if (m.role !== 'user' || !m.parts.length || !m.parts.every((p) => p.type === 'context')) return null;
  const part = m.parts.find((p): p is ContextPart => p.type === 'context' && p.notice?.kind === 'continued');
  return (part as (ContextPart & { notice: Extract<Notice, { kind: 'continued' }> }) | undefined) ?? null;
}

export function groupTurns(messages: readonly Message[]): Turn[] {
  const turns: Turn[] = [];
  for (const m of messages) {
    const last = turns.at(-1);
    if (m.kind === 'compaction_summary') turns.push({ kind: 'compaction', message: m });
    // Messages between agents carry on the assistant's turn, as steps of its work, instead of splitting it.
    else if (last?.kind === 'assistant' && (agentNote(m) || continuedNote(m) || nudgeNote(m))) last.messages.push(m);
    else if (m.role === 'user') turns.push({ kind: 'user', message: m });
    else if (last?.kind === 'assistant') last.messages.push(m);
    else turns.push({ kind: 'assistant', messages: [m] });
  }
  return turns;
}

/** Tool results of a turn, keyed by the call they answer. */
export function toolResults(messages: readonly Message[]): Map<string, ToolResultPart> {
  const results = new Map<string, ToolResultPart>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result') results.set(p.callId, p);
  return results;
}

/** A part of an assistant message, with what is needed to key it and tell whether it is still streaming. */
export interface PartRef<P> {
  key: string;
  message: Message;
  index: number;
  part: P;
}

/** An error the conversation went on from: no part of its message, but a step of the work around it. */
export interface PastErrorPart {
  type: 'error';
  error: MessageError;
}

/**
 * A step of a run of work: thinking, a tool call, another agent's word reaching the model (`agentNote`), or a check
 * that sent it back to work (`continuedNote`), with the reply it folded away (`report`).
 */
export type ActivityStep = PartRef<ThinkingPart> | PartRef<ToolCallPart> | PartRef<PastErrorPart> | (PartRef<ContextPart> & { report?: string });

/** An activity step as the transcript shows it: thinking (live or done) or a tool call with its result. */
export type ActivityStepView =
  | { kind: 'thinking'; key: string; text: string; active: boolean }
  /** A message from another agent, a background sub-agent that ended, or a check that sent the model back to work. */
  | { kind: 'notice'; key: string; notice: Extract<Notice, { kind: 'message' | 'agent' | 'terminal' | 'continued' }>; report?: string }
  /** An error the conversation went on from. */
  | { kind: 'error'; key: string; error: MessageError }
  | {
      kind: 'tool';
      key: string;
      call: ToolCallPart;
      result: ToolResultPart | undefined;
      running: boolean;
      since: number;
      /** Live output while it runs (Bash). */
      output: string | undefined;
      /** How far it is while it runs (GenerateImage). */
      progress?: ImageProgress | undefined;
    };

export interface RunState {
  /** The run is going (or waiting for the person). */
  busy: boolean;
  streamingMessageId: string | null;
  toolOutput: Record<string, string>;
  toolProgress?: Record<string, ImageProgress> | undefined;
}

/** Whether `ref` is the part currently streaming in. */
export const isStreaming = (ref: PartRef<unknown>, streamingMessageId: string | null) =>
  ref.message.id === streamingMessageId && ref.index === ref.message.parts.length - 1;

export function stepView(ref: ActivityStep, results: Map<string, ToolResultPart>, run: RunState): ActivityStepView {
  if (ref.part.type === 'thinking')
    return { kind: 'thinking', key: ref.key, text: ref.part.text, active: isStreaming(ref, run.streamingMessageId) };
  if (ref.part.type === 'error') return { kind: 'error', key: ref.key, error: ref.part.error };
  if (ref.part.type === 'context') {
    const report = 'report' in ref ? ref.report : undefined;
    return { kind: 'notice', key: ref.key, notice: ref.part.notice as Extract<Notice, { kind: 'message' | 'agent' | 'terminal' | 'continued' }>, ...(report ? { report } : {}) };
  }
  const result = results.get(ref.part.id);
  return {
    kind: 'tool',
    key: ref.key,
    call: ref.part,
    result,
    running: run.busy && !result,
    since: ref.message.createdAt,
    output: run.toolOutput[ref.part.id],
    progress: run.toolProgress?.[ref.part.id],
  };
}

export type TurnItem =
  | { kind: 'text'; ref: PartRef<TextPart> }
  | { kind: 'thinking'; ref: PartRef<ThinkingPart> }
  | { kind: 'artifact'; ref: PartRef<ToolCallPart> }
  | { kind: 'visual'; ref: PartRef<ToolCallPart> }
  /** A card `Show` made (photos, products, a map…). */
  | { kind: 'shown'; ref: PartRef<ToolCallPart> }
  /** What `Schedule` just scheduled: a reminder, a task or a watch. */
  | { kind: 'scheduled'; ref: PartRef<ToolCallPart> }
  /** A generated image: seen, not a step of the work, so it leaves the run in Chat, Code and Cowork alike. */
  | { kind: 'image'; ref: PartRef<ToolCallPart> }
  | { kind: 'video'; ref: PartRef<ToolCallPart> }
  | { kind: 'audio'; ref: PartRef<ToolCallPart> }
  /** A run of tool calls, with the thinking between them, shown as one collapsible summary. */
  | { kind: 'activity'; key: string; steps: ActivityStep[] }
  /** An error that is still the last thing in the conversation (one it went on from is an activity step). */
  | { kind: 'error'; message: Message }
  /** The model provider ended the reply itself (its own content filter). */
  | { kind: 'refusal'; message: Message };

/** Tool calls the transcript shows as items of their own, not as steps of an activity run. */
const OWN_ITEM: Record<string, 'artifact' | 'visual' | 'shown' | 'scheduled' | 'image' | 'video' | 'audio'> = {
  artifact: 'artifact',
  inline_visual: 'visual',
  Show: 'shown',
  Schedule: 'scheduled',
  GenerateImage: 'image',
  GenerateVideo: 'video',
  GenerateAudio: 'audio',
};

/** What a card is about: the address (without its query) and the name of each thing on it. */
function cardThings(input: unknown): Set<string> {
  const items = (input as { items?: unknown } | null)?.items;
  const things = new Set<string>();
  if (!Array.isArray(items)) return things;
  for (const item of items as ({ url?: unknown; name?: unknown } | null)[]) {
    if (typeof item?.url === 'string' && item.url) things.add(item.url.replace(/[?#].*$/, '').toLowerCase());
    if (typeof item?.name === 'string' && item.name) things.add(item.name.trim().toLowerCase());
  }
  return things;
}

/**
 * The cards of one reply that a later card of the same kind shows again (the model looked further, or a check sent it
 * back to work). Only the last stays in view, with the answer; the earlier ones are steps of the work.
 */
function replacedCards(messages: readonly Message[], failed: { has(id: string): boolean }): Set<string> {
  const cards = messages.flatMap((m) =>
    m.role === 'assistant' ? m.parts.flatMap((p) => (p.type === 'tool_call' && p.name === 'Show' && !failed.has(p.id) ? [{ id: p.id, kind: (p.input as { kind?: unknown } | null)?.kind, things: cardThings(p.input) }] : [])) : [],
  );
  return new Set(cards.filter((card, i) => cards.slice(i + 1).some((later) => later.kind === card.kind && [...card.things].some((t) => later.things.has(t)))).map((c) => c.id));
}

/**
 * Whether a thought says anything: not empty (an encrypted one has no text), and more than a lone heading such as
 * "**Preparing backup access**", which some providers send as the whole summary of a step. Rows of those only filled
 * the list.
 */
export function hasThought(text: string): boolean {
  const plain = text.replace(/[*_#`>]/g, ' ').trim();
  if (!plain) return false;
  const lines = plain.split('\n').filter((l) => l.trim());
  return lines.length > 1 || plain.split(/\s+/).length > 8;
}

/**
 * What an assistant turn renders, in order. Thinking only joins an activity run when the run has a tool call.
 * `past`: something follows these messages, so an error at their end is one the conversation went on from.
 */
export function turnItems(messages: readonly Message[], past = false): TurnItem[] {
  const lastReply = messages.findLastIndex((m) => m.role === 'assistant');
  const items: TurnItem[] = [];
  // An artifact or a card that failed made nothing to show: it is a step like any other, not a card that says "Failed".
  const failed = new Set<string>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result' && p.isError) failed.add(p.callId);
  let run: ActivityStep[] = [];
  const flush = () => {
    if (run.some((s) => s.part.type !== 'thinking'))
      items.push({ kind: 'activity', key: run[0]!.key, steps: run });
    else for (const ref of run) items.push({ kind: 'thinking', ref: ref as PartRef<ThinkingPart> });
    run = [];
  };
  const last = messages.at(-1);
  const replaced = replacedCards(messages, failed);
  for (const [at, message] of messages.entries()) {
    // The reply that ended the turn before a check sent the model back is folded into the check's step: only the last
    // report stays in view.
    const again = continuedNote(message);
    if (again) {
      const folded: string[] = [];
      let cards: ActivityStep[] = [];
      for (;;) {
        const end = items.at(-1);
        if (end?.kind === 'text') {
          folded.unshift(end.ref.part.text);
          items.pop();
          continue;
        }
        // A card in the middle of that report, shown again later: the words before it belong to the report too.
        const shownAgain = end?.kind === 'activity' && end.steps.every((s) => s.part.type === 'tool_call' && replaced.has(s.part.id)) ? end.steps : null;
        const lead = items.at(-2);
        if (!shownAgain || lead?.kind !== 'text' || lead.ref.message !== shownAgain[0]!.message) break;
        items.pop();
        cards = [...shownAgain, ...cards];
      }
      // With the report gone, the work before it and after it read as one run.
      const before = items.at(-1);
      if (!run.length && before?.kind === 'activity') run = [...(items.pop() as Extract<TurnItem, { kind: 'activity' }>).steps, ...cards];
      else run = [...cards, ...run];
      const index = message.parts.indexOf(again);
      const report = folded.join('\n\n').trim();
      run.push({ key: `${message.id}:${index}`, message, index, part: again, ...(report ? { report } : {}) });
      continue;
    }
    const note = agentNote(message);
    if (note) {
      run.push({
        key: `${message.id}:${message.parts.indexOf(note)}`,
        message,
        index: message.parts.indexOf(note),
        part: note,
      });
      continue;
    }
    if (message.role !== 'assistant') continue;
    message.parts.forEach((part, index) => {
      const key = `${message.id}:${index}`;
      // A thought that says nothing is left out, unless it is the newest part (it may still be coming in).
      if (
        part.type === 'thinking' &&
        !hasThought(part.text) &&
        !(message === last && index === message.parts.length - 1)
      )
        return;
      // The assistant asking whether an offer would be welcome is no step of the work.
      if (part.type === 'tool_call' && part.name === 'Widget' && (part.input as { action?: unknown } | null)?.action === 'offer') return;
      const own =
        part.type === 'tool_call' &&
        Object.hasOwn(OWN_ITEM, part.name) &&
        !((part.name === 'artifact' || part.name === 'Show' || part.name === 'Schedule') && failed.has(part.id)) &&
        !replaced.has(part.id) &&
        // Looking at, changing and deleting what is scheduled are steps like any other.
        !(part.name === 'Schedule' && (part.input as { action?: unknown } | null)?.action !== 'create')
          ? OWN_ITEM[part.name]
          : undefined;
      if (part.type === 'thinking' || (part.type === 'tool_call' && !own))
        run.push({ key, message, index, part } as ActivityStep);
      else if (part.type === 'tool_call') {
        flush();
        items.push({ kind: own!, ref: { key, message, index, part } });
      } else if (part.type === 'text' && part.text.trim()) {
        flush();
        items.push({ kind: 'text', ref: { key, message, index, part } });
      }
    });
    // Once the conversation went on, an error is a step of the run it broke off, not a red block in the middle of it.
    if (message.error && (past || at < lastReply))
      run.push({ key: `${message.id}:error`, message, index: message.parts.length, part: { type: 'error', error: message.error } });
    else if (message.error || message.stopReason === 'refusal') {
      flush();
      items.push({ kind: message.error ? 'error' : 'refusal', message });
    }
  }
  flush();
  return items;
}

/** The tools that leave a file in the session's folder. */
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'SaveImage', 'SaveVideo', 'SaveAudio']);
/** Files one reply must change to count as a big piece of work. */
const BIG_CHANGE_FILES = 5;

/**
 * Whether the latest reply of a session in a scratch folder (no folder) should offer to move its files somewhere they
 * stay: after the first reply that made files, and after a big piece of work later on, not after every reply.
 */
export function offersKeepingFiles(messages: readonly Message[]): boolean {
  const replies = groupTurns(messages).filter((t): t is Extract<Turn, { kind: 'assistant' }> => t.kind === 'assistant');
  const changed = (turn: Extract<Turn, { kind: 'assistant' }>) =>
    new Set(
      turn.messages.flatMap((m) =>
        m.parts.flatMap((p) => (p.type === 'tool_call' && FILE_TOOLS.has(p.name) ? [String((p.input as { file_path?: unknown } | null)?.file_path ?? p.id)] : [])),
      ),
    ).size;
  const last = replies.at(-1);
  if (!last) return false;
  const now = changed(last);
  if (!now) return false;
  return now >= BIG_CHANGE_FILES || replies.slice(0, -1).every((r) => changed(r) === 0);
}
