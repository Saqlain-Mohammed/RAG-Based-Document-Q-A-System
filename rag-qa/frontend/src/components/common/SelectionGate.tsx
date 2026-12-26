import type { ReactNode } from 'react';
import { EmptyState } from '@/components/ui';

export interface SelectionGateProps {
  count: number;
  min: number;
  /** Omit for "at least `min`, no upper bound" (Study). Pass `max === min` for
   *  an exact requirement (Facts, Timeline). Pass a distinct max for a range
   *  (Compare). */
  max?: number;
  itemNoun?: string;
  actionLabel: string;
  children: ReactNode;
}

/**
 * Guards a panel that needs a specific number of documents selected: Facts and
 * Timeline need exactly one, Compare needs 2-5, Study needs at least one with
 * no cap. Centralising the message keeps the wording — and the min/max logic —
 * consistent across panels that would otherwise each reimplement it slightly
 * differently.
 */
export function SelectionGate({
  count,
  min,
  max,
  itemNoun = 'document',
  actionLabel,
  children,
}: SelectionGateProps) {
  const satisfied = count >= min && (max === undefined || count <= max);
  if (satisfied) return <>{children}</>;

  const requirement =
    max === undefined
      ? `at least ${min} ${itemNoun}${min === 1 ? '' : 's'}`
      : min === max
        ? `exactly ${min} ${itemNoun}${min === 1 ? '' : 's'}`
        : `${min} to ${max} ${itemNoun}s`;

  return (
    <EmptyState
      icon="grid"
      title={`Include ${requirement}`}
      // Names the control that fixes it. "Selected in the sidebar" described
      // the old layout, where ticking documents was the sidebar's job.
      description={`${actionLabel} needs ${requirement}. Use “Add documents” above to choose or upload one.`}
    />
  );
}
