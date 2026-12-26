import { Spinner } from '@/components/ui';
import { STREAM_STAGE_LABELS } from '@/constants';
import type { StreamStage } from '@/types';
import './StreamingStatus.css';

export interface StreamingStatusProps {
  stage: StreamStage | null;
  sourceCount: number;
}

/** F03: "Understanding… / Searching… / Generating…" shown before tokens arrive. */
export function StreamingStatus({ stage, sourceCount }: StreamingStatusProps) {
  if (!stage) return null;

  const label =
    stage === 'retrieving' && sourceCount > 0
      ? `Found ${sourceCount} relevant passage${sourceCount === 1 ? '' : 's'}. Generating…`
      : STREAM_STAGE_LABELS[stage]?.line ?? 'Working…';

  return (
    <div className="streaming-status" role="status" aria-live="polite">
      <Spinner size="sm" />
      <span>{label}</span>
    </div>
  );
}
