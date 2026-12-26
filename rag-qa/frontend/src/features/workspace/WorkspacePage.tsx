import { useEffect, useState } from 'react';
import { Button, Icon } from '@/components/ui';
import { PdfViewer } from '@/components/common';
import { useDocumentViewer, useMode, useWorkspace } from '@/hooks';
import { DocumentPicker } from '@/features/documents';
import { ChatPage } from '@/features/chat';
import { ChatWelcome } from '@/features/chat/ChatWelcome';
import { FactsPage } from '@/features/facts';
import { TimelinePage } from '@/features/timeline';
import { ComparePage } from '@/features/compare';
import { StudyPage } from '@/features/study';
import { MODES } from '@/constants';
import { joinClasses, pluralize } from '@/lib/format';
import type { ViewerLayout } from '@/hooks';
import './WorkspacePage.css';

const LAYOUTS: Array<{ id: ViewerLayout; label: string; icon: 'view-content' | 'view-split' | 'view-document' }> = [
  { id: 'content', label: 'Content only', icon: 'view-content' },
  { id: 'split', label: 'Half content, half document', icon: 'view-split' },
  { id: 'document', label: 'Full document', icon: 'view-document' },
];

/**
 * The single authenticated workspace: a mode toggle above whichever panel is
 * active. Facts/Timeline/Compare/Study used to be separate routes reached via
 * a sidebar nav; they are now in-page modes so switching between "ask a
 * question" and "extract facts" never leaves the chat section or loses the
 * sidebar's document/chat selection.
 *
 * Two things live here rather than inside a mode, because all five share them:
 *
 * - The document bar. Which documents a mode acts on is the same question in
 *   Chat, Facts, Timeline, Compare and Study, so it is asked once, here.
 * - The source panel and its layout control. Citations are not a chat-only
 *   feature — Timeline events and Study questions carry the same page
 *   citations, and a citation that silently did nothing outside Chat was
 *   exactly the "evidence doesn't work" defect this replaced.
 */
export function WorkspacePage() {
  const { mode, setMode } = useMode();
  const viewer = useDocumentViewer();
  const { documentsById, selectedDocs, clearSelection } = useWorkspace();
  const [picking, setPicking] = useState(false);

  const target = viewer.target;
  const firstDoc = selectedDocs[0];

  // The layout control can be used to open a document, not just resize one
  // that a citation already opened — so a layout that shows a document with
  // none chosen falls back to the first selected one.
  useEffect(() => {
    if (viewer.layout === 'content' || target || !firstDoc) return;
    viewer.open({ docId: firstDoc.doc_id, docName: firstDoc.name, page: 1 });
  }, [viewer, target, firstDoc]);

  useEffect(() => {
    if (target && !selectedDocs.some(doc => doc.doc_id === target.docId)) viewer.close();
  }, [selectedDocs, target, viewer]);

  const docName = target
    ? target.docName ?? documentsById.get(target.docId)?.name ?? 'Source document'
    : '';

  const showDocument = viewer.layout !== 'content' && Boolean(target);
  const showContent = viewer.layout !== 'document' || !target;
  const showSetup = !firstDoc && mode !== 'chat';
  const browse = () => setPicking(true);

  function chooseLayout(next: ViewerLayout) {
    // Nothing to show a document *of* — say so instead of switching to an
    // empty panel the user then has to switch back out of.
    if (next !== 'content' && !target && !firstDoc) return;
    viewer.setLayout(next);
  }

  return (
    <div className="workspace">
      <div className="workspace__toggle" role="group" aria-label="Workspace mode">
        {MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={mode === item.id}
            className={joinClasses('workspace__toggle-btn', mode === item.id && 'is-active')}
            onClick={() => {
              if (!showContent) viewer.close();
              setMode(item.id);
            }}
          >
            <Icon name={item.icon} size={15} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {firstDoc || target ? (
        <div className="workspace__bar">
          <Button
            variant="secondary"
            size="sm"
            icon={<Icon name="plus" size={14} />}
            onClick={browse}
          >
            Add documents
          </Button>

          <span className="workspace__docs" title={selectedDocs.map((d) => d.name).join(', ')}>
            <Icon name="document" size={15} />
            {selectedDocs.length > 1 && <strong>{pluralize(selectedDocs.length, 'document')}</strong>}
            <span className="workspace__docs-names">{selectedDocs.map(d => d.name).join(', ')}</span>
          </span>

          {selectedDocs.length > 0 ? (
            <Button variant="ghost" size="sm" title="Clear selection and start a new chat" onClick={() => {
              viewer.close();
              clearSelection();
            }}>
              Clear
            </Button>
          ) : null}

          <div className="workspace__layout" role="group" aria-label="Panel layout">
            {LAYOUTS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={joinClasses(
                  'workspace__layout-btn',
                  viewer.layout === item.id && 'is-active',
                )}
                aria-pressed={viewer.layout === item.id}
                title={
                  item.id !== 'content' && !target && !firstDoc
                    ? 'Add a document to read it here'
                    : item.label
                }
                aria-label={item.label}
                disabled={item.id !== 'content' && !target && !firstDoc}
                onClick={() => chooseLayout(item.id)}
              >
                <Icon name={item.icon} size={15} />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className={joinClasses('workspace__body', showDocument && showContent && 'is-split')}>
        {/* All five stay mounted: a half-typed question, an extraction result
            and a generated quiz should all still be there after a look at
            another mode. */}
        <div className="workspace__content" hidden={!showContent || mode !== 'chat'}>
          <ChatPage onBrowse={browse} />
        </div>
        {showContent && showSetup && <ChatWelcome onBrowse={browse} />}
        <div className="workspace__content" hidden={!showContent || showSetup || mode !== 'facts'}>
          <FactsPage />
        </div>
        <div className="workspace__content" hidden={!showContent || showSetup || mode !== 'timeline'}>
          <TimelinePage key={firstDoc?.doc_id} />
        </div>
        <div className="workspace__content" hidden={!showContent || showSetup || mode !== 'compare'}>
          <ComparePage key={selectedDocs.map(doc => doc.doc_id).join(',')} />
        </div>
        <div className="workspace__content" hidden={!showContent || showSetup || mode !== 'study'}>
          <StudyPage key={selectedDocs.map(doc => doc.doc_id).join(',')} />
        </div>

        {showDocument && target ? (
          <aside className="workspace__source" aria-label="Document">
            <div className="workspace__source-head">
              <span className="workspace__source-name" title={docName}>
                <Icon name="document" size={13} />
                {docName} · p.{target.page}
              </span>
              <Button
                variant="icon"
                title="Close document"
                aria-label="Close document"
                onClick={viewer.close}
              >
                <Icon name="close" size={15} />
              </Button>
            </div>
            <PdfViewer docId={target.docId} page={target.page} />
          </aside>
        ) : null}
      </div>

      <DocumentPicker open={picking} onClose={() => setPicking(false)} />
    </div>
  );
}
