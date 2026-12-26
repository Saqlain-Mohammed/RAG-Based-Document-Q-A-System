import { useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui';
import { CitationPill } from '@/components/common';
import { formatPercent, pluralize } from '@/lib/format';
import type { Source } from '@/types';
import './SourcesPanel.css';

export interface SourcesPanelProps {
  sources: Source[];
  children?: ReactNode;
  provenance?: string | null;
  model?: string | null;
}

/**
 * Collapsible evidence excerpts under an answer (F15).
 *
 * Collapsed by default: the answer already carries [n] markers, and expanding
 * every excerpt inline would bury the answer it supports.
 *
 * `retrieval: 'coverage'` sources come from whole-document sampling (summary,
 * timeline, comparison intents) rather than a similarity search, so a match
 * percentage would overstate how targeted the passage is.
 */
export function SourcesPanel({ sources, children, provenance, model }: SourcesPanelProps) {
  const [open, setOpen] = useState(false);
  if (!sources.length && !provenance) return null;
  const fullLabel = [provenance, model].filter(Boolean).join(' · ');
  const shortLabel = model === 'nvidia/nemotron-3.5-super-vl:free'
    ? 'Nemotron 3.5 Super VL'
    : model?.split('/').pop()?.replace(/:free$/, '') || provenance;

  return (
    <div className="sources">
      <div className="sources__row">
        {sources.length > 0 && (
          <button
            type="button"
            className="sources__toggle"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Icon name="document" size={13} />
            {pluralize(sources.length, 'source')}
            <Icon name="chevron-down" size={12} className="sources__chevron" />
          </button>
        )}
        {provenance && (
          <span className="sources__model" title={fullLabel} aria-label={fullLabel}>
            {open ? fullLabel : shortLabel}
          </span>
        )}
      </div>
      {open && children}
      {open ? (
        <ul className="sources__list">
          {sources.map((source, index) => (
            <li key={source.chunk_id || `${source.doc_id}-${index}`} className="source">
              <div className="source__head">
                <span className="source__marker">{source.marker ?? index + 1}</span>
                <span className="source__name" title={source.doc_name}>
                  {source.doc_name}
                </span>
                <CitationPill
                  docId={source.doc_id}
                  page={source.page_number}
                  docName={source.doc_name}
                />
                <span className="source__score tabular">
                  {source.retrieval === 'coverage'
                    ? 'document coverage'
                    : source.retrieval === 'keyword' ? 'text match'
                    : source.retrieval === 'hybrid' ? 'hybrid search'
                    : `${formatPercent(source.score)} match`}
                </span>
              </div>
              <p className="source__text">{source.text}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
