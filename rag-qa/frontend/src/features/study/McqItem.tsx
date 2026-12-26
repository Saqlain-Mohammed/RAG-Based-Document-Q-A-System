import { useState } from 'react';
import { CitationPill } from '@/components/common';
import { Button, Icon } from '@/components/ui';
import { joinClasses } from '@/lib/format';
import { studyService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { useToast } from '@/hooks/useToast';
import type { McqGrade, McqItem as McqItemType } from '@/types';
import './McqItem.css';

export interface McqItemProps {
  item: McqItemType;
  index: number;
  setId: string;
  onRead: (text: string) => void;
}

/** F17: multiple-choice question, graded against the cited document text. */
export function McqItem({ item, index, setId, onRead }: McqItemProps) {
  const { notify } = useToast();
  const [chosen, setChosen] = useState<number | null>(null);
  const [grade, setGrade] = useState<McqGrade | null>(null);
  const [busy, setBusy] = useState(false);

  async function answer(optionIndex: number) {
    if (chosen !== null) return;
    setChosen(optionIndex);
    setBusy(true);
    try {
      setGrade(await studyService.answerMcq(setId, index, optionIndex));
    } catch (err) {
      notify(errorMessage(err, 'Could not grade this answer.'), 'error');
      setChosen(null);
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

      {item.options.map((option, optionIndex) => {
        const isChosen = chosen === optionIndex;
        const isCorrect = grade ? optionIndex === grade.correct_option_index : false;
        return (
          <button
            key={option}
            type="button"
            className={joinClasses(
              'study-option',
              grade && isCorrect && 'is-correct',
              grade && isChosen && !isCorrect && 'is-wrong',
            )}
            disabled={chosen !== null || busy}
            onClick={() => void answer(optionIndex)}
          >
            {option}
          </button>
        );
      })}

      {grade ? (
        <div className="study-feedback">
          <strong className={grade.correct ? 'study-feedback__verdict is-correct' : 'study-feedback__verdict'}>
            <Icon name={grade.correct ? 'check' : 'close'} size={13} />
            {grade.correct ? 'Correct' : 'Not quite'}
          </strong>
          <p>{grade.explanation}</p>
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
