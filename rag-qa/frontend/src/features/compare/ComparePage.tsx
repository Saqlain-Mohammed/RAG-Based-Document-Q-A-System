import { useState } from 'react';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useToast } from '@/hooks/useToast';
import { useAsync } from '@/hooks/useAsync';
import { analysisService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { FeaturePage, SelectionGate } from '@/components/common';
import { Button, EmptyState, ErrorState, Icon, Input, LoadingState, Select } from '@/components/ui';
import { COMPARISON_TYPES, MAX_COMPARISON_DOCUMENTS } from '@/constants';
import { joinClasses, pluralize } from '@/lib/format';
import { ComparisonView } from './ComparisonView';
import { SideBySideReader } from './SideBySideReader';
import type { ComparisonResult, ComparisonType } from '@/types';
import './ComparePage.css';

type View = 'analysis' | 'read';

/** F10: comparison and side-by-side reading across 2–5 documents. */
export function ComparePage() {
  const { selectedDocs } = useWorkspace();
  const { notify } = useToast();
  const [comparisonType, setComparisonType] = useState<ComparisonType>('general');
  const [criteriaInput, setCriteriaInput] = useState('');
  const [view, setView] = useState<View>('analysis');

  const compare = useAsync<ComparisonResult, [string[], ComparisonType, string[]]>(
    (docIds, type, criteria) => analysisService.compare(docIds, type, criteria),
  );

  const needsCriteria = comparisonType === 'criteria';
  const tooMany = selectedDocs.length > MAX_COMPARISON_DOCUMENTS;

  async function handleCompare() {
    const docIds = selectedDocs.map((d) => d.doc_id);
    const criteria = criteriaInput
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    if (needsCriteria && criteria.length === 0) {
      notify('Enter at least one criterion, or pick a different comparison type.', 'info');
      return;
    }

    try {
      await compare.run(docIds, comparisonType, criteria);
    } catch (err) {
      notify(errorMessage(err, 'Comparison failed.'), 'error');
    }
  }

  const toolbar = (
    <>
      <div className="compare__views" role="group" aria-label="Compare view">
        {(
          [
            { id: 'analysis' as const, label: 'Analysis', icon: 'scale' as const },
            { id: 'read' as const, label: 'Read side by side', icon: 'view-split' as const },
          ]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            className={joinClasses('compare__view-btn', view === item.id && 'is-active')}
            aria-pressed={view === item.id}
            onClick={() => setView(item.id)}
          >
            <Icon name={item.icon} size={14} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {view === 'analysis' ? (
        <>
          <Select
            aria-label="Comparison type"
            value={comparisonType}
            options={COMPARISON_TYPES.map((t) => ({ value: t.value, label: t.label }))}
            onChange={(event) => setComparisonType(event.target.value as ComparisonType)}
          />
          {needsCriteria ? (
            <Input
              aria-label="Criteria"
              placeholder="Criteria, comma separated (e.g. eligibility, deadline)"
              value={criteriaInput}
              onChange={(event) => setCriteriaInput(event.target.value)}
            />
          ) : null}
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleCompare()}
            loading={compare.loading}
            disabled={selectedDocs.length < 2 || tooMany}
          >
            Compare
          </Button>
        </>
      ) : null}

    </>
  );

  return (
    <FeaturePage toolbar={toolbar} fill={view === 'read'}>
      {view === 'read' ? (
        <SideBySideReader documents={selectedDocs} />
      ) : (
        <SelectionGate
          count={selectedDocs.length}
          min={2}
          max={MAX_COMPARISON_DOCUMENTS}
          actionLabel="Comparing documents"
        >
          {compare.loading ? (
            <LoadingState label="Reading the documents and comparing them…" />
          ) : compare.error ? (
            <ErrorState
              description={compare.error}
              action={{ label: 'Try again', onClick: () => void handleCompare() }}
            />
          ) : compare.data ? (
            <ComparisonView result={compare.data} />
          ) : (
            // Distinct from ComparisonView's own "no comparable claims found" —
            // that means the comparison ran and found nothing. This means it
            // hasn't run yet, which used to render that same message and made
            // an un-compared set of documents look like a failed comparison.
            <EmptyState
              icon="scale"
              title={`Ready to compare ${pluralize(selectedDocs.length, 'document')}`}
              description={
                COMPARISON_TYPES.find((t) => t.value === comparisonType)?.hint ??
                'Click Compare to begin.'
              }
            />
          )}
        </SelectionGate>
      )}
    </FeaturePage>
  );
}
