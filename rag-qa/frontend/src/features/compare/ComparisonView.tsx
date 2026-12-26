import { Badge, EmptyState } from '@/components/ui';
import { CitationPill } from '@/components/common';
import { joinClasses } from '@/lib/format';
import type { BadgeTone } from '@/components/ui';
import type { ComparisonResult } from '@/types';
import './ComparisonView.css';

export interface ComparisonViewProps {
  result: ComparisonResult;
}

const STATUS_TONE: Record<string, BadgeTone> = {
  different: 'warning',
  same: 'success',
  only_in_one: 'accent',
};

/** F10: comparison results as topic cards, each value backed by a citation. */
export function ComparisonView({ result }: ComparisonViewProps) {
  if (result.items.length === 0) {
    return (
      <EmptyState
        icon="scale"
        title="No comparable claims found"
        description="No comparable claims with supporting evidence were found."
      />
    );
  }

  return (
    <div className="comparison-view">
      {result.summary ? <p className="comparison-view__summary">{result.summary}</p> : null}

      {result.items.map((item) => (
        <article key={item.topic} className="cmp-card">
          <div className="cmp-card__header">
            <h3 className="cmp-card__topic">{item.topic}</h3>
            <Badge tone={STATUS_TONE[item.status] ?? 'neutral'}>{item.status.replace(/_/g, ' ')}</Badge>
          </div>
          <div className="cmp-card__values">
            {item.document_values.map((value) => (
              <div key={value.document_id} className={joinClasses('cmp-value', !value.found && 'is-missing')}>
                <p className="cmp-value__doc">{value.doc_name}</p>
                <p className={joinClasses('cmp-value__text', !value.found && 'is-missing')}>{value.value}</p>
                {value.citations.length > 0 ? (
                  <div className="cmp-value__citations">
                    {value.citations.map((citation) => (
                      <CitationPill key={citation.chunk_id} docId={citation.doc_id} page={citation.page_number} />
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </article>
      ))}

      {result.provenance ? <p className="comparison-view__provenance">{result.provenance}</p> : null}
    </div>
  );
}
