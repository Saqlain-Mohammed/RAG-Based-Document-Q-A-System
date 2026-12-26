import { useCallback, useEffect, useRef, useState } from 'react';
import {
  useAskStream,
  useConversations,
  useDocumentViewer,
  useLocalStorage,
  useToast,
  useWorkspace,
} from '@/hooks';
import { STORAGE_KEYS } from '@/constants';
import { DocumentPreview } from '@/features/documents';
import { MessageList } from './MessageList';
import { ChatComposer } from './ChatComposer';
import { ChatWelcome } from './ChatWelcome';
import './ChatPage.css';

/**
 * The conversation view.
 *
 * Three states, in priority order: an active or in-flight conversation, a
 * single selected document (preview + starter questions), or nothing selected
 * (welcome). The composer appears once a document is selected.
 *
 * Clicking a citation or evidence-heatmap bar opens the cited page beside this
 * transcript rather than replacing it — the point of a citation is to check it
 * against the answer that made it. That source panel is owned by
 * `WorkspacePage`, since the same citations appear in Timeline and Study too.
 *
 * The sidebar this page used to render now lives in the layout, so switching to
 * Facts or Timeline no longer tears down the document list.
 */
export function ChatPage({ onBrowse }: { onBrowse: () => void }) {
  const { notify } = useToast();
  const { selectedDocs, selectedIds } = useWorkspace();
  const conversations = useConversations();
  const stream = useAskStream();
  const viewer = useDocumentViewer();
  const [question, setQuestion] = useState('');
  const [sentQuestion, setSentQuestion] = useState('');
  const [heatmapEnabled] = useLocalStorage(STORAGE_KEYS.heatmap, true);

  // Order-independent, so re-ticking the same documents in a different order
  // does not read as "the user chose a different set".
  const selectionKey = [...selectedIds].sort().join(',');

  /**
   * The selection the open conversation belongs to.
   *
   * Opening a chat restores its documents, which changes the selection — and
   * the guard below reads a changed selection as a reason to start a new chat.
   * Recording the selection at the moment a conversation becomes active is
   * what separates "the restore changed it" from "the user changed it", so
   * clicking a chat in the sidebar resumes its history instead of clearing it.
   */
  const conversationSelection = useRef<string | null>(null);

  useEffect(() => {
    conversationSelection.current = conversations.activeId ? selectionKey : null;
    // Runs before the selection effect below in the same commit, so a restore
    // records its own selection rather than tripping the guard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations.activeId]);

  // Note: the source panel is deliberately *not* closed when the conversation
  // changes. It used to be, back when a citation click was the only way to
  // open it; now that the layout control opens documents on purpose, closing
  // it would yank away a document the user had chosen to keep reading.

  // Changing the document set mid-conversation would leave earlier citations
  // pointing at documents no longer in scope, so a new selection starts a new
  // chat rather than silently continuing the old one.
  useEffect(() => {
    if (!conversations.activeId) return;
    if (conversationSelection.current === null) {
      conversationSelection.current = selectionKey;
      return;
    }
    if (conversationSelection.current !== selectionKey) {
      conversations.startNew();
      conversationSelection.current = null;
    }
    // Reacting to conversation identity too would reset a chat the moment it
    // opened; only the selection should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey]);

  const submit = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || selectedIds.length === 0 || sentQuestion) return;
      setSentQuestion(trimmed);
      if (text === question) setQuestion('');

      // The first question of a new chat has no conversation yet — the backend
      // creates one mid-stream and reports it through `onConversationId`.
      // Reading `conversations.activeId` in `onSettled` instead would read the
      // value captured when this callback was built, which for a new chat is
      // null: the messages were then never loaded, and the transcript stayed
      // blank until the user reopened the chat from the sidebar.
      let conversationId = conversations.activeId;

      await stream.ask({
        question: trimmed,
        documentIds: selectedIds,
        conversationId,
        onConversationId: (id) => {
          conversationId = id;
          void conversations.adopt(id);
        },
        onSettled: async ({ discarded }) => {
          if (discarded) notify('Stopped — the partial answer was too short to keep.', 'info');
          if (conversationId) await conversations.reloadMessages(conversationId);
          void conversations.refreshList();
          setSentQuestion('');
          // `stream.pending` still holds the finished answer at this point —
          // useAskStream has no way to know the caller went and persisted it.
          // Left set, it renders as a second, duplicate bubble stacked right
          // under the same message that `reloadMessages` just added to
          // `conversations.messages`.
          stream.reset();
        },
        onError: (message) => {
          setSentQuestion('');
          setQuestion(current => current || trimmed);
          notify(message, 'error');
        },
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedIds, stream, conversations.activeId, sentQuestion, question],
  );

  const hasConversation =
    Boolean(conversations.active) ||
    conversations.messages.length > 0 ||
    Boolean(stream.pending) ||
    stream.streaming;

  const singleDoc = selectedDocs.length === 1 ? selectedDocs[0] : null;

  return (
    <div className="chat-page">
      <div className="chat-page__body">
        {hasConversation ? (
          <MessageList
            messages={conversations.messages}
            sentQuestion={sentQuestion}
            pending={stream.pending}
            streaming={stream.streaming}
            stage={stream.stage}
            pendingSourceCount={stream.sources.length}
            heatmapEnabled={heatmapEnabled}
          />
        ) : singleDoc ? (
          // The PDF half is dropped when the workspace source panel is already
          // showing this exact document, leaving the starter questions — two
          // copies of one PDF side by side helps nobody.
          <DocumentPreview
            key={singleDoc.doc_id}
            docId={singleDoc.doc_id}
            showPdf={viewer.target?.docId !== singleDoc.doc_id}
            onAskSuggested={(q) => void submit(q)}
          />
        ) : (
          <ChatWelcome onBrowse={onBrowse} onAsk={(q) => void submit(q)} />
        )}
      </div>

      <div className="chat-page__composer" hidden={!selectedIds.length && !hasConversation}>
        <div className="measure">
          <ChatComposer
            value={question}
            onChange={setQuestion}
            onSubmit={() => void submit(question)}
            onStop={() => void stream.stop()}
            disabled={selectedIds.length === 0}
            settling={Boolean(sentQuestion && !stream.streaming)}
            streaming={stream.streaming}
            intent={stream.intent}
            documentCount={selectedDocs.length}
          />
        </div>
      </div>
    </div>
  );
}
