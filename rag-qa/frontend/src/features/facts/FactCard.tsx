import { useState } from 'react';
import { Button, Textarea } from '@/components/ui';
import { useDocumentViewer } from '@/hooks';
import type { ExtractionField } from '@/types';
import './FactCard.css';

export interface FactCardProps {
  docId: string;
  field: ExtractionField;
  onSave: (field: string, value: string) => Promise<void>;
  onRestore: (field: string) => Promise<void>;
}

/**
 * One extracted field, editable in place (F11).
 *
 * The card carries one action: Edit. A row of status and page badges under
 * every value turned a grid of twelve fields into a wall of chips that read
 * as more important than the values themselves. Nothing is lost — a "not
 * found" field says so in place of its value, and the value is a button that
 * opens the page it came from, so the evidence is one click away instead of
 * permanently on screen.
 */
export function FactCard({ docId, field, onSave, onRestore }: FactCardProps) {
  const viewer = useDocumentViewer();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const value = field.effective_value ?? field.value;
  const hasValue = field.status !== 'not_found' && Boolean(value);
  const citation = field.citations[0];

  function startEdit() {
    setDraft(hasValue ? value : '');
    setEditing(true);
  }

  async function save() {
    setBusy(true);
    try {
      await onSave(field.field, draft);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    setBusy(true);
    try {
      await onRestore(field.field);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="fact-card">
      <p className="fact-card__label">{field.label}</p>
      {hasValue && citation ? (
        <button
          type="button"
          className="fact-card__value fact-card__value--linked"
          title={`Show page ${citation.page_number}`}
          onClick={() => viewer.open({ docId, page: citation.page_number })}
        >
          {value}
        </button>
      ) : (
        <p className={hasValue ? 'fact-card__value' : 'fact-card__value fact-card__value--empty'}>
          {hasValue ? value : 'Not found in this document'}
        </p>
      )}

      {editing ? (
        <div className="fact-card__edit">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={3}
            autoFocus
          />
          <div className="fact-card__edit-actions">
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={() => void save()} loading={busy}>
              Save
            </Button>
          </div>
        </div>
      ) : (
        <div className="fact-card__meta">
          {/* "Edited by you" stays as plain text, not a badge: it is the one
              piece of state the user cannot re-derive by looking at the value,
              and it is what makes Undo make sense. */}
          {field.edited ? <span className="fact-card__edited">Edited by you</span> : null}
          <Button size="sm" variant="ghost" onClick={startEdit}>
            Edit
          </Button>
          {field.edited ? (
            <Button size="sm" variant="ghost" onClick={() => void restore()} loading={busy}>
              Undo
            </Button>
          ) : null}
        </div>
      )}
    </article>
  );
}
