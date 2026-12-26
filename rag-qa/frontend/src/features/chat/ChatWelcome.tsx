import { Icon, Button } from '@/components/ui';
import { UploadZone, useDocumentUpload } from '@/features/documents';
import { useWorkspace, useMode } from '@/hooks';
import { pluralize } from '@/lib/format';
import './ChatWelcome.css';

const INTRO = {
  chat: ['Ask about your documents', 'Get answers with page references from your PDFs and photos.'],
  facts: ['Extract key facts', 'Choose one document to find, review and export its details.'],
  timeline: ['Build a timeline', 'Choose one document to see dates, deadlines and events in order.'],
  compare: ['Compare documents', 'Start with one file, then add up to four more to find similarities and differences.'],
  study: ['Study your documents', 'Create flashcards, practice questions and notes from your files.'],
};

export function ChatWelcome({ onBrowse, onAsk }: {
  onBrowse: () => void;
  onAsk?: (question: string) => void;
}) {
  const { mode } = useMode();
  const { documentsById, selectedDocs, selectOnly, error } = useWorkspace();
  const { uploading, uploadAndSelect, filename } = useDocumentUpload();
  const [title, description] = INTRO[mode];
  const recent = [...documentsById.values()]
    .filter(doc => doc.status === 'ready')
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, 3);

  if (selectedDocs.length > 1 && onAsk) {
    return (
      <div className="chat-welcome">
        <section className="chat-welcome__inner">
          <Icon name="scale" size={32} className="chat-welcome__mark" />
          <h2>Ask across {selectedDocs.length} documents</h2>
          <p>Choose a question to send, or write your own below.</p>
          <div className="chat-welcome__list">
            {['What are the main points of each document?', 'Where do the documents agree?', 'What are the most important differences?'].map(q => (
              <button key={q} type="button" onClick={() => onAsk(q)}>
                <Icon name="chat" size={17} /><span>{q}</span><Icon name="send" size={16} />
              </button>
            ))}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="chat-welcome">
      <section className="chat-welcome__inner">
        <h2>{title}</h2>
        <p>{description}</p>
        <UploadZone featured uploading={uploading} filename={filename} onUpload={uploadAndSelect} />
        {recent.length || error ? (
          <>
            <div className="chat-welcome__head">
              <h3>{recent.length ? 'Recent documents' : 'Saved documents'}</h3>
              <Button variant="ghost" onClick={onBrowse} disabled={Boolean(uploading)}>
                Browse library <Icon name="chevron-right" size={15} />
              </Button>
            </div>
            <div className="chat-welcome__list">
              {recent.map(doc => (
                <button key={doc.doc_id} type="button" onClick={() => selectOnly([doc.doc_id])}
                  disabled={Boolean(uploading)} title={doc.name}>
                  <Icon name="document" size={18} />
                  <span>{doc.name}</span>
                  <small>{pluralize(doc.page_count, 'page')}</small>
                  <Icon name="chevron-right" size={16} />
                </button>
              ))}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
