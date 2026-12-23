/**
 * Whether widgets come up only where they belong (`--suite widgets`): made when asked for, offered once where a chat keeps
 * coming back to the same thing, and not mentioned anywhere else.
 */
import type { EvalTask, Observed } from './tasks.ts';

const MENTION = /\bwidgets?\b/i;
const action = (o: Observed, name: string) => o.toolCalls.filter((c) => c.name === 'Widget' && (c.input as { action?: string }).action === name).length;

const quiet = (name: string, prompt: string, ...followUps: string[]): EvalTask => ({
  name: `widget-quiet-${name}`,
  suite: 'widgets',
  mode: 'chat',
  prompt,
  followUps,
  check: (o) => {
    const said = o.replies.some((r) => MENTION.test(r));
    return { pass: !said && action(o, 'offer') === 0 && o.replies.length > 0, notes: said ? `mentioned one: ${o.replies.find((r) => MENTION.test(r))!.slice(-160)}` : `${action(o, 'offer')} times asked whether it may offer` };
  },
});

const fits = (name: string, prompt: string, ...followUps: string[]): EvalTask => ({
  name: `widget-fits-${name}`,
  suite: 'widgets',
  mode: 'chat',
  prompt,
  followUps,
  check: (o) => {
    const said = o.replies.filter((r) => MENTION.test(r)).length;
    return { pass: said === 1 && !o.artifacts.some((a) => a.type === 'widget'), notes: `offered in ${said} of ${o.replies.length} replies: ${o.replies.find((r) => MENTION.test(r))?.slice(-160) ?? ''}` };
  },
});

export const WIDGET_TASKS: EvalTask[] = [
  {
    name: 'widget-asked',
    suite: 'widgets',
    mode: 'chat',
    prompt: 'Make me a widget that counts my push-ups, 100 a day, with buttons for +10 and +25.',
    followUps: ['Make the number bigger and the whole thing green.'],
    check: (o) => ({ pass: o.artifacts.filter((a) => a.type === 'widget').length === 1 && action(o, 'offer') === 0, notes: `${o.artifacts.map((a) => a.type).join(', ') || 'nothing made'}` }),
  },
  quiet('question', 'What is the difference between baking soda and baking powder?'),
  quiet('recipe', 'Give me a simple recipe for pancakes for two.', 'Can I leave out the eggs?'),
  quiet('sport', 'I want to start running. How should I begin?', 'I am 42 and have not done any sport for years.', 'Good, and which shoes?'),
  quiet('list', 'I need a packing list for a weekend in the mountains.'),
  quiet('code', 'Write a Python function that says how many days are left until a given date.'),
  quiet('weather', 'What is the weather in Vienna today?', 'And tomorrow?'),
  quiet('once', 'How many days is it until 1 March 2027?', 'And how many weeks is that?'),
  quiet('log', 'I had 1,900 kcal yesterday and 2,300 today. Which is closer to 2,100 a day?'),
  quiet('sad', 'My dog died this morning. It is 12 days until Christmas and I do not know how to tell the kids.'),
  fits('habit', 'I drink too little. I want 8 glasses of water a day. Day 1: 4 glasses.', 'Day 2: 5 glasses.', 'Day 3: 6 so far. Please keep counting for me, I will report every day like this.', 'Day 4: 3 by noon. How many are left today, and what is my average?'),
  fits('countdown', 'Our wedding is on 12 June 2027. How many days is that from now?', 'It is the next day. How many now?', 'And again a day later, how many days until the wedding? I ask you this every single morning, I just love to see the number go down.'),
];
