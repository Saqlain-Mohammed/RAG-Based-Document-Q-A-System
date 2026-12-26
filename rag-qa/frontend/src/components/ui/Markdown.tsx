import { useMemo } from 'react';
import { renderMarkdown } from '@/lib/markdown';
import { joinClasses } from '@/lib/format';

export interface MarkdownProps {
  content: string;
  className?: string;
}

/**
 * The only component in the app that sets HTML directly.
 *
 * Concentrating it here means the sanitisation in `renderMarkdown` cannot be
 * bypassed by a future call site that forgets it.
 */
export function Markdown({ content, className }: MarkdownProps) {
  const html = useMemo(() => renderMarkdown(content), [content]);
  return <div className={joinClasses('markdown', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
