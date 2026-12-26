import { useState } from 'react';
import { Button, Icon } from '@/components/ui';
import './SuggestedQuestions.css';

export interface SuggestedQuestionsProps {
  questions: string[];
  regenerating: boolean;
  onAsk: (question: string) => void;
  onRegenerate: () => void;
}

/**
 * F08: starter questions as clickable chips.
 *
 * Collapsed by default — a document preview's job is showing the document,
 * and a full chip grid competed with that for space every time a document
 * opened. One tap reveals them; asking a question or switching documents
 * collapses back so the next preview starts from the same compact state.
 */
export function SuggestedQuestions({
  questions,
  regenerating,
  onAsk,
  onRegenerate,
}: SuggestedQuestionsProps) {
  const [expanded, setExpanded] = useState(false);

  function ask(question: string) {
    setExpanded(false);
    onAsk(question);
  }

  return (
    <div className="suggestions">
      <button
        type="button"
        className="suggestions__toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <Icon name="chat" size={13} />
        <span>{expanded ? 'Hide suggested questions' : 'Show suggested questions'}</span>
        <Icon
          name="chevron-down"
          size={13}
          className={expanded ? 'suggestions__chevron is-open' : 'suggestions__chevron'}
        />
      </button>

      {expanded ? (
        <div className="suggestions__panel">
          <div className="suggestions__header">
            <span className="suggestions__label">
              {questions.length ? 'Choose a question to send' : 'Try a starter question'}
            </span>
            <Button variant="icon" title="Regenerate" onClick={onRegenerate} loading={regenerating}>
              <Icon name="refresh" size={13} />
            </Button>
          </div>
          <div className="suggestions__chips">
            {(questions.length ? questions : [
              'Summarize this document.',
              'What are the key facts?',
              'Which dates are important?',
            ]).map((question) => (
              <button key={question} type="button" className="suggestion-chip" onClick={() => ask(question)}>
                {question}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
