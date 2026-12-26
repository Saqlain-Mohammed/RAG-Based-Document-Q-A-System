import { useEffect, useRef } from 'react';
import { MessageBubble } from './MessageBubble';
import { StreamingStatus } from './StreamingStatus';
import type { Message, PendingMessage, StreamStage } from '@/types';
import './MessageList.css';

export interface MessageListProps {
  messages: Message[];
  sentQuestion: string;
  pending: PendingMessage | null;
  streaming: boolean;
  stage: StreamStage | null;
  pendingSourceCount: number;
  heatmapEnabled: boolean;
}

/** Scrolling transcript. Follows new content as it streams in. */
export function MessageList({
  messages,
  sentQuestion,
  pending,
  streaming,
  stage,
  pendingSourceCount,
  heatmapEnabled,
}: MessageListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    if (sentQuestion) following.current = true;
  }, [sentQuestion]);

  useEffect(() => {
    const list = listRef.current;
    if (list && following.current) list.scrollTop = list.scrollHeight;
  }, [messages.length, pending?.content, streaming, sentQuestion]);

  return (
    <div
      ref={listRef}
      className="message-list"
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      onScroll={({ currentTarget: list }) => {
        following.current = list.scrollHeight - list.clientHeight - list.scrollTop < 64;
      }}
    >
      <div className="measure">
        {messages.map((message) => (
          <MessageBubble
            key={message.message_id}
            message={message}
            heatmapEnabled={heatmapEnabled}
          />
        ))}

        {sentQuestion && (
          <div className="turn turn--user">
            <div className="turn__user-bubble">{sentQuestion}</div>
          </div>
        )}

        {streaming && !pending?.content ? (
          <StreamingStatus stage={stage} sourceCount={pendingSourceCount} />
        ) : null}

        {pending?.content ? <MessageBubble message={pending} heatmapEnabled={heatmapEnabled} /> : null}
      </div>
    </div>
  );
}
