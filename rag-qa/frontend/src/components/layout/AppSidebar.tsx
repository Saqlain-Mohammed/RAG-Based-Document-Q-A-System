import { useState } from 'react';
import { Button, Icon } from '@/components/ui';
import { DocumentLibrary } from '@/features/documents';
import { ConversationList } from '@/features/conversations';
import { useConversations, useDocumentViewer, useMode, useWorkspace } from '@/hooks';
import { joinClasses } from '@/lib/format';
import './AppSidebar.css';

export type SidebarTab = 'documents' | 'chats';

/**
 * The persistent sidebar.
 *
 * It lives in the layout rather than inside each page, which is the fix for a
 * real defect: previously every route mounted its own copy, so switching from
 * Chat to Facts tore down the document list and re-fetched it, losing scroll
 * position each time. One instance means selection, scroll and the open chat
 * all survive switching modes. Facts/Timeline/Compare/Study now live as modes
 * inside the workspace panel rather than as sidebar links — this is just the
 * New Chat action and the Documents/Chats switch.
 */
export function AppSidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { selectOnly } = useWorkspace();
  const conversations = useConversations();
  const viewer = useDocumentViewer();
  const { setMode } = useMode();
  const [tab, setTab] = useState<SidebarTab>('documents');

  // Chat is a mode inside the workspace panel, not a route, so bringing a
  // conversation into view means switching the mode — the old `navigate` to
  // the workspace route was a no-op from anywhere in the app, which is why
  // opening a chat from Facts or Study appeared to do nothing at all.
  async function openConversation(id: string) {
    viewer.close();
    setMode('chat');
    onClose();
    await conversations.open(id);
  }

  function newChat() {
    viewer.close();
    setMode('chat');
    conversations.startNew();
    onClose();
  }

  return (
    <aside className={joinClasses('sidebar', open && 'is-open')} aria-label="Documents and chats"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open && !event.currentTarget.querySelector('[aria-expanded="true"][aria-haspopup]')) onClose();
      }}>
      <div className="sidebar__top">
        <Button variant="primary" fullWidth onClick={newChat} icon={<Icon name="plus" size={15} />}>
          New chat
        </Button>
        <Button className="sidebar__close" variant="icon" aria-label="Close sidebar" onClick={onClose}>
          <Icon name="close" size={18} />
        </Button>
      </div>

      <div className="sidebar__tabs" role="group" aria-label="Sidebar section">
        <button
          type="button"
          aria-pressed={tab === 'documents'}
          className={joinClasses('sidebar__tab', tab === 'documents' && 'is-active')}
          onClick={() => setTab('documents')}
        >
          <Icon name="document" size={15} /> Documents
        </button>
        <button
          type="button"
          aria-pressed={tab === 'chats'}
          className={joinClasses('sidebar__tab', tab === 'chats' && 'is-active')}
          onClick={() => setTab('chats')}
        >
          <Icon name="chat" size={15} /> Chats
        </button>
      </div>

      {/* Both panes stay mounted; `hidden` preserves each one's scroll position
          and in-flight state when the user flips between them. */}
      <div className="sidebar__pane" hidden={tab !== 'documents'}>
        <DocumentLibrary onCompareWith={(ids) => {
          selectOnly(ids);
          setMode('compare');
          onClose();
        }} />
      </div>
      <div className="sidebar__pane" hidden={tab !== 'chats'}>
        <ConversationList
          conversations={conversations.conversations}
          activeId={conversations.activeId}
          onOpen={(id) => void openConversation(id)}
          onRename={conversations.rename}
          onDelete={conversations.remove}
        />
      </div>
    </aside>
  );
}
