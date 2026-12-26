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
import { conversationsService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { useToast } from './useToast';
import type { Conversation, ConversationSummary, Message } from '@/types';

/**
 * Conversation list and the currently open thread (F02).
 *
 * Opening a conversation restores the document selection it was created with,
 * which is why `open` reports those ids back to the caller rather than owning
 * the selection itself — selection lives in the workspace context.
 *
 * This is exposed as a context (`ConversationsProvider` / `useConversations`)
 * rather than local state so the open thread survives navigating between
 * Chat, Facts, Timeline, Compare and Study — those are now real routes, and
 * routing away from Chat must not lose the conversation the user had open.
 */
function useConversationsState(onRestoreDocuments?: (docIds: string[]) => void) {
  const { notify } = useToast();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const restoreRef = useRef(onRestoreDocuments);
  restoreRef.current = onRestoreDocuments;

  const refreshList = useCallback(async () => {
    try {
      setConversations(await conversationsService.list());
    } catch {
      // A failed list refresh is not worth interrupting the user for; the
      // sidebar simply keeps showing what it had.
    }
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const loadMessages = useCallback(async (conversationId: string) => {
    setLoadingMessages(true);
    try {
      setMessages(await conversationsService.messages(conversationId));
    } catch (err) {
      notify(errorMessage(err, 'Could not load this conversation.'), 'error');
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
    // notify is stable from context
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = useCallback(
    async (conversationId: string) => {
      try {
        const conversation = await conversationsService.get(conversationId);
        setActive(conversation);

        const available = conversation.documents.filter((d) => d.available);
        restoreRef.current?.(available.map((d) => d.doc_id));

        const missing = conversation.documents.length - available.length;
        if (missing > 0) {
          notify(
            `${missing} document${missing === 1 ? '' : 's'} used in this chat ${
              missing === 1 ? 'has' : 'have'
            } been deleted. Earlier answers are kept, but new questions will only search the rest.`,
            'info',
          );
        }

        await loadMessages(conversationId);
      } catch (err) {
        notify(errorMessage(err, 'Could not open this conversation.'), 'error');
        await refreshList();
      }
    },
    // notify is stable from context
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loadMessages, refreshList],
  );

  /** Start a fresh thread — clears the open conversation without deleting it. */
  const startNew = useCallback(() => {
    setActive(null);
    setMessages([]);
  }, []);

  /** Adopt a conversation the backend created implicitly during streaming. */
  const adopt = useCallback(async (conversationId: string) => {
    try {
      setActive(await conversationsService.get(conversationId));
    } catch {
      // Non-fatal: streaming continues; the sidebar refreshes on completion.
    }
  }, []);

  const rename = useCallback(
    async (conversationId: string, title: string) => {
      try {
        const updated = await conversationsService.rename(conversationId, title);
        setActive((current) =>
          current?.conversation_id === conversationId ? updated : current,
        );
        await refreshList();
      } catch (err) {
        notify(errorMessage(err, 'Could not rename this chat.'), 'error');
      }
    },
    // notify is stable from context; omitted to avoid an unnecessary identity churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refreshList],
  );

  const remove = useCallback(
    async (conversationId: string) => {
      try {
        await conversationsService.remove(conversationId);
        setActive((current) => {
          if (current?.conversation_id !== conversationId) return current;
          setMessages([]);
          return null;
        });
        await refreshList();
        notify('Chat deleted. Your documents are unaffected.', 'info');
      } catch (err) {
        notify(errorMessage(err, 'Could not delete this chat.'), 'error');
      }
    },
    // notify is stable from context; omitted to avoid an unnecessary identity churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refreshList],
  );

  return {
    conversations,
    active,
    activeId: active?.conversation_id ?? null,
    messages,
    loadingMessages,
    open,
    startNew,
    adopt,
    rename,
    remove,
    refreshList,
    reloadMessages: loadMessages,
  };
}

export type ConversationsContextValue = ReturnType<typeof useConversationsState>;

const ConversationsContext = createContext<ConversationsContextValue | null>(null);

export interface ConversationsProviderProps {
  children: ReactNode;
  onRestoreDocuments?: (docIds: string[]) => void;
}

export function ConversationsProvider({ children, onRestoreDocuments }: ConversationsProviderProps) {
  const value = useConversationsState(onRestoreDocuments);
  // The hook's return object is a fresh literal each render; memoising it on
  // its own field values keeps consumers from re-rendering on every parent
  // render of the provider.
  const memoized = useMemo(
    () => value,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      value.conversations, value.active, value.messages, value.loadingMessages,
      value.open, value.startNew, value.adopt, value.rename, value.remove,
      value.refreshList, value.reloadMessages,
    ],
  );
  return <ConversationsContext.Provider value={memoized}>{children}</ConversationsContext.Provider>;
}

export function useConversations(): ConversationsContextValue {
  const context = useContext(ConversationsContext);
  if (!context) throw new Error('useConversations must be used inside <ConversationsProvider>');
  return context;
}
