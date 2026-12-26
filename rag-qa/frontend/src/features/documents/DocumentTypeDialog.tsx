import { useEffect, useState } from 'react';
import { Modal, Select } from '@/components/ui';
import { documentsService } from '@/services';
import { useToast } from '@/hooks/useToast';
import { errorMessage } from '@/lib/apiClient';
import type { Doc, DocumentType, DocumentTypeOption } from '@/types';

export interface DocumentTypeDialogProps {
  doc: Doc | null;
  documentTypes: DocumentTypeOption[];
  onClose: () => void;
  onDone: () => Promise<void> | void;
}

/** Manual classification override (F09). */
export function DocumentTypeDialog({ doc, documentTypes, onClose, onDone }: DocumentTypeDialogProps) {
  const { notify } = useToast();
  const [value, setValue] = useState<DocumentType>('unknown');
  const [busy, setBusy] = useState(false);

  useEffect(() => setValue(doc?.doc_type ?? 'unknown'), [doc]);

  async function handleConfirm() {
    if (!doc) return;
    setBusy(true);
    try {
      await documentsService.setType(doc.doc_id, value);
      await onDone();
      notify('Document type updated.', 'success');
      onClose();
    } catch (err) {
      notify(errorMessage(err, 'Could not update the document type.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(doc)}
      title="Document type"
      description="Setting this yourself stops automatic classification from changing it later, including when the document is reprocessed."
      confirmLabel="Save"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onClose}
    >
      <Select
        label="Type"
        value={value}
        options={documentTypes.map((t) => ({ value: t.value, label: t.label }))}
        onChange={(event) => setValue(event.target.value as DocumentType)}
      />
    </Modal>
  );
}
