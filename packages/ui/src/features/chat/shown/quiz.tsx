/** A quiz, one question at a time: each answer is told at once with the reason, and the result can go into the message box. */
import { useRef, useState } from 'react';
import { CalendarClock, Check, Lightbulb, X } from 'lucide-react';
import type { ShownOf } from '@atelier/protocol';
import { Button, cn, toast } from '../../../components/ui/index.ts';
import { describeError, rpc } from '../../../lib/rpc.ts';
import { usePractice } from '../../scheduled/scheduled.ts';
import { Card } from './frame.tsx';
import { useMessageBox } from './message-box.ts';

/** Answers given while the app is open, so leaving a chat and coming back doesn't start a quiz over. */
const kept = new Map<string, Record<number, number>>();

/** `onAnswer`: a practice round, which tells the backend each answer and offers nothing else at the end. */
export function Quiz({ shown, id, onAnswer, onDone }: { shown: ShownOf<'quiz'>; id: string; onAnswer?: (index: number, right: boolean) => void; onDone?: () => void }) {
  const tell = useMessageBox();
  const { questions } = shown;
  const [answers, setAnswers] = useState<Record<number, number>>(() => kept.get(id) ?? {});
  const [at, setAt] = useState(() => {
    const next = questions.findIndex((_, i) => kept.get(id)?.[i] === undefined);
    return next < 0 ? questions.length : next;
  });
  const [hint, setHint] = useState(false);
  const heading = useRef<HTMLParagraphElement>(null);
  const right = questions.filter((q, i) => answers[i] === q.answer).length;
  const save = (next: Record<number, number>) => {
    kept.set(id, next);
    setAnswers(next);
  };
  const go = (i: number) => {
    setHint(false);
    setAt(i);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };

  if (at >= questions.length) {
    const missed = questions.flatMap((q, i) => (answers[i] !== undefined && answers[i] !== q.answer ? [{ q, given: q.options[answers[i]]! }] : []));
    const result = `I got ${right} of ${questions.length} right${shown.title ? ` in “${shown.title}”` : ''}.${missed.length ? `\nMissed:\n${missed.map(({ q, given }) => `- ${q.question} I said ${given}; it is ${q.options[q.answer]}.`).join('\n')}` : ''}`;
    return (
      <Card label="Quiz result">
        <div className="px-4 pt-4 pb-3.5">
          <p ref={heading} tabIndex={-1} className="text-title font-medium outline-none">
            {right} of {questions.length} right
          </p>
          {missed.length > 0 && (
            <ul className="mt-2 flex list-none flex-col gap-1.5 p-0 text-fg-secondary">
              {missed.map(({ q }, i) => (
                <li key={i}>
                  {q.question} <span className="font-medium text-fg">{q.options[q.answer]}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3.5 flex flex-wrap gap-2">
            {onDone ? (
              <Button size="sm" variant="primary" onClick={onDone}>
                Done
              </Button>
            ) : (
              missed.length > 0 && <AskAgain topic={shown.title} missed={missed.map((m) => m.q)} />
            )}
            {tell && (
              <Button size="sm" variant="secondary" onClick={() => tell(result)}>
                Put result in my message
              </Button>
            )}
            {!onDone && (
              <Button size="sm" variant="ghost" onClick={() => { save({}); go(0); }}>
                Start over
              </Button>
            )}
          </div>
        </div>
      </Card>
    );
  }

  const q = questions[at]!;
  const given = answers[at];
  const answered = given !== undefined;
  return (
    <Card label="Quiz">
      <div className="px-4 pt-3.5 pb-3">
        <p className="text-footnote text-fg-muted tabular-nums">
          {shown.title ? `${shown.title} · ` : ''}
          {at + 1} of {questions.length}
        </p>
        <p ref={heading} tabIndex={-1} className="mt-1 mb-3 text-title font-medium outline-none">
          {q.question}
        </p>
        <div role="group" aria-label="Answers" className="flex flex-col gap-1.5">
          {q.options.map((option, i) => {
            const correct = answered && i === q.answer;
            const wrong = given === i && i !== q.answer;
            return (
              <button
                key={i}
                type="button"
                aria-disabled={answered}
                aria-pressed={given === i}
                onClick={() => {
                  if (answered) return;
                  save({ ...answers, [at]: i });
                  onAnswer?.(at, i === q.answer);
                }}
                className={cn(
                  'flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-left text-body inset-ring outline-none focus-ring',
                  correct ? 'bg-success-subtle text-success-text inset-ring-transparent' : wrong ? 'bg-danger-subtle text-danger-text inset-ring-transparent' : answered ? 'text-fg-muted inset-ring-line' : 'bg-bg text-fg inset-ring-line hover:bg-fill-ghost-hover',
                )}
              >
                <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center text-footnote text-fg-muted">
                  {correct ? <Check className="size-4 text-success-text" /> : wrong ? <X className="size-4 text-danger-text" /> : String.fromCharCode(65 + i)}
                </span>
                <span className="min-w-0 flex-1">{option}</span>
              </button>
            );
          })}
        </div>
        <div aria-live="polite">
          {answered ? (
            <p className="mt-3 text-fg-secondary">
              <span className="font-medium text-fg">{given === q.answer ? 'Right.' : `It’s ${q.options[q.answer]}.`}</span> {q.why}
            </p>
          ) : (
            hint && q.hint && <p className="mt-3 text-fg-secondary">{q.hint}</p>
          )}
        </div>
        <div className="mt-3 flex items-center gap-1.5">
          <div aria-hidden="true" className="flex flex-1 items-center gap-1.5">
            {questions.map((x, i) => (
              <span key={i} className={cn('size-1.5 rounded-full', answers[i] === undefined ? (i === at ? 'bg-fg' : 'bg-line-stronger') : answers[i] === x.answer ? 'bg-success' : 'bg-danger')} />
            ))}
          </div>
          {!answered && q.hint && !hint && (
            <Button size="sm" variant="ghost" leadingIcon={Lightbulb} onClick={() => setHint(true)}>
              Hint
            </Button>
          )}
          {answered && (
            <Button size="sm" variant="primary" onClick={() => go(at + 1)}>
              {at + 1 < questions.length ? 'Next' : 'See result'}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

/** The missed questions come back tomorrow, then after longer and longer gaps (Scheduled › Practice). */
function AskAgain({ topic, missed }: { topic: string | undefined; missed: ShownOf<'quiz'>['questions'] }) {
  const offered = usePractice() !== undefined;
  const [state, setState] = useState<'idle' | 'busy' | 'added'>('idle');
  if (!offered) return null;
  const add = async () => {
    setState('busy');
    try {
      await rpc().call('practice.add', { cards: missed.map(({ question, options, answer, why }) => ({ question, options, answer, ...(why ? { why } : {}), ...(topic ? { topic } : {}) })) });
      setState('added');
    } catch (e) {
      setState('idle');
      toast.error(describeError(e).message);
    }
  };
  return state === 'added' ? (
    <span role="status" className="flex items-center gap-1.5 px-1 text-footnote text-fg-secondary">
      <Check className="size-3.5" /> They come back tomorrow
    </span>
  ) : (
    <Button size="sm" variant="secondary" leadingIcon={CalendarClock} disabled={state === 'busy'} onClick={() => void add()}>
      Ask me these again
    </Button>
  );
}
