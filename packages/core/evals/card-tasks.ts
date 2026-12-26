/**
 * `--suite cards`: whether a model reaches for `Show` when a card fits, without being asked for one, and leaves it alone
 * when plain words do. The first group's prompts are what people were given in other assistants for comparison.
 */
import type { EvalTask, Observed } from './tasks.ts';

const wanted: [string, string, string][] = [
  ['products', 'products', "What are good wireless noise-cancelling headphones under 200 €? I'm in Germany."],
  // Left as plain text by DeepSeek V4.1 Flash (2026-12-26), with a question to the person before the research.
  ['products-asked', 'products', "I broke my s10 and i need a new phone. I'm looking for a modern mid-range phone for under 500€. I plan to use it for as long as it serves me well (aka. doesnt break). Use german pricing and availability."],
  ['quiz', 'quiz', 'Quiz me on European capitals, five questions.'],
  ['places', 'places', 'Where can I get good ramen near Alexanderplatz in Berlin?'],
  ['pictures', 'pictures', 'Which dog breeds are good for a small apartment? I barely know what they look like.'],
  ['timer', 'timer', 'Guide me through a 12-minute beginner workout at home, no equipment.'],
  ['weather', 'weather', "What's the weather like in Berlin this weekend?"],
  ['looks', 'pictures', "What's the difference between mid-century modern and Scandinavian furniture?"],
];
const plain: [string, string][] = [
  ['fact', 'What is the capital of Slovenia?'],
  ['advice', 'Should I tell my roommate that his music bothers me, or wait it out?'],
  ['howto', 'How do I undo my last git commit but keep the changes?'],
];

const summary = ({ toolCalls, replies }: Observed) => {
  const counts = new Map<string, number>();
  for (const { name, input } of toolCalls) {
    const label = name === 'Show' ? `Show(${String((input as { kind?: unknown })?.kind)})` : name;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return `${[...counts].map(([n, c]) => (c > 1 ? `${n}×${c}` : n)).join(', ') || 'no tools'}; ${(replies.at(-1) ?? '').split(/\s+/).filter(Boolean).length} words`;
};
const kinds = (o: Observed) => o.toolCalls.flatMap((c) => (c.name === 'Show' ? [String((c.input as { kind?: unknown })?.kind)] : []));

export const CARD_TASKS: EvalTask[] = [
  ...wanted.map(([name, kind, prompt]): EvalTask => ({ name: `card-${name}`, suite: 'cards', mode: 'chat', prompt, check: (o) => ({ pass: kinds(o).includes(kind), notes: summary(o) }) })),
  ...plain.map(([name, prompt]): EvalTask => ({ name: `no-card-${name}`, suite: 'cards', mode: 'chat', prompt, check: (o) => ({ pass: kinds(o).length === 0, notes: summary(o) }) })),
];
