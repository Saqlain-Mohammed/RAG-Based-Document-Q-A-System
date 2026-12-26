import { Badge, EmptyState } from '@/components/ui';
import { formatPercent } from '@/lib/format';
import type { StudyProgress } from '@/types';
import './ProgressPanel.css';

export interface ProgressPanelProps {
  progress: StudyProgress;
}

/** F17: overall score and topics the learner keeps getting wrong. */
export function ProgressPanel({ progress }: ProgressPanelProps) {
  if (progress.attempts === 0) {
    return (
      <EmptyState
        icon="graduation"
        title="No attempts yet"
        description="Answer a few questions to see your progress here."
      />
    );
  }

  return (
    <div className="progress-panel">
      <p className="progress-panel__stat">
        Questions answered: <strong>{progress.attempts}</strong>
      </p>
      <p className="progress-panel__stat">
        Average score: <strong>{formatPercent(progress.average_score)}</strong>
      </p>

      {progress.weak_topics.length > 0 ? (
        <>
          <h3 className="progress-panel__heading">Topics to revise</h3>
          <div className="progress-panel__topics">
            {progress.weak_topics.map((topic) => (
              <Badge key={topic.topic} tone="warning">
                {topic.topic} · {formatPercent(topic.average_score)} over {topic.attempts} attempts
              </Badge>
            ))}
          </div>
          <p className="progress-panel__note">Based on topics you have attempted at least twice.</p>
        </>
      ) : (
        <p className="progress-panel__note">No weak topics yet — answer a few more questions to see patterns.</p>
      )}
    </div>
  );
}
