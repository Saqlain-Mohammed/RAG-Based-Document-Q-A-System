import { Badge } from '@/components/ui';
import { useDocumentViewer } from '@/hooks';

export interface CitationPillProps {
  docId: string;
  page: number;
  docName?: string;
}

/**
 * Citation navigation (F15): opens the source document at the cited page.
 *
 * Used to `window.open` the browser's own PDF viewer at a `#page=` anchor —
 * unreliable (popup blockers, inconsistent anchor support) and it hid the
 * answer that cited it in a background tab. This opens the shared in-app
 * viewer instead, so the cited page appears next to the answer.
 */
export function CitationPill({ docId, page, docName }: CitationPillProps) {
  const { open } = useDocumentViewer();
  if (!docId || !page) return null;
  return (
    <Badge
      tone="accent"
      title={docName ? `Open ${docName} at page ${page}` : `Open at page ${page}`}
      onClick={() => open({ docId, page, docName })}
    >
      p.{page}
    </Badge>
  );
}
