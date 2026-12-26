import { useState } from 'react';
import { CitationPill } from '@/components/common';
import { joinClasses } from '@/lib/format';
import type { Flashcard } from '@/types';
import './FlashcardItem.css';

export interface FlashcardItemProps {
  card: Flashcard;
  index: number;
  onReveal: (text: string) => void;
}

/** F17: front on click flips to show the back, and speaks it if enabled. */
export function FlashcardItem({ card, index, onReveal }: FlashcardItemProps) {
  const [flipped, setFlipped] = useState(false);

  function toggle() {
    const next = !flipped;
    setFlipped(next);
    if (next) onReveal(card.back);
  }

  return (
    <button
      type="button"
      className={joinClasses('flashcard', flipped && 'is-flipped')}
      onClick={toggle}
      aria-expanded={flipped}
      aria-label={`Flashcard ${index + 1}`}
    >
      <p className="flashcard__front">{card.front}</p>
      {!flipped ? <p className="flashcard__hint">Click to reveal</p> : null}
      {flipped ? (
        <div className="flashcard__back">
          <p>{card.back}</p>
          <div className="flashcard__citations">
            {card.citations.map((citation) => (
              <CitationPill key={citation.chunk_id} docId={citation.doc_id} page={citation.page_number} />
            ))}
          </div>
        </div>
      ) : null}
    </button>
  );
}
