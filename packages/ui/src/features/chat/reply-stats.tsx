/**
 * The ⓘ in a reply's row of actions: on hover, a few measured numbers about how the reply was made. Only what was
 * measured is shown: prompt reading speed exists only where the model server reports it (Ollama, llama.cpp), and a
 * reply that arrived in one piece has no writing speed.
 */
import { Info } from 'lucide-react';
import type { Message } from '@atelier/protocol';
import { Icon, Tooltip } from '../../components/ui/index.ts';

export interface ReplyStats {
  /** From the first step's start to the last step's end. */
  workedMs: number | null;
  /** Until the first output (thinking, text or a call) of the first step. */
  firstOutputMs: number | null;
  /** Prompt tokens read a second, across the steps where it was measured. */
  readingPerSecond: number | null;
  /** Output tokens written a second, across the steps where it was measured. */
  writingPerSecond: number | null;
  /** Calls the reply made (searches, reads, edits…). */
  toolCalls: number;
}

export function replyStats(messages: readonly Message[]): ReplyStats {
  const steps = messages.filter((m) => m.role === 'assistant');
  const first = steps[0];
  const last = steps.at(-1);
  const end = last?.usage?.durationMs !== undefined ? last.createdAt + last.usage.durationMs : null;
  // Rates over several steps are weighted by their tokens: total tokens over the total time spent on them.
  const rate = (pick: (m: Message) => [tokens: number, perSecond: number | undefined]) => {
    let tokens = 0;
    let seconds = 0;
    for (const m of steps) {
      const [n, perSecond] = pick(m);
      if (!perSecond || n <= 0) continue;
      tokens += n;
      seconds += n / perSecond;
    }
    return seconds > 0 ? tokens / seconds : null;
  };
  return {
    workedMs: first && end !== null ? Math.max(end - first.createdAt, 0) : null,
    firstOutputMs: first?.usage?.firstTokenMs ?? null,
    readingPerSecond: rate((m) => [m.usage?.input ?? 0, m.usage?.promptPerSecond]),
    writingPerSecond: rate((m) => [m.usage?.output ?? 0, m.usage?.tokensPerSecond]),
    toolCalls: steps.reduce((n, m) => n + m.parts.filter((p) => p.type === 'tool_call').length, 0),
  };
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
}

const perSecond = (n: number) => `${n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(1)} tokens/s`;

export function statRows(stats: ReplyStats): [label: string, value: string][] {
  const rows: [string, string][] = [];
  if (stats.workedMs !== null) rows.push(['Worked', formatDuration(stats.workedMs)]);
  if (stats.firstOutputMs !== null) rows.push(['First output', formatDuration(stats.firstOutputMs)]);
  if (stats.readingPerSecond !== null) rows.push(['Reading', perSecond(stats.readingPerSecond)]);
  if (stats.writingPerSecond !== null) rows.push(['Writing', perSecond(stats.writingPerSecond)]);
  if (stats.toolCalls > 0) rows.push(['Steps', stats.toolCalls === 1 ? '1 tool call' : `${stats.toolCalls} tool calls`]);
  return rows;
}

export function ReplyStatsButton({ messages }: { messages: readonly Message[] }) {
  const rows = statRows(replyStats(messages));
  if (rows.length === 0) return null;
  return (
    <Tooltip
      delay={150}
      side="top"
      align="start"
      className="h-auto flex-col items-stretch gap-0.5 whitespace-normal px-2.5 py-2"
      content={
        <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="opacity-70">{label}</dt>
              <dd className="text-right tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      }
    >
      <button type="button" aria-label="Reply details" className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted outline-none hover:text-fg-secondary focus-ring">
        <Icon icon={Info} size="sm" />
      </button>
    </Tooltip>
  );
}
