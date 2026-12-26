/**
 * Domain types mirroring the FastAPI backend's response shapes.
 *
 * These are the single source of truth for the frontend. Services return these
 * types, hooks pass them to components, and components consume them — so a
 * change to a backend payload surfaces as a compile error at every affected
 * call site rather than as a runtime `undefined`.
 */

// ── Auth ─────────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
  display_name: string;
  privacy_mode: boolean;
}

export interface Credentials {
  email: string;
  password: string;
}

export type AuthMode = 'login' | 'register';

export interface PrivacyStatus {
  privacy_mode: boolean;
  provider: ProviderName | null;
  external_network_features_disabled: boolean;
}

// ── Providers ────────────────────────────────────────────────────────────────

export type ProviderName = 'openrouter' | 'ollama';

export interface OllamaHealth {
  reachable: boolean;
  model: string;
  model_installed: boolean;
  installed_models: string[];
}

export interface OpenRouterHealth {
  reachable: boolean;
  model: string;
  reason?: string;
}

export interface ProvidersHealth {
  configured_mode: string;
  ollama: OllamaHealth;
  openrouter: OpenRouterHealth;
}

// ── Documents ────────────────────────────────────────────────────────────────

export type DocumentStatus = 'uploading' | 'processing' | 'ready' | 'failed' | 'deleted';
export type ExtractedVia = 'text' | 'ocr' | 'mixed' | 'none' | '';
export type DocTypeSource = 'auto' | 'user';

export type DocumentType =
  | 'resume'
  | 'job_description'
  | 'research_paper'
  | 'invoice'
  | 'agreement_or_policy'
  | 'notice_or_circular'
  | 'study_material'
  | 'report'
  | 'unknown';

export interface DocumentTypeOption {
  value: DocumentType;
  label: string;
}

export interface Doc {
  doc_id: string;
  name: string;
  original_name: string;
  size_bytes: number;
  page_count: number;
  chunk_count: number;
  index_state: 'queued' | 'complete' | 'failed';
  indexed_count: number;
  similar_to?: string | null;
  extracted_via: ExtractedVia;
  status: DocumentStatus;
  error_message: string;
  doc_type: DocumentType;
  doc_type_confidence: number;
  doc_type_source: DocTypeSource;
  created_at: string;
}

export type DuplicateLevel = 'exact' | 'near' | 'semantic';
export type DuplicateAction = 'open_existing' | 'compare' | 'keep_both';

export interface DuplicateInfo {
  doc_id: string;
  name: string;
  level: DuplicateLevel;
  similarity: number;
  message: string;
  actions: DuplicateAction[];
}

export interface UploadResult extends Doc {
  duplicate_of?: DuplicateInfo;
}

export type DocumentSort = 'newest' | 'oldest' | 'name' | 'size';

export interface DocumentQuery {
  query?: string;
  type?: string;
  status?: string;
  sort?: DocumentSort;
  page?: number;
  page_size?: number;
}

