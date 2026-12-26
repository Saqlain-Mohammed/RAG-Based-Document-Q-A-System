import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export interface ViewerTarget {
  docId: string;
  docName?: string;
  page: number;
}

/**
 * How much of the panel the source document gets:
 * - `content` — no document, the mode's own content fills the panel
 * - `split`   — half content, half document
 * - `document` — the document fills the panel
 */
export type ViewerLayout = 'content' | 'split' | 'document';

interface DocumentViewerContextValue {
  target: ViewerTarget | null;
  layout: ViewerLayout;
  /** Show this document/page, opening the split if the viewer was closed. */
  open: (target: ViewerTarget) => void;
  /** Change how much room the document gets, keeping whatever is open. */
  setLayout: (layout: ViewerLayout) => void;
  close: () => void;
}

const DocumentViewerContext = createContext<DocumentViewerContextValue | null>(null);

/**
 * Shared "which document page is on screen, and how large" state.
 *
 * Citation pills and the evidence heatmap used to `window.open` the PDF in a
 * new tab, relying on the browser's own plugin to honour `#page=N` — flaky in
 * practice, and it left the answer that prompted the click behind in the
 * other tab. Routing those clicks through this context instead lets the
 * split view show the exact cited page next to the answer that cited it.
 *
 * `layout` lives here rather than in the page because both entry points write
 * to it: the reader opens the document deliberately from the layout control,
 * and a citation click opens it implicitly.
 */
export function DocumentViewerProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<ViewerTarget | null>(null);
  const [layout, setLayoutState] = useState<ViewerLayout>('content');

  const open = useCallback((next: ViewerTarget) => {
    setTarget(next);
    // A citation click should reveal the page without overriding a reader who
    // has deliberately chosen the full-document layout.
    setLayoutState((current) => (current === 'content' ? 'split' : current));
  }, []);

  const setLayout = useCallback((next: ViewerLayout) => {
    setLayoutState(next);
    if (next === 'content') setTarget(null);
  }, []);

  const close = useCallback(() => {
    setTarget(null);
    setLayoutState('content');
  }, []);

  const value = useMemo(
    () => ({ target, layout, open, setLayout, close }),
    [target, layout, open, setLayout, close],
  );

  return <DocumentViewerContext.Provider value={value}>{children}</DocumentViewerContext.Provider>;
}

export function useDocumentViewer(): DocumentViewerContextValue {
  const context = useContext(DocumentViewerContext);
  if (!context) throw new Error('useDocumentViewer must be used inside <DocumentViewerProvider>');
  return context;
}
