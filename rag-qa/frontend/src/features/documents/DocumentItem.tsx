import { memo } from 'react';
import { Icon, Menu, MenuDivider, MenuItem } from '@/components/ui';
import { formatBytes, joinClasses, pluralize } from '@/lib/format';
import { documentsService } from '@/services';
import type { Doc, DocumentTypeOption } from '@/types';
import './DocumentItem.css';

export interface DocumentItemProps {
  doc: Doc;
  selected: boolean;
  documentTypes: DocumentTypeOption[];
  onToggle: (docId: string, selected: boolean) => void;
  onRename: (doc: Doc) => void;
  onDelete: (doc: Doc) => void;
  onRetry: (doc: Doc) => void;
  onChangeType: (doc: Doc) => void;
}

/**
 * One row in the document library.
 *
 * Row actions sit behind a single overflow menu rather than five always-visible
 * icon buttons. In a 264px sidebar those buttons crowded the filename they were
 * meant to act on, and none of them is frequent enough to earn permanent space.
 *
 * Memoised because the library re-renders on every selection change and on
 * every keystroke in the search box.
 */
export const DocumentItem = memo(function DocumentItem({
  doc,
  selected,
  documentTypes,
  onToggle,
  onRename,
  onDelete,
  onRetry,
  onChangeType,
}: DocumentItemProps) {
  const isReady = doc.status === 'ready';
  const isFailed = doc.status === 'failed';

  const typeLabel =
    documentTypes.find((option) => option.value === doc.doc_type)?.label ?? 'Unknown';

  const typeTitle =
    doc.doc_type_source === 'user'
      ? 'You set this type. Automatic classification will not change it.'
      : doc.doc_type !== 'unknown'
        ? `Detected automatically (${Math.round(doc.doc_type_confidence * 100)}% confidence). Use the menu to change it.`
        : 'Type could not be determined confidently. Use the menu to set it.';

  return (
    <li className={joinClasses('doc-item', selected && 'is-selected', isFailed && 'is-failed')}>
      <input
        type="checkbox"
        className="doc-item__checkbox"
        checked={selected}
        disabled={!isReady}
        onChange={(event) => onToggle(doc.doc_id, event.target.checked)}
        aria-label={`Select ${doc.name}`}
      />

      <button
        type="button"
        className="doc-item__body"
        aria-pressed={selected}
        onClick={() => isReady && onToggle(doc.doc_id, !selected)}
        disabled={!isReady}
      >
        <span className="doc-item__name" title={doc.name}>
          {doc.name}
        </span>

        <span className={joinClasses('doc-item__meta', isFailed && 'is-error')}>
          {isFailed ? (
            <>
              <Icon name="warning" size={11} />
              {doc.error_message || 'Processing failed'}
            </>
          ) : !isReady ? (
            <>
              <span className="doc-item__dot doc-item__dot--processing" />
              {doc.status}…
            </>
          ) : (
            <>
              {pluralize(doc.page_count, 'page')}
              <span className="doc-item__sep">·</span>
              {doc.doc_type === 'unknown' ? formatBytes(doc.size_bytes) : <span title={typeTitle}>{typeLabel}</span>}
              {doc.extracted_via === 'ocr' ? (
                <>
                  <span className="doc-item__sep">·</span>OCR
                </>
              ) : null}
            </>
          )}
        </span>
        {isReady && doc.index_state === 'queued' && (
          <span className="doc-item__index" title="Ask now using text search. Semantic search starts automatically.">
            Ask now · Indexing {doc.indexed_count}/{doc.chunk_count}
          </span>
        )}
        {isReady && doc.index_state === 'failed' && <span className="doc-item__meta">Text search only</span>}
        {doc.similar_to && <span className="doc-item__name" title={doc.similar_to}>Similar to {doc.similar_to}</span>}
      </button>

      <Menu label={`Actions for ${doc.name}`} trigger={<Icon name="more" size={15} />}>
        {isFailed || doc.index_state === 'failed' ? (
          <MenuItem icon={<Icon name="refresh" size={15} />} onClick={() => onRetry(doc)}>
            {isFailed ? 'Retry processing' : 'Retry semantic indexing'}
          </MenuItem>
        ) : null}
        <MenuItem icon={<Icon name="pencil" size={15} />} onClick={() => onRename(doc)}>
          Rename
        </MenuItem>
        {isReady ? (
          <MenuItem icon={<Icon name="grid" size={15} />} onClick={() => onChangeType(doc)}>
            Change type
          </MenuItem>
        ) : null}
        <MenuItem
          icon={<Icon name="download" size={15} />}
          onClick={() => window.open(documentsService.fileUrl(doc.doc_id), '_blank', 'noopener')}
        >
          Download original
        </MenuItem>
        <MenuDivider />
        <MenuItem danger icon={<Icon name="trash" size={15} />} onClick={() => onDelete(doc)}>
          Delete
        </MenuItem>
      </Menu>
    </li>
  );
});
