import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Icon } from '@/components/ui';
import { INTENT_LABELS } from '@/constants';
import { joinClasses } from '@/lib/format';
import type { Intent } from '@/types';
import './ChatComposer.css';

export interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  disabled: boolean;
  streaming: boolean;
  settling: boolean;
  intent: string | null;
  documentCount: number;
}

// Lower than before (was 200) — the composer grabbing a third of the viewport
// on a long question was the actual complaint; it still grows for longer
// questions, just caps sooner and scrolls internally past that.
const MAX_HEIGHT = 120;

/**
 * The question input.
 *
 * Send and Stop occupy the same position: during generation the primary action
 * *is* stopping, and moving the button would make it a moving target. Enter
 * sends, Shift+Enter inserts a newline.
 */
export function ChatComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  disabled,
  streaming,
  settling,
  intent,
  documentCount,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Grow with content up to a cap, then scroll internally.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [value, disabled]);

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!event.nativeEvent.isComposing && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (value.trim() && !disabled && !streaming && !settling) onSubmit();
    }
  }

  const intentLabel = intent ? INTENT_LABELS[intent as Intent] : undefined;
  const canSend = Boolean(value.trim()) && !disabled && !settling;

  return (
    <div className="composer-wrap">
      <div className={joinClasses('composer', disabled && 'is-disabled')}>
        <textarea
          ref={textareaRef}
          className="composer__input"
          rows={1}
          placeholder={
            disabled
              ? 'Select a document to ask a question'
              : documentCount > 1
                ? `Ask across ${documentCount} documents…`
                : 'Ask anything about this document…'
          }
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Ask a question"
        />

        {streaming ? (
          <button type="button" className="composer__action is-stop" onClick={onStop} aria-label="Stop generating">
            <Icon name="stop" size={15} />
          </button>
        ) : (
          <button
            type="button"
            className="composer__action"
            onClick={onSubmit}
            disabled={!canSend}
            aria-label="Send question"
          >
            <Icon name="send" size={16} />
          </button>
        )}
      </div>

      <p className="composer__hint">
        {intentLabel ? (
          <span className="composer__intent">{intentLabel}</span>
        ) : (
          'Enter to send · Shift + Enter for a new line'
        )}
      </p>
    </div>
  );
}
