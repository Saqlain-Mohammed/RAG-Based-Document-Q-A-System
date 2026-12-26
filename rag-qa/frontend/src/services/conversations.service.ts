import { apiClient } from '@/lib/apiClient';
import type {
  AnswerResult,
  Conversation,
  ConversationSummary,
  Message,
} from '@/types';

export interface AskPayload {
  question: string;
  document_ids: string[];
  conversation_id?: string | null;
  mode?: string;
}

/** Conversations, messages, and the non-streaming ask path. */
export const conversationsService = {
  list(documentId?: string): Promise<ConversationSummary[]> {
    return apiClient.get<ConversationSummary[]>(
      '/conversations',
      documentId ? { document_id: documentId } : undefined,
    );
  },

  get(conversationId: string): Promise<Conversation> {
    return apiClient.get<Conversation>(`/conversations/${conversationId}`);
  },

  messages(conversationId: string): Promise<Message[]> {
    return apiClient.get<Message[]>(`/conversations/${conversationId}/messages`);
  },

  create(documentIds: string[], title = ''): Promise<Conversation> {
    return apiClient.post<Conversation>('/conversations', {
      document_ids: documentIds,
      title,
    });
  },

  rename(conversationId: string, title: string): Promise<Conversation> {
    return apiClient.patch<Conversation>(`/conversations/${conversationId}`, { title });
  },

  setDocuments(conversationId: string, documentIds: string[]): Promise<Conversation> {
    return apiClient.patch<Conversation>(`/conversations/${conversationId}`, {
      document_ids: documentIds,
    });
  },

  /** Removes messages and citations only — documents are a separate entity. */
  remove(conversationId: string): Promise<{ deleted: string }> {
    return apiClient.delete<{ deleted: string }>(`/conversations/${conversationId}`);
  },

  /** Non-streaming ask. The UI uses the streaming path; this backs retries. */
  ask(payload: AskPayload): Promise<AnswerResult> {
    return apiClient.post<AnswerResult>('/ask', payload);
  },

  cancelGeneration(generationId: string): Promise<unknown> {
    return apiClient.post(`/generations/${generationId}/cancel`);
  },
};
