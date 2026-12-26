import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button';
import './Modal.css';

export interface ModalProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel?: string;
  confirmDisabled?: boolean;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  /** Omit to render an informational dialog with only a close action. */
  onConfirm?: () => void | Promise<void>;
  onClose: () => void;
}

/**
 * Accessible modal dialog.
 *
 * Handles what a `<div>` overlay does not: Escape to dismiss, focus moved in on
 * open and restored on close, focus trapped while open, background scroll
 * locked, and `aria-modal` so assistive tech treats the rest of the page as
 * inert.
 */
export function Modal({
  open,
  title,
  description,
  children,
  confirmLabel = 'Confirm',
  confirmDisabled = false,
  cancelLabel = 'Cancel',
  danger = false,
  busy = false,
  onConfirm,
  onClose,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    previouslyFocused.current = document.activeElement as HTMLElement | null;

    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    // Focus the first control so keyboard users start inside the dialog.
    const focusTimer = window.setTimeout(() => {
      const focusable = dialogRef.current?.querySelector<HTMLElement>(
        'input, textarea, select, button:not([disabled])',
      );
      focusable?.focus();
    }, 30);

    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = overflow;
      previouslyFocused.current?.focus?.();
    };
  }, [open]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;

      // Wrap focus so Tab cannot escape the dialog into the page behind it.
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [onClose],
  );

  if (!open) return null;

  return createPortal(
    <div
      className="modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        onKeyDown={handleKeyDown}
      >
        <h2 className="modal__title" id="modal-title">
          {title}
        </h2>
        {description ? <div className="modal__description">{description}</div> : null}
        {children ? <div className="modal__body">{children}</div> : null}
        <div className="modal__actions">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {onConfirm ? cancelLabel : 'Close'}
          </Button>
          {onConfirm ? (
            <Button
              variant={danger ? 'danger' : 'primary'}
              onClick={() => void onConfirm()}
              disabled={confirmDisabled}
              loading={busy}
              loadingText="Working…"
            >
              {confirmLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
