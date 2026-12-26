import { apiClient } from '@/lib/apiClient';
import type {
  ComparisonResult,
  ComparisonType,
  Doc,
  ExtractionResult,
  TimelineResult,
} from '@/types';

/** Document intelligence: suggestions, classification, extraction, timeline, comparison. */
export const analysisService = {
  // ── F08 suggested questions ────────────────────────────────────────────────
  getSuggestedQuestions(docId: string): Promise<{ doc_id: string; questions: string[] }> {
    return apiClient.get(`/documents/${docId}/suggested-questions`);
  },

  regenerateSuggestedQuestions(docId: string): Promise<{ doc_id: string; questions: string[] }> {
    return apiClient.post(`/documents/${docId}/suggested-questions/regenerate`);
  },

  // ── F09 classification ─────────────────────────────────────────────────────
  classify(docId: string): Promise<Doc & { skipped?: string }> {
    return apiClient.post(`/documents/${docId}/classify`);
  },

  // ── F11 structured extraction ──────────────────────────────────────────────
  extract(docId: string): Promise<ExtractionResult> {
    return apiClient.post<ExtractionResult>(`/documents/${docId}/extract`);
  },

  getExtractions(docId: string): Promise<ExtractionResult> {
    return apiClient.get<ExtractionResult>(`/documents/${docId}/extractions`);
  },

  /**
   * Save a correction. Passing `null` clears it, restoring the model's original
   * value — the backend keeps both, so an edit is never destructive.
   */
  editExtraction(docId: string, field: string, value: string | null): Promise<ExtractionResult> {
    return apiClient.patch<ExtractionResult>(`/documents/${docId}/extractions`, { field, value });
  },

  extractionsCsvUrl(docId: string): string {
    return apiClient.url(`/documents/${docId}/extractions.csv`);
  },

  // ── F16 timeline ───────────────────────────────────────────────────────────
  buildTimeline(docId: string): Promise<TimelineResult> {
    return apiClient.post<TimelineResult>(`/documents/${docId}/timeline`);
  },

  timelineCsvUrl(docId: string): string {
    return apiClient.url(`/documents/${docId}/timeline.csv`);
  },

  // ── F10 comparison ─────────────────────────────────────────────────────────
  compare(
    documentIds: string[],
    comparisonType: ComparisonType,
    criteria: string[] = [],
  ): Promise<ComparisonResult> {
    return apiClient.post<ComparisonResult>('/comparisons', {
      document_ids: documentIds,
      comparison_type: comparisonType,
      criteria,
    });
  },

  listComparisons(): Promise<
    Array<{ comparison_id: string; mode: string; documents: string[]; created_at: string }>
  > {
    return apiClient.get('/comparisons');
  },

  getComparison(id: string): Promise<ComparisonResult> {
    return apiClient.get<ComparisonResult>(`/comparisons/${id}`);
  },
};
