import { useCallback } from 'react';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useToast } from '@/hooks/useToast';
import { useAsync } from '@/hooks/useAsync';
import { analysisService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { FeaturePage, SelectionGate } from '@/components/common';
import { Button, EmptyState, ErrorState, LoadingState } from '@/components/ui';
import { TimelineView } from './TimelineView';
import type { TimelineResult } from '@/types';

/** F16: build and export a document's timeline. */
export function TimelinePage() {
  const { selectedDocs } = useWorkspace();
  const { notify } = useToast();
  const docId = selectedDocs.length === 1 ? selectedDocs[0]?.doc_id : null;

  const buildFn = useCallback((id: string) => analysisService.buildTimeline(id), []);
  const build = useAsync<TimelineResult, [string]>(buildFn);

  async function handleBuild() {
    if (!docId) return;
    try {
      await build.run(docId);
    } catch (err) {
      notify(errorMessage(err, 'Could not build a timeline.'), 'error');
    }
  }

  return (
    <FeaturePage
      toolbar={
        <>
          <Button variant="primary" size="sm" onClick={() => void handleBuild()} disabled={!docId} loading={build.loading}>
            Build timeline
          </Button>
          {docId ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => window.open(analysisService.timelineCsvUrl(docId), '_blank', 'noopener')}
            >
              Export CSV
            </Button>
          ) : null}
        </>
      }
    >
      <SelectionGate count={selectedDocs.length} min={1} max={1} actionLabel="Building a timeline">
        {build.loading ? (
          <LoadingState label="Scanning for dates, deadlines and events…" />
        ) : build.error ? (
          <ErrorState description={build.error} action={{ label: 'Try again', onClick: () => void handleBuild() }} />
        ) : build.data ? (
          <TimelineView dated={build.data.dated} undated={build.data.undated} />
        ) : (
          // Distinct from TimelineView's own "no dates found" — that means the
          // scan ran and came up empty. This means it hasn't run yet, which
          // used to render the exact same "no dates found" message and made a
          // document no one had scanned look like one with no dates in it.
          <EmptyState
            icon="calendar"
            title="Ready to build a timeline"
            description="Click Build timeline to scan this document for dates, deadlines and events."
          />
        )}
      </SelectionGate>
    </FeaturePage>
  );
}