export interface DocumentPage {
  documents: Doc[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

export interface Facet {
  value: string;
  count: number;
}

export interface DocumentFacets {
  types: Facet[];
  statuses: Facet[];
}

// ── Retrieval & answers ──────────────────────────────────────────────────────

export type RetrievalKind = 'similarity' | 'coverage' | 'keyword' | 'hybrid';
export type Grounding = 'supported' | 'partial' | 'conflicting' | 'not_found' | '';

export interface Source {
  marker: number;
  chunk_id: string;
  doc_id: string;
  document_id?: string;
  doc_name: string;
  page_number: number;
  text: string;
  score: number;
  retrieval?: RetrievalKind;
}

export interface Citation {
  document_id: string;
  doc_id: string;
  doc_name?: string;
  page_number: number;
  chunk_id: string;
}

export type Intent =
  | 'question_answer'
  | 'summary'
  | 'compare'
  | 'structured_extraction'
  | 'timeline'
  | 'study_generate'
  | 'study_grade'
  | 'unknown';

export interface AnswerResult {
  answer: string;
  sources: Source[];
  grounding: Grounding;
  intent?: Intent;
  intent_source?: string;
  rewritten_query?: string;
  code?: string;
  provider: ProviderName | null;
  model: string | null;
  provenance?: string;
  usage?: { input_tokens: number; output_tokens: number } | null;
  message_id?: string;
  conversation_id?: string;
}

// ── Conversations ────────────────────────────────────────────────────────────

export type ConversationMode = 'document_qa' | 'compare' | 'study';
export type MessageStatus = 'complete' | 'streaming' | 'interrupted' | 'failed';
export type MessageRole = 'user' | 'assistant';

export interface ConversationDocument {
  doc_id: string;
  name: string;
  status: DocumentStatus;
  available: boolean;
}

export interface Conversation {
  conversation_id: string;
  title: string;
  mode: ConversationMode;
  created_at: string;
  updated_at: string;
  documents: ConversationDocument[];
}

export interface ConversationSummary {
  conversation_id: string;
  title: string;
  mode: ConversationMode;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface Message {
  message_id: string;
  role: MessageRole;
  content: string;
  status: MessageStatus;
  created_at: string;
  intent?: Intent;
  grounding?: Grounding;
  provider?: ProviderName | '';
  model?: string;
  provenance?: string;
  error_message?: string;
  sources?: Source[];
}

/** A message being streamed, before it is persisted and re-fetched. */
export interface PendingMessage {
  localId: string;
  role: MessageRole;
  content: string;
  status: MessageStatus | 'pending';
  sources?: Source[];
  provenance?: string;
  messageId?: string;
  error?: string;
}

export type StreamStage = 'understanding' | 'retrieving' | 'generating';

// ── Evidence & heatmap ───────────────────────────────────────────────────────

export type HighlightPrecision = 'text' | 'approximate';

export interface PageEvidenceChunk {
  chunk_id: string;
  chunk_index: number;
  text: string;
  cited: boolean;
  score: number;
  marker: number | null;
}

export interface PageEvidence {
  doc_id: string;
  page_number: number;
  highlight_precision: HighlightPrecision;
  chunks: PageEvidenceChunk[];
}

export interface HeatmapPage {
  page_number: number;
  score: number;
  intensity: number;
}

export interface Heatmap {
  doc_id: string;
  page_count: number;
  highlight_precision: HighlightPrecision;
  pages: HeatmapPage[];
}

// ── Structured extraction ────────────────────────────────────────────────────

export type FieldStatus = 'found' | 'not_found' | 'uncertain';

export interface ExtractionField {
  field: string;
  label: string;
  value: string;
  value_iso?: string | null;
  user_value?: string | null;
  effective_value?: string;
  edited?: boolean;
  status: FieldStatus;
  confidence: number;
  citations: Array<Pick<Citation, 'chunk_id' | 'page_number'> & Partial<Citation>>;
}

export interface ExtractionResult {
  schema: string | null;
  document_type?: DocumentType;
  fields: ExtractionField[];
}

// ── Timeline ─────────────────────────────────────────────────────────────────

export type TimelineStatus = 'dated' | 'relative' | 'ambiguous';

export interface TimelineEvent {
  date: string;
  date_text: string;
  title: string;
  description: string;
  status: TimelineStatus;
  citations: Citation[];
}

export interface TimelineResult {
  doc_id: string;
  dated: TimelineEvent[];
  undated: TimelineEvent[];
}

// ── Comparison ───────────────────────────────────────────────────────────────

export type ComparisonType =
  | 'general'
  | 'differences'
  | 'similarities'
  | 'contradictions'
  | 'version'
  | 'gaps'
  | 'criteria';
export type ComparisonStatus = 'same' | 'different' | 'only_in_one';

export interface ComparisonValue {
  document_id: string;
  doc_name: string;
  value: string;
  found: boolean;
  citations: Citation[];
}

export interface ComparisonItem {
  topic: string;
  status: ComparisonStatus;
  document_values: ComparisonValue[];
}

export interface ComparisonResult {
  comparison_id?: string;
  summary: string;
  items: ComparisonItem[];
  documents: Array<{ document_id: string; name: string }>;
  comparison_type: ComparisonType;
  criteria: string[];
  provider: ProviderName | null;
  provenance: string | null;
}

// ── Study ────────────────────────────────────────────────────────────────────

export type StudyKind = 'summary' | 'flashcards' | 'mcq' | 'short_answer';

export interface Flashcard {
  front: string;
  back: string;
  citations: Citation[];
}

export interface McqItem {
  question: string;
  options: string[];
  correct_option_index: number;
  explanation: string;
  citations: Citation[];
}

export interface ShortAnswerItem {
  question: string;
  model_answer: string;
  key_points: string[];
  citations: Citation[];
}

export type StudyItem = Flashcard | McqItem | ShortAnswerItem;

export interface StudySet {
  study_set_id: string;
  kind: StudyKind;
  items?: StudyItem[];
  markdown?: string;
  sources?: Source[];
  provenance?: string | null;
  topic?: string;
  created_at?: string;
  error?: string;
}

export interface StudySetSummary {
  study_set_id: string;
  kind: StudyKind;
  topic: string;
  created_at: string;
}

export type GradeVerdict = 'correct' | 'partial' | 'incorrect';

export interface ShortAnswerGrade {
  score: number;
  verdict: GradeVerdict;
  feedback: string;
  missing: string[];
  model_answer: string;
  citations: Citation[];
}

export interface McqGrade {
  correct: boolean;
  correct_option_index: number;
  explanation: string;
  citations: Citation[];
}

export interface WeakTopic {
  topic: string;
  attempts: number;
  average_score: number;
}

export interface StudyProgress {
  attempts: number;
  average_score: number | null;
  weak_topics: WeakTopic[];
}

// ── Errors ───────────────────────────────────────────────────────────────────

/** Stable machine-readable codes from the backend (spec §7.3). */
export type ErrorCode =
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'DOCUMENT_NOT_FOUND'
  | 'DOCUMENT_NOT_READY'
  | 'DOCUMENT_LIMIT_EXCEEDED'
  | 'EMPTY_DOCUMENT_TEXT'
  | 'OCR_UNAVAILABLE'
  | 'OLLAMA_UNAVAILABLE'
  | 'LOCAL_MODEL_MISSING'
  | 'OPENROUTER_UNAVAILABLE'
  | 'NO_PROVIDER_AVAILABLE'
  | 'RATE_LIMITED'
  | 'NO_RELEVANT_EVIDENCE'
  | 'CONVERSATION_NOT_FOUND'
  | 'GENERATION_NOT_FOUND'
  | 'STUDY_SET_NOT_FOUND'
  | 'COMPARISON_NOT_FOUND'
  | 'COMPARISON_DOCUMENT_COUNT'
  | 'INVALID_STUDY_KIND'
  | 'PROCESSING_FAILED'
  | 'REQUEST_FAILED'
  | 'NETWORK_ERROR';

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; [key: string]: unknown };
}

export type ToastVariant = 'success' | 'error' | 'info';

export interface Toast {
  id: string;
  message: string;
  variant: ToastVariant;
}
