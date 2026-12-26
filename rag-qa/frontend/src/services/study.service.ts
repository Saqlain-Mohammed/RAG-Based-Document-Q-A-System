import { apiClient } from '@/lib/apiClient';
import type {
  McqGrade,
  ShortAnswerGrade,
  StudyKind,
  StudyProgress,
  StudySet,
  StudySetSummary,
} from '@/types';

/** Study material generation, answering, and progress (F17). */
export const studyService = {
  generate(
    documentIds: string[],
    kind: StudyKind,
    options: { count?: number; topic?: string } = {},
  ): Promise<StudySet> {
    return apiClient.post<StudySet>('/study/generate', {
      document_ids: documentIds,
      kind,
      count: options.count ?? 8,
      topic: options.topic ?? '',
    });
  },

  listSets(): Promise<StudySetSummary[]> {
    return apiClient.get<StudySetSummary[]>('/study/sets');
  },

  getSet(setId: string): Promise<StudySet> {
    return apiClient.get<StudySet>(`/study/sets/${setId}`);
  },

  answerMcq(setId: string, itemIndex: number, chosenIndex: number): Promise<McqGrade> {
    return apiClient.post<McqGrade>(`/study/sets/${setId}/answer`, {
      item_index: itemIndex,
      chosen_index: chosenIndex,
    });
  },

  answerShort(setId: string, itemIndex: number, answer: string): Promise<ShortAnswerGrade> {
    return apiClient.post<ShortAnswerGrade>(`/study/sets/${setId}/answer`, {
      item_index: itemIndex,
      answer,
    });
  },

  progress(): Promise<StudyProgress> {
    return apiClient.get<StudyProgress>('/study/progress');
  },
};
