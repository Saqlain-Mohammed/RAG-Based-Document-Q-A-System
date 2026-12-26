import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { useToast, useWorkspace } from '@/hooks';
import { documentsService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import type { UploadResult } from '@/types';

/**
 * Uploading a PDF, shared by the sidebar library and the Add-documents picker.
 *
 * Both entry points have to do the same five things — validate the extension,
 * upload, refresh the shared library so the new document appears everywhere at
 * once, report what was indexed, and re-check a few seconds later for the
 * classification that now finishes in the background. Keeping that in one
 * place is what makes a document uploaded from the picker show up in the
 * sidebar without either component knowing about the other.
 */
export const UploadContext = createContext<ReturnType<typeof useUploadState> | null>(null);

export function useDocumentUpload() {
  const value = useContext(UploadContext);
  if (!value) throw new Error('Missing upload provider');
  return value;
}

export function useUploadState() {
  const { notify } = useToast();
  const { refresh, rememberDocuments, toggleSelection } = useWorkspace();
  const inFlight = useRef(false);
  const [duplicate, setDuplicate] = useState<UploadResult | null>(null);
  const [filename, setFilename] = useState('');
  const [uploading, setUploading] = useState('');

  const upload = useCallback(
    async (file: File): Promise<UploadResult | null> => {
      if (inFlight.current) return null;
      if (!/\.(pdf|png|jpe?g|webp)$/i.test(file.name)) {
        notify('Choose a PDF, JPG, PNG or WebP file.', 'error');
        return null;
      }

      const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
      const controller = new AbortController();
      const start = Date.now();
      const timeout = window.setTimeout(() => controller.abort(), 180000);
      inFlight.current = true;
      setFilename(file.name);
      setUploading('Uploading file…');
      let pending = false;
      const timer = window.setInterval(async () => {
        if (pending) return;
        pending = true;
        try {
          const {stage} = await documentsService.progress(id, controller.signal);
          if (!controller.signal.aborted) setUploading(`${stage} · ${Math.floor((Date.now()-start)/1000)}s`);
        } catch { /* The original upload reports any network failure. */ }
        finally { pending = false; }
      }, 1000);
      try {
        const result = await documentsService.upload(file, id, controller.signal);
        rememberDocuments([result]);
        // Refreshing the workspace context is what updates every view of the
        // library — the sidebar list included — from a single call.
        void refresh();

        notify(
          result.index_state === 'queued'
            ? 'Ask now. Semantic search is still indexing.'
            : 'Document ready for questions.',
          'success',
        );

        // Classification and suggested questions finish on the server after the
        // response (they need an LLM round trip, and blocking the upload on
        // them was the original latency complaint) — one quiet re-fetch picks
        // up the type badge once it lands.
        window.setTimeout(() => void refresh(), 4000);
        return result;
      } catch (err) {
        notify(controller.signal.aborted ? 'Still processing after 3 minutes. Check Documents before retrying.' : errorMessage(err, 'Upload failed.'), 'error');
        // Refresh anyway so a failed document appears with its retry action.
        void refresh();
        return null;
      } finally {
        window.clearInterval(timer);
        window.clearTimeout(timeout);
        controller.abort();
        inFlight.current = false;
        setFilename('');
        setUploading('');
      }
    },
    [notify, refresh, rememberDocuments],
  );

  const uploadAndSelect = useCallback(async (file: File) => {
    const result = await upload(file);
    if (!result) return;
    toggleSelection(result.doc_id, true);
    if (result.duplicate_of) setDuplicate(result);
  }, [upload, toggleSelection]);

  return { upload, uploadAndSelect, uploading, filename, duplicate, setDuplicate };
}
