import { useEffect, useState } from 'react';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useToast } from '@/hooks/useToast';
import { analysisService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { FeaturePage, SelectionGate } from '@/components/common';
import { Button, ErrorState, LoadingState } from '@/components/ui';
import { FactsGrid } from './FactsGrid';
import type { ExtractionResult } from '@/types';

/**
 * F11: structured extraction as editable fact cards.
 *
 * `result` is the one place extraction data lives. Loading the stored result,
 * running a fresh extraction, saving an edit, and restoring the original all
 * write to this same state — an earlier version split them across two
 * separate async hooks, which meant an edit updated one while the view kept
 * reading the other and silently never showed the change.
 */
export function FactsPage() {
  const { selectedDocs } = useWorkspace();
  const { notify } = useToast();
  const docId = selectedDocs.length === 1 ? selectedDocs[0]?.doc_id : null;

  const [result, setResult] = useState<ExtractionResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!docId) {
      setResult(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    analysisService
      .getExtractions(docId)
      .then((r) => {
        if (!cancelled) setResult(r);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err, 'Could not load the extraction.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);

  async function handleExtract() {
    if (!docId) return;
    setExtracting(true);
    setError(null);
    try {
      setResult(await analysisService.extract(docId));
    } catch (err) {
      setError(errorMessage(err, 'Extraction failed.'));
    } finally {
      setExtracting(false);
    }
  }

  async function handleSave(field: string, value: string) {
    if (!docId) return;
    try {
      setResult(await analysisService.editExtraction(docId, field, value));
      notify('Saved. The original extraction is kept underneath.', 'success');
    } catch (err) {
      notify(errorMessage(err, 'Could not save this field.'), 'error');
    }
  }

  async function handleRestore(field: string) {
    if (!docId) return;
    try {
      setResult(await analysisService.editExtraction(docId, field, null));
      notify('Restored the original extracted value.', 'info');
    } catch (err) {
      notify(errorMessage(err, 'Could not restore this field.'), 'error');
    }
  }

  return (
    <FeaturePage
      toolbar={
        <>
          <Button variant="primary" size="sm" onClick={() => void handleExtract()} disabled={!docId} loading={extracting}>
            Extract facts
          </Button>
          {docId ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => window.open(analysisService.extractionsCsvUrl(docId), '_blank', 'noopener')}
            >
              Export CSV
            </Button>
          ) : null}
        </>
      }
    >
      <SelectionGate count={selectedDocs.length} min={1} max={1} actionLabel="Extracting facts">
        {docId ? (
          loading ? (
            <LoadingState label="Loading extraction…" />
          ) : extracting ? (
            <LoadingState label="Reading the document and pulling out structured fields…" />
          ) : error ? (
            <ErrorState
              description={error}
              action={{ label: 'Try again', onClick: () => void handleExtract() }}
            />
          ) : (
            <FactsGrid docId={docId} fields={result?.fields ?? []} onSave={handleSave} onRestore={handleRestore} />
          )
        ) : null}
      </SelectionGate>
    </FeaturePage>
  );
}
