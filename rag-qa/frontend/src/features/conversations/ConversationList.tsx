import { useState } from 'react';
import { Button, EmptyState, Icon, Input, Modal } from '@/components/ui';
import { pluralize } from '@/lib/format';
import type { ConversationSummary } from '@/types';
import './ConversationList.css';

export interface ConversationListProps {
  conversations: ConversationSummary[];
  activeId: string | null;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

/**
 * F02: the chat sidebar — list, open, rename, delete.
 *
 * Starting a new chat is the sidebar's one persistent action (`AppSidebar`'s
 * top button, visible regardless of which tab is open), so this list doesn't
 * duplicate it with a second "New chat" button of its own.
 */
export function ConversationList({
  conversations,
  activeId,
  onOpen,
  onRename,
  onDelete,
}: ConversationListProps) {
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [busy, setBusy] = useState(false);

  function openRename(conversation: ConversationSummary) {
    setRenaming(conversation);
    setDraftTitle(conversation.title);
  }

  async function confirmRename() {
    if (!renaming || !draftTitle.trim()) return;
    setBusy(true);
    try {
      await onRename(renaming.conversation_id, draftTitle.trim());
      setRenaming(null);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await onDelete(deleting.conversation_id);
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="conv-list">
      <div className="conv-list__body">
        {conversations.length === 0 ? (
          <EmptyState
            icon="chat"
            title="No chats yet"
            description="Select documents and ask a question to start one."
          />
        ) : (
          <ul className="conv-list__items">
            {conversations.map((conversation) => (
              <li key={conversation.conversation_id}>
                <div
                  className={
                    'conv-item' + (conversation.conversation_id === activeId ? ' is-active' : '')
                  }
                >
                  <button
                    type="button"
                    className="conv-item__main"
                    onClick={() => onOpen(conversation.conversation_id)}
                  >
                    <span className="conv-item__title">{conversation.title}</span>
                    <span className="conv-item__meta">
                      {pluralize(conversation.message_count, 'message')}
                    </span>
                  </button>
                  <div className="conv-item__actions">
                    <Button
                      variant="icon"
                      title="Rename"
                      aria-label={`Rename ${conversation.title}`}
                      onClick={() => openRename(conversation)}
                    >
                      <Icon name="pencil" />
                    </Button>
                    <Button
                      variant="icon"
                      className="is-danger"
                      title="Delete"
                      aria-label={`Delete ${conversation.title}`}
                      onClick={() => setDeleting(conversation)}
                    >
                      <Icon name="trash" />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal
        open={Boolean(renaming)}
        title="Rename chat"
        confirmLabel="Rename"
        busy={busy}
        onConfirm={confirmRename}
        onClose={() => setRenaming(null)}
      >
        <Input
          label="Chat title"
          value={draftTitle}
          onChange={(event) => setDraftTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void confirmRename();
          }}
        />
      </Modal>

      <Modal
        open={Boolean(deleting)}
        title="Delete chat?"
        description={
          <>
            <strong>{deleting?.title}</strong> and its messages will be removed. Your documents are
            not affected.
          </>
        }
        confirmLabel="Delete"
        danger
        busy={busy}
        onConfirm={confirmDelete}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
