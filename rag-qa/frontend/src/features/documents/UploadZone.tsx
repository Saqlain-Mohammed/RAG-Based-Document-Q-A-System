import { useCallback, useId, useState, type DragEvent } from 'react';
import { joinClasses } from '@/lib/format';
import { Icon, Spinner } from '@/components/ui';
import { useToast } from '@/hooks';
import './UploadZone.css';

export interface UploadZoneProps {
  onUpload: (file: File) => Promise<void> | void;
  uploading: string;
  featured?: boolean;
  filename?: string;
}

/** Drag-and-drop or click-to-browse PDF upload. */
export function UploadZone({ onUpload, uploading, featured, filename }: UploadZoneProps) {
  const { notify } = useToast();
  const [dragging, setDragging] = useState(false);
  // The sidebar library and the Add-documents dialog can be on screen at the
  // same time. A hardcoded id would give both inputs the same one, and every
  // `htmlFor` would then activate whichever came first in the DOM.
  const inputId = useId();

  const handleFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      void onUpload(file);
    },
    [onUpload],
  );

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (uploading) return;
    if (event.dataTransfer.files.length > 1) {
      notify('Drop one file at a time. You can add more after each upload.', 'info');
      return;
    }
    handleFile(event.dataTransfer.files[0]);
  }

  return (
    <div
      className={joinClasses('upload-zone', featured && 'upload-zone--featured', dragging && 'is-dragging', uploading && 'is-busy')}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <input
        aria-label="Upload PDF or photo"
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        id={inputId}
        disabled={Boolean(uploading)}
        onChange={(event) => {
          handleFile(event.target.files?.[0]);
          // Reset so re-selecting the same file fires `change` again.
          event.target.value = '';
        }}
      />

      {uploading ? (
        <div className="upload-zone__busy" role="status" aria-live="polite">
          <Spinner size="sm" />
          <span className="upload-zone__text">
            {filename && <strong className="upload-zone__filename">{filename}</strong>}
            <span className="upload-zone__hint">{uploading}</span>
          </span>
        </div>
      ) : (
        <label htmlFor={inputId} className="upload-zone__label">
          {featured ? (
            <>
              <svg viewBox="0 0 134 92" width="134" height="92" aria-hidden="true"
                fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <g transform="rotate(-15 46 51)">
                  <rect x="24" y="21" width="46" height="58" rx="6" fill="var(--surface-2)" stroke="var(--muted-dim)" />
                  <path d="M32 34h22M32 41h16M32 48h25" stroke="var(--muted-dim)" />
                </g>
                <g transform="rotate(12 85 49)">
                  <rect x="61" y="18" width="47" height="61" rx="6" fill="var(--rail)" />
                  <path d="M68 65l18-16 6 6 9-8m-6-14h.1" />
                </g>
                <rect x="43" y="10" width="49" height="65" rx="6" fill="var(--surface)" />
                <path d="M53 23h15m-15 11h29m-29 8h29m-29 8h20" />
                <path d="M107 4q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10Z" fill="currentColor" />
                <path d="M14 36v8m-4-4h8" />
                <rect x="65" y="54" width="39" height="25" rx="8" fill="var(--accent)" />
                <path d="M72 76v9l11-8" fill="var(--accent)" />
                <path stroke="var(--on-accent)" strokeWidth="3" d="M78 66h.1m7 0h.1m7 0h.1" />
              </svg>
              <span className="upload-zone__cta"><Icon name="upload" size={18} />Choose file</span>
              <span className="upload-zone__drop">{dragging ? 'Release to upload' : 'or drop a PDF or photo here'}</span>
              <span className="upload-zone__hint">PDF, JPG, PNG or WebP with text</span>
            </>
          ) : (
            <>
              <span className="upload-zone__icon"><Icon name="upload" size={14} /></span>
              <span className="upload-zone__text">
                <span className="upload-zone__title">Upload PDF or photo</span>
                <span className="upload-zone__hint">PDF, JPG, PNG or WebP with text</span>
              </span>
            </>
          )}
        </label>
      )}
    </div>
  );
}
