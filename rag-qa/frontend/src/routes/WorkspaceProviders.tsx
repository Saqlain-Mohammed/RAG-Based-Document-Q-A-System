import { UploadContext, useUploadState } from '@/features/documents/useDocumentUpload';
import type { ReactNode } from 'react';
import {
  ConversationsProvider,
  DocumentViewerProvider,
  ModeProvider,
  WorkspaceProvider,
  useWorkspace,
} from '@/hooks';

/**
 * Wires the conversations provider's document-restore callback to the
 * workspace's selection — needs to sit inside `WorkspaceProvider` to reach
 * `useWorkspace`, hence the small bridge component rather than inlining this
 * in the router.
 */
function ConversationsBridge({ children }: { children: ReactNode }) {
  const { selectOnly } = useWorkspace();
  const uploads = useUploadState();
  return (
    <UploadContext.Provider value={uploads}>
      <ConversationsProvider onRestoreDocuments={selectOnly}>{children}</ConversationsProvider>
    </UploadContext.Provider>
  );
}

export function WorkspaceProviders({ children }: { children: ReactNode }) {
  return (
    <WorkspaceProvider>
      <ConversationsBridge>
        <ModeProvider>
          <DocumentViewerProvider>{children}</DocumentViewerProvider>
        </ModeProvider>
      </ConversationsBridge>
    </WorkspaceProvider>
  );
}
