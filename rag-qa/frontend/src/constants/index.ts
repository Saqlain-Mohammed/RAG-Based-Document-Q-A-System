import type { IconName } from '@/components/ui';
import type { ComparisonType, DocumentSort, Intent, StudyKind } from '@/types';

/** Backend limits, mirrored so the UI can guide the user before a round trip. */
export const MAX_SELECTED_DOCUMENTS = 10;
export const MIN_COMPARISON_DOCUMENTS = 2;
export const MAX_COMPARISON_DOCUMENTS = 5;

export const ROUTES = {
  login: '/login',
  chat: '/chat',
} as const;

/** Old routed paths, kept only so bookmarks/links from before the mode-toggle redesign still land somewhere. */
export const LEGACY_MODE_ROUTES = ['/facts', '/timeline', '/compare', '/study'] as const;

export type Mode = 'chat' | 'facts' | 'timeline' | 'compare' | 'study';

/** The in-page mode toggle shown at the top of the workspace — Chat first and default. */
export const MODES: Array<{ id: Mode; label: string; icon: IconName }> = [
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'facts', label: 'Facts', icon: 'grid' },
  { id: 'timeline', label: 'Timeline', icon: 'calendar' },
  { id: 'compare', label: 'Compare', icon: 'scale' },
  { id: 'study', label: 'Study', icon: 'graduation' },
];

export const SORT_OPTIONS: Array<{ value: DocumentSort; label: string }> = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'size', label: 'Largest first' },
];

export const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ready', label: 'Ready' },
  { value: 'processing', label: 'Processing' },
  { value: 'failed', label: 'Failed' },
];

export const COMPARISON_TYPES: Array<{ value: ComparisonType; label: string; hint: string }> = [
  { value: 'general', label: 'General overview', hint: 'Key similarities, differences and contradictions.' },
  { value: 'differences', label: 'Differences only', hint: 'Just where the documents disagree or diverge.' },
  { value: 'similarities', label: 'Common ground', hint: 'Just what the documents agree on.' },
  { value: 'contradictions', label: 'Contradictions', hint: 'Direct conflicts that cannot both be true.' },
  { value: 'version', label: 'Version changes', hint: 'What changed in meaning between two versions.' },
  { value: 'gaps', label: 'Coverage gaps', hint: 'Topics one document covers and the others miss.' },
  { value: 'criteria', label: 'By criteria', hint: 'Compare only on the criteria you name.' },
];

export const STUDY_KINDS: Array<{ value: StudyKind; label: string; hint: string }> = [
  { value: 'mcq', label: 'Multiple choice', hint: 'Questions with four options and an explanation.' },
  { value: 'flashcards', label: 'Flashcards', hint: 'Question on the front, answer on the back.' },
  { value: 'short_answer', label: 'Short answer', hint: 'Write an answer and have it graded.' },
  { value: 'summary', label: 'Study notes', hint: 'Condensed notes with citations.' },
];

/**
 * Intents worth surfacing. `question_answer` is deliberately absent — it is the
 * default, so announcing it would be noise; the others change how the question
 * is answered and the user should be able to see that.
 */
export const INTENT_LABELS: Partial<Record<Intent, string>> = {
  summary: 'Summary mode',
  compare: 'Comparison mode',
  timeline: 'Timeline mode',
  structured_extraction: 'Extraction mode',
  study_generate: 'Study mode',
  study_grade: 'Grading mode',
};

export const STREAM_STAGE_LABELS: Record<string, { line: string; badge: string }> = {
  understanding: { line: 'Understanding your question…', badge: 'Working' },
  retrieving: { line: 'Searching your documents…', badge: 'Searching' },
  generating: { line: 'Generating answer…', badge: 'Generating' },
};

export const STORAGE_KEYS = {
  heatmap: 'rag-qa:heatmap',
  speech: 'rag-qa:speech',
} as const;
