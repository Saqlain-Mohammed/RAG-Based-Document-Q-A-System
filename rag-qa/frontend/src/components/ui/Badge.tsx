import type { ReactNode } from 'react';
import { joinClasses } from '@/lib/format';
import './Badge.css';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  title?: string;
  onClick?: () => void;
  className?: string;
}

/** Small status pill. Renders as a button when interactive, so it is reachable
 *  by keyboard rather than being a clickable `<span>`. */
export function Badge({ tone = 'neutral', children, title, onClick, className }: BadgeProps) {
  const classes = joinClasses('badge', `badge--${tone}`, onClick && 'badge--interactive', className);

  if (onClick) {
    return (
      <button type="button" className={classes} title={title} onClick={onClick}>
        {children}
      </button>
    );
  }
  return (
    <span className={classes} title={title}>
      {children}
    </span>
  );
}
