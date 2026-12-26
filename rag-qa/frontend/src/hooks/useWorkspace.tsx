import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { documentsService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { useToast } from './useToast';
import { MAX_SELECTED_DOCUMENTS } from '@/constants';
import type { Doc, DocumentQuery, DocumentTypeOption } from '@/types';

/**
 * Shared workspace state: the document library and the current selection.
 *
 * This is context rather than local state because the selection is genuinely
 * cross-cutting — the sidebar sets it, and Chat, Facts, Timeline, Compare and
 * Study all read it. It is deliberately *not* a global store library: there is
 * one such concern in this app, and Context covers it without adding Redux.
 */
interface WorkspaceContextValue {
  documents: Doc[];
  documentsById: Map<string, Doc>;
  total: number;
  loading: boolean;
  error: string | null;
  query: DocumentQuery;
  setQuery: (next: Partial<DocumentQuery>) => void;
  refresh: () => Promise<void>;

  documentTypes: DocumentTypeOption[];
  rememberDocuments: (docs: Doc[]) => void;

  selectedIds: string[];
  selectedDocs: Doc[];
  isSelected: (docId: string) => boolean;
  toggleSelection: (docId: string, selected?: boolean) => void;
  selectOnly: (docIds: string[]) => void;
  clearSelection: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { notify } = useToast();
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [documentTypes, setDocumentTypes] = useState<DocumentTypeOption[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [query, setQueryState] = useState<DocumentQuery>({
    query: '',
    status: '',
    type: '',
    sort: 'newest',
  });

  const latestQuery = useRef(query);
  const requestNumber = useRef(0);
  const refresh = useCallback(async () => {
    const number = ++requestNumber.current;
    setLoading(true);
    try {
      const page = await documentsService.list(latestQuery.current);
      if (number !== requestNumber.current) return;
      setDocuments(page.documents);
      setTotal(page.total);
      setError(null);
    } catch (err) {
      if (number === requestNumber.current) setError(errorMessage(err, 'Could not load your documents.'));
    } finally {
      if (number === requestNumber.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    latestQuery.current = query;
    void refresh();
  }, [query, refresh]);

  useEffect(() => {
    if (loading || !documents.some(doc => doc.index_state === 'queued' || doc.status === 'processing')) return;
    const timer = window.setTimeout(() => void refresh(), 2500);
    return () => window.clearTimeout(timer);
  }, [documents, loading, refresh]);

  useEffect(() => {
    documentsService
      .types()
      .then((r) => setDocumentTypes(r.types))
      .catch(() => setDocumentTypes([]));
  }, []);

  const loadedById = useMemo(
    () => new Map(documents.map((doc) => [doc.doc_id, doc])),
    [documents],
  );

  // True only when `documents` really is the whole library. It is normally a
  // *filtered, paged* result, and treating a subset as the full picture is
  // what made the two bugs below possible.
  const libraryIsComplete =
    !loading && !error && !query.query && !query.status && !query.type && documents.length >= total;

  /**
   * Every document seen so far, not just the ones matching the current filter.
   *
   * Selection outlives the sidebar's search box: a document stays selected —
   * and stays resolvable to its name, size and status — while the user types a
   * query that happens to exclude it. Resolving `selectedDocs` against the
   * filtered page instead made a selected document vanish from Compare, Facts
   * and Study the moment the sidebar was filtered.
   */
  const [documentsById, setDocumentsById] = useState<Map<string, Doc>>(new Map());

  // A picker selection or upload can be outside the filtered sidebar page.
  const rememberDocuments = useCallback((docs: Doc[]) => {
    setDocumentsById((current) => {
      const next = new Map(current);
      for (const doc of docs) next.set(doc.doc_id, doc);
      return next;
    });
  }, []);

  useEffect(() => {
    // A complete load is authoritative — it also tells us what was *deleted*.
    if (libraryIsComplete) {
      setDocumentsById(loadedById);
      return;
    }
    setDocumentsById((current) => {
      let changed = false;
      const merged = new Map(current);
      for (const [id, doc] of loadedById) {
        if (merged.get(id) !== doc) {
          merged.set(id, doc);
          changed = true;
        }
      }
      return changed ? merged : current;
    });
  }, [loadedById, libraryIsComplete]);

  // A document can disappear (deleted here or elsewhere) while still selected.
  // Pruning keeps the selection honest, but only against a complete load —
  // pruning against a filtered page changed the selection out from under an
  // open conversation, which Chat reads as "the user picked different
  // documents" and answers by starting a new chat, discarding the history the
  // user had just opened.
  useEffect(() => {
    if (!libraryIsComplete) return;
    setSelectedIds((current) => {
      const pruned = current.filter((id) => loadedById.has(id));
      return pruned.length === current.length ? current : pruned;
    });
  }, [loadedById, libraryIsComplete]);

  const setQuery = useCallback((next: Partial<DocumentQuery>) => {
    setQueryState((current) => ({ ...current, ...next }));
  }, []);

  const toggleSelection = useCallback(
    (docId: string, selected?: boolean) => {
      setSelectedIds((current) => {
        const isOn = current.includes(docId);
        const shouldSelect = selected ?? !isOn;
        if (shouldSelect === isOn) return current;
        if (!shouldSelect) return current.filter((id) => id !== docId);
        if (current.length >= MAX_SELECTED_DOCUMENTS) {
          notify(`You can select at most ${MAX_SELECTED_DOCUMENTS} documents.`, 'info');
          return current;
        }
        return [...current, docId];
      });
    },
    [notify],
  );

  const selectOnly = useCallback((docIds: string[]) => {
    setSelectedIds(docIds.slice(0, MAX_SELECTED_DOCUMENTS));
  }, []);

  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const isSelected = useCallback((docId: string) => selectedIds.includes(docId), [selectedIds]);

  const selectedDocs = useMemo(
    () => selectedIds.map((id) => documentsById.get(id)).filter((d): d is Doc => Boolean(d)),
    [selectedIds, documentsById],
  );

  const value = useMemo(
    () => ({
      documents,
      documentsById,
      total,
      loading,
      error,
      query,
      setQuery,
      refresh,
      documentTypes,
      rememberDocuments,
      selectedIds,
      selectedDocs,
      isSelected,
      toggleSelection,
      selectOnly,
      clearSelection,
    }),
    [
      documents, documentsById, total, loading, error, query, setQuery, refresh,
      documentTypes, rememberDocuments, selectedIds, selectedDocs, isSelected, toggleSelection,
      selectOnly, clearSelection,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace must be used inside <WorkspaceProvider>');
  return context;
}
