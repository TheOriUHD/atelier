/** AskUser (ARCHITECTURE §8): multiple-choice questions the run waits on, answered in an inline card. */
import type { Question, QuestionAnswer, QuestionRequest } from '@atelier/protocol';
import { Misuse } from '../shown/picture-ref.ts';
import type { JsonSchema } from '../providers/types.ts';
import { textOutput, type DescribeContext, type Tool, type ToolContext } from './types.ts';

type Picture = (ref: string, ctx: ToolContext) => Promise<{ blob: string; mime: string }>;
interface AskedQuestion extends Omit<Question, 'options' | 'mark'> {
  options?: { label: string; description: string; picture?: string; svg?: string; colors?: string[] }[];
  mark?: string;
}

type Ask = (sessionId: string, request: QuestionRequest, signal: AbortSignal) => Promise<QuestionAnswer>;

function describe({ tier, has }: DescribeContext): string {
  if (tier === 'compact') {
    return ['Asks the person up to four questions, each with 2 to 4 options, and waits for the answers.', '- Only for choices that belong to the person.', '- Put the option you recommend first.'].join('\n');
  }
  return [
    'Puts up to four questions with fixed choices to the person and waits for their answers.',
    `- Use it when you can't go on without a choice that belongs to the person: a preference, the scope, a trade-off with no clear default. Don't use it for something you can find out yourself, or to get permission for a tool call (the permission system asks for that)${has('ExitPlanMode') ? ', or to get a plan approved (ExitPlanMode does that)' : ''}.`,
    '- Each question is the full question ending with "?", a `header` of at most 12 characters for its chip, and 2 to 4 options, each with a short `label` (1 to 5 words) and a `description` of what choosing it means. Put the option you recommend first and add "(Recommended)" to its label.',
    '- The person can always type an answer of their own, so don\'t add an "Other" option.',
    "- Set `multiSelect` when the choices aren't exclusive.",
    '- When looks decide (a logo, colours, a layout), give the options an `svg`, `colors` or a `picture`. `mark` lets them point at a spot in a picture.',
  ].join('\n');
}

/** `looks`: options that can be seen and pictures to point at, left out for small models. */
const schema = (looks: boolean): JsonSchema => ({
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: {
          type: 'object',
          properties: {
            question: { type: 'string', minLength: 1, maxLength: 500, description: 'The full question, ending with a question mark.' },
            header: { type: 'string', maxLength: 12, description: 'A label of at most 12 characters for the question\'s chip ("Database").' },
            options: {
              type: 'array',
              ...(looks ? {} : { minItems: 2 }),
              maxItems: looks ? 6 : 4,
              ...(looks ? { description: 'Two to four; up to six when they are looked at.' } : {}),
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', minLength: 1, maxLength: 80, description: 'The choice in 1 to 5 words.' },
                  description: { type: 'string', maxLength: 300, description: 'What choosing this means.' },
                  ...(looks
                    ? {
                        svg: { type: 'string', maxLength: 20_000, description: 'A drawing of it: one <svg> with a viewBox, no scripts or outside files.' },
                        colors: { type: 'array', maxItems: 8, items: { type: 'string' }, description: 'A palette as #rrggbb.' },
                        picture: { type: 'string', description: 'An img_ id of this conversation, or an image file in the folder.' },
                      }
                    : {}),
                },
                required: ['label', 'description'],
                additionalProperties: false,
              },
            },
            ...(looks ? { mark: { type: 'string', description: 'A picture (as `picture`) to point at. The answer gives the spots in percent from its left and top; `options` may be empty.' } } : {}),
            multiSelect: { type: 'boolean', description: 'Whether several options can be chosen.' },
          },
          required: looks ? ['question', 'header', 'multiSelect'] : ['question', 'header', 'options', 'multiSelect'],
          additionalProperties: false,
        },
      },
    },
    required: ['questions'],
    additionalProperties: false,
  });

export function createAskUserTool(ask: Ask, picture: Picture = async () => { throw new Misuse('Pictures are not available here.'); }): Tool<{ questions: AskedQuestion[] }> {
  /** The questions as the person gets them, their pictures looked up. */
  const prepare = (questions: AskedQuestion[], ctx: ToolContext): Promise<Question[]> =>
    Promise.all(
      questions.map(async ({ options = [], mark, ...q }) => {
        if (!mark && options.length < 2) throw new Misuse(`"${q.question}" needs at least two \`options\`.`);
        return {
          ...q,
          ...(mark ? { mark: await picture(mark, ctx) } : {}),
          options: await Promise.all(
            options.map(async ({ label, description, picture: ref, svg, colors }) => {
              const drawn = svg?.trim();
              if (drawn && !/^<svg[\s>]/i.test(drawn)) throw new Misuse(`The \`svg\` of "${label}" must be a whole <svg> element.`);
              const hex = colors?.map((c) => c.trim()).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 8);
              const look = { ...(ref ? { picture: await picture(ref, ctx) } : {}), ...(drawn ? { svg: drawn } : {}), ...(hex?.length ? { colors: hex } : {}) };
              return { label, description, ...(Object.keys(look).length ? { look } : {}) };
            }),
          ),
        };
      }),
    );

  return {
    name: 'AskUser',
    readOnly: false,
    description: describe,
    compactExample: {
      questions: [
        {
          question: '<question>?',
          header: '<short label>',
          options: [
            { label: '<option>', description: '<what it means>' },
            { label: '<option>', description: '<what it means>' },
          ],
          multiSelect: false,
        },
      ],
    },
    inputSchema: schema(true),
    compactSchema: schema(false),
    async run({ questions }, ctx) {
      if (new Set(questions.map((q) => q.question)).size !== questions.length) return textOutput('Each question must be different.', true);
      let prepared: Question[];
      try {
        prepared = await prepare(questions, ctx);
      } catch (e) {
        if (e instanceof Misuse) return textOutput(e.message, true);
        throw e;
      }
      const { answers } = await ask(ctx.sessionId, { callId: ctx.callId, questions: prepared }, ctx.signal);
      const lines = questions.filter((q) => answers[q.question]?.trim()).map((q) => `"${q.question}" = "${answers[q.question]!.trim()}"`);
      if (!lines.length) return textOutput('The person dismissed the questions without answering. Continue with your best judgment and say which assumptions you made.');
      return textOutput(`The person answered:\n${lines.join('\n')}\nContinue with these answers in mind.`);
    },
  };
}
