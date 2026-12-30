/**
 * Widget: what the assistant needs around the widgets it writes as artifacts (packages/core/src/widgets): how to write
 * one, which ones the person has, and new content for one from a turn or a scheduled task.
 */
import { WIDGET_STATE_MAX, type WidgetSummary } from '@atelier/protocol';
import type { WidgetTrial } from '../widgets/sandbox.ts';
import { textOutput, type DescribeContext, type Tool } from './types.ts';

export interface WidgetToolDeps {
  guide(): string;
  list(sessionId: string): Promise<WidgetSummary[]>;
  /** Whether this chat may be offered a widget; saying yes counts as having offered it. */
  offer(sessionId: string): Promise<boolean>;
  data(sessionId: string, id: string, json: string): Promise<WidgetTrial & { title: string }>;
}

interface Input {
  action: 'guide' | 'list' | 'data' | 'offer';
  id?: string;
  data?: unknown;
}

function describe({ mode }: DescribeContext): string {
  return [
    "Home Screen, lock screen and desktop widgets for the person's own iPhone, iPad and Mac: a counter, the weather, a countdown, a list, news, their day.",
    `- \`guide\`: how to write one. Read it before you write or change a widget; you write it as ${mode === 'code' ? 'a file whose name ends in `.widget.js`, shown with the artifact tool' : 'an artifact of type `widget`'}. Only once they want a widget.`,
    '- `list`: their widgets, with ids.',
    '- `data`: puts `data` (JSON) into the widget `id`, which shows it on all their devices: for what only you can get, such as from a connector or in a scheduled task.',
    ...(mode === 'code'
      ? []
      : [
          "- `offer`: whether you may mention that you could make a widget, when the chat shows them coming back to the same small thing day after day and they haven't asked for one. Never mention widgets unasked without a yes from it.",
        ]),
  ].join('\n');
}

/** What trying a widget found, for the assistant. */
export function trialReport(trial: WidgetTrial): string {
  if (trial.broken) return `It doesn't run yet, so it shows nothing: ${trial.broken}\nCorrect it before you answer.`;
  const shows = Object.entries(trial.shows).map(([size, text]) => `- ${size}: ${text || '(nothing)'}`);
  return [
    trial.problems.length ? `Tried in every size. To put right before you answer:\n${trial.problems.map((p) => `- ${p}`).join('\n')}` : 'Tried in every size, with its buttons: it works and fits.',
    `What each size says now:\n${shows.join('\n')}`,
  ].join('\n\n');
}

export function createWidgetTool(deps: WidgetToolDeps): Tool<Input> {
  return {
    name: 'Widget',
    readOnly: false,
    description: describe,
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['guide', 'list', 'data', 'offer'] },
        id: { type: 'string', description: 'For data: the widget, from list.' },
        data: { description: 'For data: the new content, in the shape the widget reads from ctx.feed.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    async run(input, ctx) {
      try {
        if (input.action === 'guide') return textOutput(deps.guide());
        if (input.action === 'list') {
          const items = await deps.list(ctx.sessionId);
          return textOutput(items.length ? items.map((w) => `${w.id} · ${w.title} · version ${w.version}`).join('\n') : 'They have no widgets yet.');
        }
        if (input.action === 'offer')
          return textOutput(
            (await deps.offer(ctx.sessionId))
              ? 'Yes. Answer what they asked in full first. Then end with one short, plain sentence in their language that you could turn this into a widget for their Home Screen or desktop, if they like. Nothing more about it, and not again in this chat unless they take it up.'
              : "Not now. Answer as usual, and don't mention widgets or this check.",
          );
        if (!input.id || input.data === undefined) return textOutput('data needs the `id` (from list) and the `data`.', true);
        // Some models send the JSON as text.
        let value = input.data;
        if (typeof value === 'string')
          try {
            value = JSON.parse(value);
          } catch {
            // It is a plain text, and stays one.
          }
        const json = JSON.stringify(value);
        if (json.length > WIDGET_STATE_MAX) return textOutput(`That is more than a widget keeps (${WIDGET_STATE_MAX.toLocaleString('en')} characters): give it only what it shows.`, true);
        const trial = await deps.data(ctx.sessionId, input.id, json);
        const views = [...(trial.broken ? [trial.broken] : []), ...trial.problems.filter((p) => !p.startsWith('load fails'))];
        return textOutput(`"${trial.title}" has it and shows it the next time each device draws it.${views.length ? `\nWith this data:\n${views.map((p) => `- ${p}`).join('\n')}` : ''}`);
      } catch (e) {
        return textOutput(e instanceof Error ? e.message : String(e), true);
      }
    },
  };
}
