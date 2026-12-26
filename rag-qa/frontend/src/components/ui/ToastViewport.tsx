import { useToast } from '@/hooks/useToast';
import { joinClasses } from '@/lib/format';
import { Icon } from './Icon';
import './ToastViewport.css';

/**
 * Renders queued toasts. `aria-live="polite"` announces them without stealing
 * focus, so a background notification never interrupts what the user is doing.
 */
export function ToastViewport() {
  const { toasts, dismiss } = useToast();

  return (
    <div className="toast-viewport" role="region" aria-live="polite" aria-label="Notifications">
      {toasts.map((toast) => (
        <div key={toast.id} className={joinClasses('toast', `toast--${toast.variant}`)}>
          <span className="toast__message">{toast.message}</span>
          <button
            type="button"
            className="toast__close"
            onClick={() => dismiss(toast.id)}
            aria-label="Dismiss notification"
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
