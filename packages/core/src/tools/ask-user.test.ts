import { expect, it } from 'vitest';
import { QuestionRequest } from '@atelier/protocol';
import { Misuse } from '../shown/picture-ref.ts';
import { createAskUserTool } from './ask-user.ts';

const ctx = { sessionId: 's', messageId: 'm', callId: 'c', signal: new AbortController().signal, emit: () => {} } as never;
function setup(answer: string) {
  let asked: QuestionRequest | undefined;
  const tool = createAskUserTool(
    async (_s, request) => {
      asked = QuestionRequest.parse(request);
      return { answers: { [request.questions[0]!.question]: answer } };
    },
    async (ref) => {
      if (ref === 'gone.png') throw new Misuse("Couldn't read gone.png");
      return { blob: 'b'.repeat(64), mime: 'image/png' };
    },
  );
  const run = async (question: object) => {
    const out = await tool.run({ questions: [{ question: 'Which one?', header: 'Logo', multiSelect: false, ...question }] } as never, ctx);
    return { text: (out.content[0] as { text: string }).text, isError: !!out.isError };
  };
  return { run, asked: () => asked };
}
const option = (label: string, look = {}) => ({ label, description: '', ...look });

it('lets the person see what they choose from', async () => {
  const { run, asked } = setup('B');
  const { text } = await run({ options: [option('A', { svg: '<svg viewBox="0 0 1 1"></svg>' }), option('B', { colors: ['#112233', 'red', '#ABCDEF'] }), option('C', { picture: 'c.png' }), option('D')] });
  expect(text).toContain('"Which one?" = "B"');
  expect(asked()?.questions[0]?.options.map((o) => o.look)).toEqual([{ svg: '<svg viewBox="0 0 1 1"></svg>' }, { colors: ['#112233', '#ABCDEF'] }, { picture: { blob: 'b'.repeat(64), mime: 'image/png' } }, undefined]);
});

it('lets the person point at a picture, and explains a call that can’t work', async () => {
  const { run, asked } = setup('Spot 1: 40% from the left, 20% from the top');
  expect((await run({ mark: 'shot.png' })).text).toContain('40% from the left');
  expect(asked()?.questions[0]).toMatchObject({ options: [], mark: { mime: 'image/png' } });
  expect(await run({ mark: 'gone.png' })).toEqual({ text: "Couldn't read gone.png", isError: true });
  expect((await run({ options: [option('A')] })).text).toContain('at least two');
  expect((await run({ options: [option('A', { svg: '<img src=x>' }), option('B')] })).text).toContain('<svg>');
});
