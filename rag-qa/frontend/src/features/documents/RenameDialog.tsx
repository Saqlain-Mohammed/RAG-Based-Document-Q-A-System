import { useEffect, useState } from 'react';
import { Modal, Input } from '@/components/ui';
import { documentsService } from '@/services';
import { useToast } from '@/hooks/useToast';
import { errorMessage } from '@/lib/apiClient';
import type { Doc } from '@/types';

export interface RenameDialogProps {
  doc: Doc | null;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}

export function RenameDialog({ doc, onClose, onDone }: RenameDialogProps) {
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => setName(doc?.name ?? ''), [doc]);

  async function handleConfirm() {
    if (!doc || !name.trim()) return;
    setBusy(true);
    try {
      await documentsService.rename(doc.doc_id, name.trim());
      await onDone();
      onClose();
    } catch (err) {
      notify(errorMessage(err, 'Could not rename this document.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(doc)}
      title="Rename document"
      description="This changes the display name only. The stored file and existing citations are unaffected."
      confirmLabel="Rename"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onClose}
    >
      <Input
        label="Document name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void handleConfirm();
        }}
      />
    </Modal>
  );
}
