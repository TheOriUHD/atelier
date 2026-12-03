// What the side panel shows of a chat, worked out from its live state (packages/client, the same the app and the terminal
// app keep): no DOM here, so it is tested on its own (panel-view.test.ts). panel.ts draws it.

import { activitySummary, groupTurns, resultText, summarize, toolResults, turnItems, type LiveSessionState } from '@atelier/client';
import type { Message, PendingInteraction, Question } from '@atelier/protocol';

export type PanelItem =
  | { kind: 'user'; key: string; text: string }
  | { kind: 'text'; key: string; text: string; streaming: boolean }
  /** A run of tool calls: one line ("Read the page, clicked 2 times…"), its steps under it. */
  | { kind: 'activity'; key: string; label: string; steps: { key: string; text: string; failed: boolean; running: boolean }[]; running: boolean }
  | { kind: 'note'; key: string; text: string }
  | { kind: 'error'; key: string; text: string };

/** The person's words in a message: its text parts (the hidden note and pictures aren't text). */
const userText = (m: Message) =>
  m.parts
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text)
    .join('\n\n');

/** Whether a run is going: something streams in, or a step waits for its result. */
export function isBusy(state: Pick<LiveSessionState, 'streamingMessageId' | 'pending' | 'runStartedAt' | 'session'>): boolean {
  return !!state.streamingMessageId || !!state.pending || !!state.runStartedAt || state.session?.status === 'running';
}

export function panelItems(state: LiveSessionState): PanelItem[] {
  const items: PanelItem[] = [];
  const busy = isBusy(state);
  for (const turn of groupTurns(state.messages)) {
    if (turn.kind === 'compaction') {
      items.push({ kind: 'note', key: turn.message.id, text: 'Earlier messages were summarized.' });
      continue;
    }
    if (turn.kind === 'user') {
      const text = userText(turn.message);
      if (text.trim()) items.push({ kind: 'user', key: turn.message.id, text });
      continue;
    }
    const results = toolResults(turn.messages);
    for (const item of turnItems(turn.messages)) {
      if (item.kind === 'text') {
        items.push({ kind: 'text', key: item.ref.key, text: item.ref.part.text, streaming: item.ref.message.id === state.streamingMessageId && item.ref.index === item.ref.message.parts.length - 1 });
      } else if (item.kind === 'activity') {
        const calls = item.steps.flatMap((s) => (s.part.type === 'tool_call' ? [s.part] : []));
        if (!calls.length) continue;
        const steps = calls.map((call) => {
          const result = results.get(call.id);
          const said = summarize(call, result ? resultText(result) : null, null);
          return { key: call.id, text: [said.verb, said.target].filter(Boolean).join(' ') + (said.meta ? ` · ${said.meta}` : ''), failed: !!result?.isError, running: busy && !result };
        });
        const summary = activitySummary(calls, null);
        items.push({ kind: 'activity', key: item.key, label: summary ? summary[0]!.toUpperCase() + summary.slice(1) : 'Worked', steps, running: steps.some((s) => s.running) });
      } else if (item.kind === 'error') {
        items.push({ kind: 'error', key: `${item.message.id}:error`, text: item.message.error?.message ?? 'Something went wrong.' });
      } else if (item.kind === 'refusal') {
        items.push({ kind: 'error', key: `${item.message.id}:refusal`, text: 'The model’s provider ended this reply.' });
      } else if (item.kind === 'image' || item.kind === 'video' || item.kind === 'audio' || item.kind === 'artifact' || item.kind === 'visual') {
        items.push({ kind: 'note', key: item.ref.key, text: `${{ image: 'A picture', video: 'A video', audio: 'A sound', artifact: 'An artifact', visual: 'A visual' }[item.kind]}: open the chat in the Atelier app to see it.` });
      }
    }
  }
  return items;
}

/** What the run waits on, as the panel asks it: a permission, questions, or something to answer in the app. */
export type PanelAsk =
  | { kind: 'permission'; id: string; title: string; detail: string }
  | { kind: 'question'; id: string; questions: Question[] }
  | { kind: 'elicitation'; id: string; text: string };

export function panelAsk(pending: PendingInteraction | null): PanelAsk | null {
  if (!pending) return null;
  const payload = (pending.payload ?? {}) as Record<string, unknown>;
  if (pending.kind === 'question') {
    const questions = Array.isArray(payload.questions) ? (payload.questions as Question[]) : [];
    return { kind: 'question', id: pending.id, questions };
  }
  if (pending.kind === 'permission') {
    const said = summarize({ name: String(payload.toolName ?? ''), input: payload.input }, null, null);
    const what = [said.verb, said.target].filter(Boolean).join(' ') || String(payload.toolName ?? 'a step');
    return { kind: 'permission', id: pending.id, title: `Allow: ${what}?`, detail: String(payload.reason ?? '') };
  }
  return { kind: 'elicitation', id: pending.id, text: String(payload.message ?? 'A connector asks something.') };
}

// ---------------------------------------------------------------- Markdown, as far as a reply in a narrow panel needs it

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** A link only to the web or mail: anything else (javascript:, data:) stays text. */
function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Inline Markdown of one escaped line: code, links, bold, italics. */
function inline(text: string): string {
  const codes: string[] = [];
  let out = escape(text).replace(/`([^`]+)`/g, (_m, code: string) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label: string, url: string) => {
    // The URL was escaped with the rest: undo that to check it, and escape it again as an attribute.
    const href = safeHref(url.replace(/&amp;/g, '&'));
    return href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : whole;
  });
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (whole, before: string, url: string) => {
    const href = safeHref(url.replace(/&amp;/g, '&'));
    return href ? `${before}<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${url}</a>` : whole;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>');
  // eslint-disable-next-line no-control-regex -- \u0000 marks stashed inline code
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codes[Number(i)]!);
}

/** A reply as HTML: paragraphs, headings, lists, quotes, code blocks and the inline marks; everything else is text. */
export function markdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushParagraph = () => {
    if (paragraph.length) html.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) html.push(`<${list.ordered ? 'ol' : 'ul'}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.ordered ? 'ol' : 'ul'}>`);
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^\s*```/.exec(line);
    if (fence) {
      flushParagraph();
      flushList();
      const code: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i]!)) code.push(lines[i]!);
      html.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    if (!line.trim()) {
      flushParagraph();
      flushList();
    } else if (heading) {
      flushParagraph();
      flushList();
      const level = Math.min(heading[1]!.length + 2, 6);
      html.push(`<h${level}>${inline(heading[2]!)}</h${level}>`);
    } else if (bullet || numbered) {
      flushParagraph();
      const ordered = !bullet;
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]!);
    } else if (quote) {
      flushParagraph();
      flushList();
      html.push(`<blockquote>${inline(quote[1]!)}</blockquote>`);
    } else if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      flushParagraph();
      flushList();
      html.push('<hr>');
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return html.join('');
}
