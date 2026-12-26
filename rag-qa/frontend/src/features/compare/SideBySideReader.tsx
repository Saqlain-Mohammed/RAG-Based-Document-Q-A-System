import { useEffect, useState } from 'react';
import { PdfViewer } from '@/components/common';
import { EmptyState, Select } from '@/components/ui';
import type { Doc } from '@/types';
import './SideBySideReader.css';

export interface SideBySideReaderProps {
  documents: Doc[];
}

/**
 * Two documents open at once, each with its own page controls.
 *
 * Comparing documents is a reading task before it is a generation task —
 * the model's comparison is a summary, and checking it (or forming your own
 * view) means having both texts in front of you. Which two is a choice
 * because Compare accepts up to five.
 */
export function SideBySideReader({ documents }: SideBySideReaderProps) {
  const [leftId, setLeftId] = useState('');
  const [rightId, setRightId] = useState('');

  // Default to the first two, and recover if a chosen document is removed
  // from the selection while the reader is open.
  useEffect(() => {
    const ids = documents.map((d) => d.doc_id);
    setLeftId((current) => (current && ids.includes(current) ? current : ids[0] ?? ''));
    setRightId((current) => (current && ids.includes(current) ? current : ids[1] ?? ids[0] ?? ''));
  }, [documents]);

  if (documents.length < 2) {
    return (
      <EmptyState
        icon="scale"
        title="Add a second document"
        description="Side-by-side reading needs at least two documents included."
      />
    );
  }

  const options = documents.map((doc) => ({ value: doc.doc_id, label: doc.name }));

  const panes = [
    { id: leftId, setId: setLeftId, label: 'Left document' },
    { id: rightId, setId: setRightId, label: 'Right document' },
  ];

  return (
    <div className="sbs">
      {panes.map((pane) => (
        <section key={pane.label} className="sbs__pane" aria-label={pane.label}>
          <Select
            aria-label={pane.label}
            value={pane.id}
            options={options}
            onChange={(event) => pane.setId(event.target.value)}
          />
          {pane.id ? <PdfViewer docId={pane.id} /> : null}
        </section>
      ))}
    </div>
  );
}
