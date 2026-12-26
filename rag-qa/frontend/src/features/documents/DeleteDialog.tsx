import { useState } from 'react';
import { Modal } from '@/components/ui';
import { documentsService } from '@/services';
import { useToast } from '@/hooks/useToast';
import { errorMessage } from '@/lib/apiClient';
import type { Doc } from '@/types';

export interface DeleteDialogProps {
  doc: Doc | null;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}

/** Deletion confirmation. Names the document explicitly (spec §F06). */
export function DeleteDialog({ doc, onClose, onDone }: DeleteDialogProps) {
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);

  async function handleConfirm() {
    if (!doc) return;
    setBusy(true);
    try {
      await documentsService.remove(doc.doc_id);
      await onDone();
      notify('Document deleted.', 'info');
      onClose();
    } catch (err) {
      notify(errorMessage(err, 'Could not delete this document.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(doc)}
      title="Delete document?"
      description={
        <>
          <strong>{doc?.name}</strong> and its extracted text will be permanently removed.
          Conversations that cited it stay readable, but the document can no longer be opened.
        </>
      }
      confirmLabel="Delete"
      danger
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onClose}
    />
  );
}
