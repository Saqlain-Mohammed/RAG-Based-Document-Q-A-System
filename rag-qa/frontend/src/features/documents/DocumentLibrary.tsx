import { useCallback, useState } from 'react';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useToast } from '@/hooks/useToast';
import { documentsService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { EmptyState, ErrorState, Icon, SearchBar, Select, Skeleton } from '@/components/ui';
import { SORT_OPTIONS, STATUS_OPTIONS } from '@/constants';
import { DocumentItem } from './DocumentItem';
import { UploadZone } from './UploadZone';
import { RenameDialog } from './RenameDialog';
import { DeleteDialog } from './DeleteDialog';
import { DocumentTypeDialog } from './DocumentTypeDialog';
import { DuplicateDialog } from './DuplicateDialog';
import { useDocumentUpload } from './useDocumentUpload';
import type { Doc, DocumentSort } from '@/types';
import './DocumentLibrary.css';

export interface DocumentLibraryProps {
  onCompareWith: (docIds: string[]) => void;
}

/**
 * The document library (F06): upload, search, filter, sort, and per-document
 * actions.
 *
 * Owns only dialog state. The document list and selection live in the workspace
 * context, since Chat, Facts, Timeline, Compare and Study all read them too.
 */
export function DocumentLibrary({ onCompareWith }: DocumentLibraryProps) {
  const { notify } = useToast();
  const {
    documents, total, loading, error, query, setQuery, refresh,
    documentTypes, isSelected, toggleSelection, selectOnly,
  } = useWorkspace();

  const { uploadAndSelect, uploading, duplicate, setDuplicate } = useDocumentUpload();
  const [showFilters, setShowFilters] = useState(false);
  const [renaming, setRenaming] = useState<Doc | null>(null);
  const [deleting, setDeleting] = useState<Doc | null>(null);
  const [typing, setTyping] = useState<Doc | null>(null);
  const handleRetry = useCallback(
    async (doc: Doc) => {
      notify('Reprocessing…', 'info');
      try {
        await documentsService.retry(doc.doc_id);
        await refresh();
        notify('Text search ready. Semantic indexing started.', 'success');
      } catch (err) {
        notify(errorMessage(err, 'Could not reprocess this document.'), 'error');
        await refresh();
      }
    },
    [notify, refresh],
  );

  const hasFilters = Boolean(query.query || query.status || query.type);

  return (
    <div className="library">
      <div className="library__controls">
        <UploadZone onUpload={uploadAndSelect} uploading={uploading} />

        {total > 0 || hasFilters ? (
          <div className="library__search">
            <SearchBar
              value={query.query ?? ''}
              onChange={(value) => setQuery({ query: value })}
              placeholder="Search documents"
            />
            <button
              type="button"
              className="library__filter-btn"
              title="Filter and sort"
              aria-label="Filter and sort"
              aria-expanded={showFilters}
              data-active={Boolean(query.status || query.sort !== 'newest')}
              onClick={() => setShowFilters(!showFilters)}
            >
              <Icon name="filters" size={18} />
            </button>
          </div>
        ) : null}
        {showFilters && (total > 0 || hasFilters) ? (
          <div className="library__filters">
            <Select
              aria-label="Filter by status"
              value={query.status ?? ''}
              options={STATUS_OPTIONS}
              onChange={(event) => setQuery({ status: event.target.value })}
            />
            <Select
              aria-label="Sort documents"
              value={query.sort ?? 'newest'}
              options={SORT_OPTIONS}
              onChange={(event) => setQuery({ sort: event.target.value as DocumentSort })}
            />
          </div>
        ) : null}
      </div>

      <div className="library__list">
        {loading && documents.length === 0 ? (
          <Skeleton rows={4} />
        ) : error ? (
          <ErrorState
            title="Could not load documents"
            description={error}
            action={{ label: 'Retry', onClick: () => void refresh() }}
          />
        ) : documents.length === 0 ? (
          <EmptyState
            icon={hasFilters ? 'search' : 'document'}
            title={hasFilters ? 'No matching documents' : 'No documents yet'}
            description={
              hasFilters
                ? 'Try a different search term or clear the filters.'
                : 'Your uploaded files will appear here.'
            }
            {...(hasFilters
              ? {
                  action: {
                    label: 'Clear filters',
                    onClick: () => setQuery({ query: '', status: '', type: '' }),
                  },
                }
              : {})}
          />
        ) : (
          <>
            <p className="library__count" aria-live="polite">
              {total} document{total === 1 ? '' : 's'}
            </p>
            <ul className="library__items">
              {documents.map((doc) => (
                <DocumentItem
                  key={doc.doc_id}
                  doc={doc}
                  selected={isSelected(doc.doc_id)}
                  documentTypes={documentTypes}
                  onToggle={toggleSelection}
                  onRename={setRenaming}
                  onDelete={setDeleting}
                  onRetry={handleRetry}
                  onChangeType={setTyping}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      <RenameDialog doc={renaming} onClose={() => setRenaming(null)} onDone={refresh} />
      <DeleteDialog doc={deleting} onClose={() => setDeleting(null)} onDone={refresh} />
      <DocumentTypeDialog
        doc={typing}
        documentTypes={documentTypes}
        onClose={() => setTyping(null)}
        onDone={refresh}
      />
      <DuplicateDialog
        duplicate={duplicate?.duplicate_of ? { newDocId: duplicate.doc_id, info: duplicate.duplicate_of } : null}
        onClose={() => setDuplicate(null)}
        onOpenExisting={(existingId) => selectOnly([existingId])}
        onCompare={onCompareWith}
      />
    </div>
  );
}
