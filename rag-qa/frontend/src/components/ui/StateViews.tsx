import type { ReactNode } from 'react';
import { Button } from './Button';
import { Spinner } from './Spinner';
import { Icon, type IconName } from './Icon';
import './StateViews.css';

/**
 * The four states every data panel needs. Having these as components is what
 * stops each feature inventing its own empty/error markup — and what makes
 * "every panel has a loading, empty and error state" checkable rather than
 * aspirational.
 */

export interface StateViewProps {
  icon?: IconName;
  title: string;
  description?: ReactNode;
  action?: { label: string; onClick: () => void; loading?: boolean };
}

export function EmptyState({ icon = 'document', title, description, action }: StateViewProps) {
  return (
    <div className="state-view">
      <span className="state-view__icon">
        <Icon name={icon} size={24} />
      </span>
      <p className="state-view__title">{title}</p>
      {description ? <p className="state-view__description">{description}</p> : null}
      {action ? (
        <Button variant="primary" onClick={action.onClick} loading={action.loading}>
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  description,
  action,
}: Partial<StateViewProps>) {
  return (
    <div className="state-view state-view--error" role="alert">
      <span className="state-view__icon">
        <Icon name="warning" size={24} />
      </span>
      <p className="state-view__title">{title}</p>
      {description ? <p className="state-view__description">{description}</p> : null}
      {action ? (
        <Button variant="secondary" onClick={action.onClick} loading={action.loading}>
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="state-view" role="status" aria-live="polite">
      <Spinner size="lg" />
      <p className="state-view__description">{label}</p>
    </div>
  );
}

/** Placeholder rows for list-shaped content while it loads. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="skeleton" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="skeleton__row" />
      ))}
    </div>
  );
}
