import { useState } from 'react';
import { CitationPill } from '@/components/common';
import { Button, Icon, Textarea } from '@/components/ui';
import { studyService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { useToast } from '@/hooks/useToast';
import { formatPercent } from '@/lib/format';
import type { ShortAnswerGrade, ShortAnswerItem as ShortAnswerItemType } from '@/types';
import './McqItem.css';

export interface ShortAnswerItemProps {
  item: ShortAnswerItemType;
  index: number;
  setId: string;
  onRead: (text: string) => void;
}

/** F17: short-answer question, graded against the cited document text. */
export function ShortAnswerItem({ item, index, setId, onRead }: ShortAnswerItemProps) {
  const { notify } = useToast();
  const [answer, setAnswer] = useState('');
  const [grade, setGrade] = useState<ShortAnswerGrade | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!answer.trim()) {
      notify('Write an answer first.', 'info');
      return;
    }
    setBusy(true);
    try {
      setGrade(await studyService.answerShort(setId, index, answer.trim()));
    } catch (err) {
      notify(errorMessage(err, 'Could not grade this answer.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="study-card">
      <p className="study-card__question">
        {index + 1}. {item.question}{' '}
        <Button variant="icon" title="Read aloud" aria-label="Read question aloud" onClick={() => onRead(item.question)}>
          <Icon name="speaker" size={14} />
        </Button>
      </p>

      <Textarea
        placeholder="Your answer…"
        value={answer}
        onChange={(event) => setAnswer(event.target.value)}
        disabled={Boolean(grade)}
        rows={3}
      />
      {!grade ? (
        <Button size="sm" variant="primary" onClick={() => void submit()} loading={busy} loadingText="Grading…">
          Check answer
        </Button>
      ) : null}

      {grade ? (
        <div className="study-feedback">
          <strong>
            {grade.verdict.toUpperCase()} — {formatPercent(grade.score)}
          </strong>
          <p>{grade.feedback}</p>
          {grade.missing.length > 0 ? (
            <p>
              <em>Missing:</em> {grade.missing.join('; ')}
            </p>
          ) : null}
          <p>
            <em>Model answer:</em> {grade.model_answer}
          </p>
          <div className="study-feedback__citations">
            {grade.citations.map((citation) => (
              <CitationPill key={citation.chunk_id} docId={citation.doc_id} page={citation.page_number} />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
