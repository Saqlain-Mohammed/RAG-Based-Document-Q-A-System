import { useCallback, useEffect, useRef, useState } from 'react';
import { streamSse } from '@/lib/sse';
import { conversationsService } from '@/services';
import type { PendingMessage, Source, StreamStage } from '@/types';

/**
 * Drives a streaming answer (F03).
 *
 * Owns the whole lifecycle: sources arrive, tokens append, the answer finalises,
 * and `stop()` cancels server-side generation before closing the browser stream.
 * Components render what this returns; none of them touch the network.
 */

interface DoneEvent {
  message_id?: string | null;
  provider?: string | null;
  model?: string | null;
  provenance?: string;
  status?: string;
  cancelled?: boolean;
  grounding?: string;
  code?: string;
}

export interface AskStreamState {
  streaming: boolean;
  stage: StreamStage | null;
  intent: string | null;
  pending: PendingMessage | null;
  sources: Source[];
}

export interface AskOptions {
  question: string;
  documentIds: string[];
  conversationId?: string | null;
  onConversationId?: (id: string) => void;
  /** Fired once the answer is persisted, so the caller can refetch history. */
  onSettled?: (result: { messageId?: string; cancelled: boolean; discarded: boolean }) => void;
  onError?: (message: string, code?: string) => void;
}

export function useAskStream() {
  const [state, setState] = useState<AskStreamState>({
    streaming: false,
    stage: null,
    intent: null,
    pending: null,
    sources: [],
  });

  const abortRef = useRef<AbortController | null>(null);
  const generationIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Leaving the page mid-stream must not leave the request hanging.
      abortRef.current?.abort();
    };
  }, []);

  const safeSet = useCallback((updater: (prev: AskStreamState) => AskStreamState) => {
    if (mountedRef.current) setState(updater);
  }, []);

  const reset = useCallback(() => {
    safeSet(() => ({ streaming: false, stage: null, intent: null, pending: null, sources: [] }));
  }, [safeSet]);

  /**
   * Cancels generation. The server call comes first so it stops persisting;
   * aborting the fetch alone would leave the backend generating into a socket
   * nobody is reading.
   */
  const stop = useCallback(async () => {
    const generationId = generationIdRef.current;
    if (generationId) {
      try {
        await conversationsService.cancelGeneration(generationId);
      } catch {
        // Already finished, or never registered — abort locally regardless.
      }
    }
    abortRef.current?.abort();
  }, []);

  const ask = useCallback(
    async ({
      question,
      documentIds,
      conversationId,
      onConversationId,
      onSettled,
      onError,
    }: AskOptions) => {
      const controller = new AbortController();
      abortRef.current = controller;
      generationIdRef.current = null;

      let buffer = '';
      let sources: Source[] = [];
      let provenance: string | undefined;
      let finished = false;

      safeSet(() => ({
        streaming: true,
        stage: 'understanding',
        intent: null,
        pending: { localId: 'pending', role: 'assistant', content: '', status: 'pending' },
        sources: [],
      }));

      try {
        const stream = streamSse(
          '/ask/stream',
          {
            question,
            document_ids: documentIds,
            conversation_id: conversationId ?? null,
          },
          {
            signal: controller.signal,
            onOpen: (headers) => {
              generationIdRef.current = headers.get('X-Generation-Id');
              const newConversation = headers.get('X-Conversation-Id');
              if (newConversation && !conversationId) onConversationId?.(newConversation);
            },
          },
        );

        for await (const { event, data } of stream) {
          if (event === 'status') {
            const payload = data as { stage?: StreamStage; intent?: string };
            safeSet((prev) => ({
              ...prev,
              stage: payload.stage ?? prev.stage,
              intent: payload.intent ?? prev.intent,
            }));
          } else if (event === 'sources') {
            sources = ((data as { sources?: Source[] }).sources ?? []).map((s) => ({
              ...s,
              doc_id: s.doc_id ?? s.document_id ?? '',
            }));
            safeSet((prev) => ({ ...prev, sources }));
          } else if (event === 'token') {
            buffer += (data as { text?: string }).text ?? '';
            safeSet((prev) => ({
              ...prev,
              pending: { localId: 'pending', role: 'assistant', content: buffer, status: 'streaming' },
            }));
          } else if (event === 'done') {
            const payload = data as DoneEvent;
            finished = true;
            provenance = payload.provenance;
            const discarded = payload.status === 'discarded';
            safeSet((prev) => ({
              ...prev,
              streaming: false,
              stage: null,
              pending: discarded
                ? null
                : {
                    localId: 'pending',
                    role: 'assistant',
                    content: buffer,
                    status: payload.status === 'interrupted' ? 'interrupted' : 'complete',
                    sources,
                    provenance,
                    messageId: payload.message_id ?? undefined,
                  },
            }));
            onSettled?.({
              messageId: payload.message_id ?? undefined,
              cancelled: Boolean(payload.cancelled),
              discarded,
            });
          } else if (event === 'error') {
            const payload = data as { code?: string; message?: string };
            finished = true;
            safeSet((prev) => ({ ...prev, streaming: false, stage: null, pending: null }));
            onError?.(payload.message ?? 'Generation failed.', payload.code);
          }
        }

        // Stream ended without a `done` event — keep whatever arrived, marked
        // interrupted, rather than silently dropping a partial answer.
        if (!finished && !buffer) {
          throw new Error('No answer arrived. Your question is ready to retry.');
        }
        if (!finished && buffer) {
          safeSet((prev) => ({
            ...prev,
            streaming: false,
            stage: null,
            pending: {
              localId: 'pending', role: 'assistant', content: buffer,
              status: 'interrupted', sources, provenance,
            },
          }));
          onSettled?.({ cancelled: true, discarded: false });
        }
      } catch (err) {
        const aborted = err instanceof DOMException && err.name === 'AbortError';
        if (aborted) {
          safeSet((prev) => ({
            ...prev,
            streaming: false,
            stage: null,
            pending: buffer
              ? {
                  localId: 'pending', role: 'assistant', content: buffer,
                  status: 'interrupted', sources, provenance,
                }
              : null,
          }));
          onSettled?.({ cancelled: true, discarded: !buffer });
        } else {
          const error = err as Error & { code?: string };
          safeSet((prev) => ({ ...prev, streaming: false, stage: null, pending: null }));
          onError?.(error.message || 'Generation failed.', error.code);
        }
      } finally {
        abortRef.current = null;
        generationIdRef.current = null;
      }
    },
    [safeSet],
  );

  return { ...state, ask, stop, reset };
}
