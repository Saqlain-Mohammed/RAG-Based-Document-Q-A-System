import { useEffect, useState } from 'react';
import { documentsService } from '@/services';
import { useDocumentViewer } from '@/hooks';
import type { Heatmap } from '@/types';
import './EvidenceHeatmap.css';

export interface EvidenceHeatmapProps {
  docId: string;
  docName?: string;
  messageId: string;
}

/**
 * Per-page evidence strip under an answer (F15).
 *
 * Labelled "approximate" on OCR'd documents rather than implying pixel-exact
 * highlighting the backend cannot actually provide there. The caller decides
 * whether to render this at all (the global heatmap toggle); once mounted it
 * always fetches.
 */
export function EvidenceHeatmap({ docId, docName, messageId }: EvidenceHeatmapProps) {
  const { open } = useDocumentViewer();
  const [heatmap, setHeatmap] = useState<Heatmap | null>(null);

  useEffect(() => {
    if (!messageId) return;
    let cancelled = false;
    documentsService
      .heatmap(docId, messageId)
      .then((result) => {
        if (!cancelled) setHeatmap(result);
      })
      .catch(() => {
        if (!cancelled) setHeatmap(null);
      });
    return () => {
      cancelled = true;
    };
  }, [docId, messageId]);

  const pages = heatmap?.pages.filter(page => page.intensity > 0) ?? [];
  if (!heatmap || !pages.length) return null;

  return (
    <div className="heatmap">
      <span className="heatmap__label">
        {docName ? `${docName} · ` : ''}Source pages
        {heatmap.highlight_precision === 'approximate' && ' · Approximate OCR highlights'}
      </span>
      <div className="heatmap__strip">
        {pages.map(page => (
          <button
            key={page.page_number}
            type="button"
            className="heatmap__page"
            aria-label={`Open page ${page.page_number}${docName ? ' of ' + docName : ''}`}
            onClick={() => open({ docId, page: page.page_number, docName })}
          >
            {page.page_number}
            <span className="heatmap__fill" style={{ opacity: 0.35 + page.intensity * 0.65 }} />
          </button>
        ))}
      </div>
    </div>
  );
}
