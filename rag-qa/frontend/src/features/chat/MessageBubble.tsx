import { memo } from 'react';
import { Icon, Markdown } from '@/components/ui';
import { joinClasses } from '@/lib/format';
import { SourcesPanel } from './SourcesPanel';
import { EvidenceHeatmap } from './EvidenceHeatmap';
import type { Message, PendingMessage } from '@/types';
import './MessageBubble.css';

export interface MessageBubbleProps {
  message: Message | PendingMessage;
  heatmapEnabled: boolean;
}

function isPending(message: Message | PendingMessage): message is PendingMessage {
  return 'localId' in message;
}

/** One turn: the user's question, or the assistant's answer with its evidence. */
export const MessageBubble = memo(function MessageBubble({
  message,
  heatmapEnabled,
}: MessageBubbleProps) {
  if (message.role === 'user') {
    return (
      <div className="turn turn--user">
        <div className="turn__user-bubble">{message.content}</div>
      </div>
    );
  }

  if (message.status === 'failed') {
    const failureText = isPending(message) ? message.error : message.error_message;
    return (
      <div className="turn">
        <div className="turn__error" role="alert">
          <Icon name="warning" size={16} className="turn__error-icon" />
          <span>{failureText || 'Generation failed.'}</span>
        </div>
      </div>
    );
  }

  const sources = message.sources ?? [];
  const messageId = isPending(message) ? message.messageId : message.message_id;
  const uniqueDocs = [...new Map(sources.map((s) => [s.doc_id, s.doc_name])).entries()];

  return (
    <div className="turn">
      <Markdown
        content={message.content}
        className={joinClasses('turn__answer', message.status === 'interrupted' && 'is-interrupted')}
      />

      <div className="turn__footer">
        {message.status === 'interrupted' ? (
          <span className="turn__tag">
            <Icon name="stop" size={12} />
            Stopped before finishing — this answer is incomplete.
          </span>
        ) : null}

        <SourcesPanel sources={sources} provenance={message.provenance} model={isPending(message) ? null : message.model}>
          {heatmapEnabled && messageId && uniqueDocs.map(([docId, docName]) => (
            <EvidenceHeatmap
              key={docId}
              docId={docId}
              docName={uniqueDocs.length > 1 ? docName : undefined}
              messageId={messageId}
            />
          ))}
        </SourcesPanel>
      </div>
    </div>
  );
});
