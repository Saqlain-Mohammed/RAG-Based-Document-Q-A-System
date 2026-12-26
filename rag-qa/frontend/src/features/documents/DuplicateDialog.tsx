import { useState } from 'react';
import { Button, Modal } from '@/components/ui';
import { documentsService } from '@/services';
import { formatPercent } from '@/lib/format';
import type { DuplicateInfo } from '@/types';
import './DuplicateDialog.css';

export interface DuplicateDialogProps {
  duplicate: { newDocId: string; info: DuplicateInfo } | null;
  onClose: () => void;
  onOpenExisting: (existingDocId: string) => void;
  onCompare: (docIds: string[]) => void;
}

/**
 * Duplicate resolution (F14).
 *
 * Every path here keeps both copies — the dialog records what the user chose
 * and navigates accordingly. Nothing is ever deleted on the strength of a
 * duplicate flag, so there is deliberately no "discard" action.
 */
export function DuplicateDialog({
  duplicate,
  onClose,
  onOpenExisting,
  onCompare,
}: DuplicateDialogProps) {
  const [busy, setBusy] = useState(false);

  if (!duplicate) return null;
  const { newDocId, info } = duplicate;
  const isExact = info.level === 'exact';

  async function resolve(resolution: string, after?: () => void) {
    setBusy(true);
    try {
      await documentsService.resolveDuplicate(newDocId, resolution);
    } catch {
      // The record is advisory; proceed with the navigation regardless.
    } finally {
      setBusy(false);
      after?.();
      onClose();
    }
  }

  return (
    <Modal
      open
      title={isExact ? 'Already in your library' : 'Similar document found'}
      description={info.message}
      confirmLabel="Keep both"
      busy={busy}
      onConfirm={() => resolve('keep_both')}
      onClose={onClose}
    >
      <div className="duplicate">
        <p className="duplicate__detail">
          Existing document: <strong>{info.name}</strong>
        </p>
        {!isExact ? (
          <p className="duplicate__detail">Similarity: {formatPercent(info.similarity)}</p>
        ) : null}

        <div className="duplicate__actions">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => resolve('open_existing', () => onOpenExisting(info.doc_id))}
          >
            Open existing
          </Button>
          {info.actions.includes('compare') ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => resolve('compare', () => onCompare([newDocId, info.doc_id]))}
            >
              Compare versions
            </Button>
          ) : null}
        </div>

        <p className="duplicate__note">
          Your upload has been kept either way — nothing is deleted automatically.
        </p>
      </div>
    </Modal>
  );
}
