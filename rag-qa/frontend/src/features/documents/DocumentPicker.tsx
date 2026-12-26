import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Modal, SearchBar, Spinner } from '@/components/ui';
import { useWorkspace } from '@/hooks';
import { documentsService } from '@/services';
import { MAX_SELECTED_DOCUMENTS } from '@/constants';
import { formatBytes, joinClasses, pluralize } from '@/lib/format';
import { UploadZone } from './UploadZone';
import { useDocumentUpload } from './useDocumentUpload';
import type { Doc } from '@/types';
import './DocumentPicker.css';

export interface DocumentPickerProps {
  open: boolean;
  onClose: () => void;
}

/**
 * "Add documents" — the one place to choose what a mode works on.
 *
 * Two routes to the same outcome, which is why they belong in one dialog:
 * tick documents already in the library, or upload a new one right here. An
 * upload goes through the shared workspace refresh, so it lands in the sidebar
 * library at the same moment it appears in this list.
 *
 * It loads its own unfiltered list rather than reading the workspace's
 * `documents`: that array is whatever the sidebar's search and status filters
 * currently match, and a picker that hides documents because of a filter set
 * elsewhere would look like the library had lost them.
 *
 * Applying the draft is deliberate rather than applying each tick
 * immediately — changing the document set mid-conversation starts a new chat,
 * so a stray click on a checkbox should not be able to discard a thread.
 */
export function DocumentPicker({ open, onClose }: DocumentPickerProps) {
  const { selectedIds, selectOnly, rememberDocuments } = useWorkspace();
  const { upload, uploading } = useDocumentUpload();

  const opening = useRef(0);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    const version = opening.current;
    setLoading(true);
    setFailed(false);
    try {
      const page = await documentsService.list({ sort: 'newest', page_size: 200 });
      if (opening.current === version) setDocuments(page.documents);
    } catch {
      if (opening.current === version) setFailed(true);
    } finally {
      if (opening.current === version) setLoading(false);
    }
  }, []);

  // Each opening starts from what is currently included, so the dialog shows
  // the real state rather than whatever was left from last time.
  useEffect(() => {
    if (!open) return;
    setDraft(selectedIds);
    setSearch('');
    void load();
    return () => { opening.current += 1; };
    // Re-syncing on every selectedIds change would fight the user's ticking.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return documents;
    return documents.filter((doc) => doc.name.toLowerCase().includes(term));
  }, [documents, search]);

  const draftDocs = useMemo(
    () => draft.map((id) => documents.find((d) => d.doc_id === id)).filter((d): d is Doc => Boolean(d)),
    [draft, documents],
  );

  const atCap = draft.length >= MAX_SELECTED_DOCUMENTS;

  function toggle(doc: Doc) {
    setDraft((current) => {
      if (current.includes(doc.doc_id)) return current.filter((id) => id !== doc.doc_id);
      if (current.length >= MAX_SELECTED_DOCUMENTS) return current;
      return [...current, doc.doc_id];
    });
  }

  async function handleUpload(file: File) {
    const version = opening.current;
    const result = await upload(file);
    if (!result || opening.current !== version) return;
    setSearch('');
    setDocuments(current => [result, ...current.filter(d => d.doc_id !== result.doc_id)]);
    if (selectedIds.length === 0 && draft.length === 0) {
      selectOnly([result.doc_id]);
      onClose();
      return;
    }
    // Tick it straight away — uploading a file here means you want to use it.
    setDraft((current) =>
      current.includes(result.doc_id) || current.length >= MAX_SELECTED_DOCUMENTS
        ? current
        : [...current, result.doc_id],
    );
  }

  function apply() {
    rememberDocuments(draftDocs);
    selectOnly(draft);
    onClose();
  }

  const unchanged = draft.length === selectedIds.length && draft.every(id => selectedIds.includes(id));

  return (
    <Modal
      open={open}
      title="Add documents"
      description={selectedIds.length ? 'Changing the selection starts a new chat. Previous chats stay in Chats.' : 'Choose saved files or upload a new one.'}
      confirmLabel={draft.length ? `Use ${pluralize(draft.length, 'document')}` : 'Clear selection'}
      confirmDisabled={unchanged || Boolean(uploading)}
      onConfirm={apply}
      onClose={onClose}
    >
      <div className="doc-picker">
        <UploadZone onUpload={handleUpload} uploading={uploading} />

        <SearchBar value={search} onChange={setSearch} placeholder="Search your documents…" />

        {loading && documents.length === 0 ? (
          <div className="doc-picker__loading">
            <Spinner size="sm" label="Loading your documents…" />
          </div>
        ) : failed ? (
          <Button onClick={() => void load()}>Could not load documents. Retry</Button>
        ) : documents.length === 0 ? (
          <p className="doc-picker__empty">No documents yet — upload one above to get started.</p>
        ) : visible.length === 0 ? (
          <p className="doc-picker__empty">No documents match “{search}”.</p>
        ) : (
          <ul className="doc-picker__list">
            {visible.map((doc) => {
              const checked = draft.includes(doc.doc_id);
              const ready = doc.status === 'ready';
              // A document still processing (or failed) cannot be searched, so
              // offering it here would only produce an error later.
              const disabled = Boolean(uploading) || (!checked && (!ready || atCap));

              return (
                <li key={doc.doc_id}>
                  <label
                    className={joinClasses(
                      'doc-picker__row',
                      checked && 'is-checked',
                      disabled && 'is-disabled',
                    )}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Include ${doc.name}`}
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggle(doc)}
                    />
                    <span className="doc-picker__info">
                      <span className="doc-picker__name" title={doc.name}>
                        {doc.name}
                      </span>
                      <span className="doc-picker__meta">
                        {doc.page_count > 0 ? `${pluralize(doc.page_count, 'page')} · ` : ''}
                        {formatBytes(doc.size_bytes)}
                      </span>
                    </span>
                    {!ready ? (
                      <Badge tone={doc.status === 'failed' ? 'danger' : 'warning'}>{doc.status}</Badge>
                    ) : null}
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        <p className="doc-picker__count" aria-live="polite">
          {draft.length === 0
            ? 'Nothing selected yet.'
            : `${pluralize(draft.length, 'document')} selected`}
          {atCap ? ` — that is the maximum of ${MAX_SELECTED_DOCUMENTS}.` : ''}
        </p>
      </div>
    </Modal>
  );
}
