/** Practice on the Scheduled page: the quiz questions that are due again, asked one at a time. */
import { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import type { PracticeCard } from '@atelier/protocol';
import { Button, Dialog, DialogContent, Icon, toast } from '../../components/ui/index.ts';
import { describeError, rpc } from '../../lib/rpc.ts';
import { Quiz } from '../chat/shown/quiz.tsx';
import { momentLabel, usePractice } from './scheduled.ts';

export function PracticeBox() {
  const practice = usePractice();
  // The round as it was when it began: answered questions leave the list.
  const [round, setRound] = useState<{ id: string; cards: PracticeCard[] } | null>(null);
  if (!practice?.total && !round) return null;
  const due = practice?.due.length ?? 0;
  return (
    <div className="mt-5 flex items-center gap-3 rounded-xl px-3 py-2.5 inset-ring inset-ring-line">
      <Icon icon={GraduationCap} className="shrink-0 text-fg-secondary" />
      <div className="min-w-0 flex-1">
        <p className="text-body-strong text-fg">Practice</p>
        <p className="text-caption text-fg-muted">
          {due ? `${due} question${due === 1 ? '' : 's'} due` : `${practice?.total ?? 0} question${practice?.total === 1 ? '' : 's'}${practice?.nextAt ? `, next ${momentLabel(practice.nextAt)}` : ''}`}
        </p>
      </div>
      {due > 0 && (
        <Button size="sm" variant="primary" onClick={() => setRound({ id: `practice-${Date.now()}`, cards: practice!.due })}>
          Start
        </Button>
      )}
      <Dialog open={!!round} onOpenChange={(open) => !open && setRound(null)}>
        <DialogContent title="Practice" width={560}>
          {round && (
              <Quiz
                id={round.id}
                shown={{ kind: 'quiz', questions: round.cards }}
                onAnswer={(i, right) => void rpc().call('practice.answer', { id: round.cards[i]!.id, right }).catch((e: unknown) => toast.error(describeError(e).message))}
                onDone={() => setRound(null)}
              />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
