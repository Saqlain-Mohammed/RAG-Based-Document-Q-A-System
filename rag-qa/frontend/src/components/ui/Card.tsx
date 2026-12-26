import type { ReactNode } from 'react';
import { joinClasses } from '@/lib/format';
import './Card.css';

export interface CardProps {
  children: ReactNode;
  className?: string;
  muted?: boolean;
  as?: 'div' | 'article' | 'li';
}

export function Card({ children, className, muted = false, as: Tag = 'div' }: CardProps) {
  return <Tag className={joinClasses('card', muted && 'card--muted', className)}>{children}</Tag>;
}
