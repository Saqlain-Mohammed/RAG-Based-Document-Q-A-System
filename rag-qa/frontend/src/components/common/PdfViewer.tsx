import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import { Button, ErrorState, Icon, Spinner } from '@/components/ui';
import { documentsService } from '@/services';
import './PdfViewer.css';

const MIN_SCALE = 0.5;
const MAX_SCALE = 3;

/**
 * Substitute font and CMap data, copied into `public/pdfjs/` at build time by
 * `scripts/copy-pdfjs-assets.mjs`. Without `standardFontDataUrl`, a PDF that
 * references one of the 14 standard fonts without embedding it renders as a
 * blank white page — the page background paints, the glyphs silently do not.
 */
const STANDARD_FONT_DATA_URL = '/pdfjs/standard_fonts/';
const CMAP_URL = '/pdfjs/cmaps/';

/**
 * pdf.js bundles its own parsing engine (~1MB) — importing it at module scope
 * would ship that to every page load, including for users who never open a
 * document. Deferred to the first mount that actually needs it, then cached.
 */
let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjsLib, worker]) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

export interface PdfViewerProps {
  docId: string;
  /** External page request — a citation click jumps here even mid-session. */
  page?: number;
  className?: string;
}

/**
 * Renders a document's pages onto a canvas via pdf.js instead of handing the
 * file to the browser's own PDF plugin.
 *
 * The native `<iframe>` viewer it replaces looked complete — it has its own
 * toolbar with markup/annotation icons — but that toolbar is the browser
 * plugin's, not this app's: this app never wired those tools to anything, so
 * they did nothing when clicked, and page jumps via `#page=` were unreliable
 * across browsers. Rendering to a canvas gives this component a toolbar it
 * fully owns (zoom, page navigation, reliable jump-to-page for citations) —
 * every control here is real, in exchange for dropping controls this app
 * never actually implemented.
 */
export function PdfViewer({ docId, page, className }: PdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(page && page > 0 ? page : 1);
  const [pageInput, setPageInput] = useState(String(pageNum));
  const [zoom, setZoom] = useState(1);
  const [availableWidth, setAvailableWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Keep the whole page width visible on phones and in the split reader.
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const resize = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setAvailableWidth(Math.floor(entry.contentRect.width));
    });
    resize.observe(node);
    return () => resize.disconnect();
  }, [error]);

  // Load the document whenever docId changes.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNumPages(0);
    setZoom(1);

    loadPdfjs()
      .then((pdfjsLib) => {
        if (cancelled) return null;
        const task = pdfjsLib.getDocument({
          url: documentsService.fileUrl(docId),
          withCredentials: true,
          standardFontDataUrl: STANDARD_FONT_DATA_URL,
          cMapUrl: CMAP_URL,
          cMapPacked: true,
        });
        return task.promise;
      })
      .then((pdf) => {
        if (!pdf) return;
        if (cancelled) {
          void pdf.destroy();
          return;
        }
        pdfRef.current = pdf;
        setNumPages(pdf.numPages);
        setPageNum((current) => Math.min(Math.max(current, 1), pdf.numPages));
      })
      .catch(() => {
        if (!cancelled) setError('Could not load this PDF for preview.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      void pdfRef.current?.destroy();
      pdfRef.current = null;
    };
  }, [docId]);

  // A citation click sends a new page even while this same document is open.
  useEffect(() => {
    if (page && page > 0) setPageNum(page);
  }, [page]);

  useEffect(() => setPageInput(String(pageNum)), [pageNum]);

  // Render the current page whenever it, the zoom level, or the document changes.
  useEffect(() => {
    const pdf = pdfRef.current;
    const canvas = canvasRef.current;
    if (loading || !availableWidth || !pdf || !canvas || pageNum < 1 || pageNum > numPages) return;

    let cancelled = false;
    pdf
      .getPage(pageNum)
      .then((pdfPage) => {
        if (cancelled) return;
        const context = canvas.getContext('2d');
        if (!context) return;

        // Render at device resolution and scale back down with CSS, or the
        // page is visibly soft on any HiDPI screen — which defeats the point
        // of a document viewer you are meant to read from.
        const ratio = window.devicePixelRatio || 1;
        const naturalWidth = pdfPage.getViewport({ scale: 1 }).width;
        const scale = Math.min(1.1, availableWidth / naturalWidth) * zoom;
        const viewport = pdfPage.getViewport({ scale: scale * ratio });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = `${viewport.width / ratio}px`;
        canvas.style.height = `${viewport.height / ratio}px`;

        renderTaskRef.current?.cancel();
        const task = pdfPage.render({ canvasContext: context, viewport });
        renderTaskRef.current = task;
        return task.promise;
      })
      .catch((err) => {
        // Superseding a render cancels the previous one — expected, not a
        // failure. Anything else is real and must surface: swallowing every
        // rejection here is what let a blank-page bug (missing standard-font
        // data) render as a plausible-looking empty document.
        if (cancelled || err?.name === 'RenderingCancelledException') return;
        setError('Could not render this page.');
      });

    return () => {
      cancelled = true;
    };
  }, [pageNum, zoom, numPages, availableWidth, loading]);

  function goToPage(next: number) {
    setPageNum(Math.min(Math.max(next, 1), numPages || 1));
  }

  function submitPageInput() {
    const parsed = Number.parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) goToPage(parsed);
    else setPageInput(String(pageNum));
  }

  if (error) {
    return (
      <div className="pdf-viewer">
        <ErrorState title="Preview unavailable" description={error} />
      </div>
    );
  }

  return (
    <div className={className ? `pdf-viewer ${className}` : 'pdf-viewer'}>
      <div className="pdf-viewer__toolbar">
        <Button
          variant="icon"
          title="Previous page"
          aria-label="Previous page"
          disabled={pageNum <= 1}
          onClick={() => goToPage(pageNum - 1)}
        >
          <Icon name="chevron-left" size={15} />
        </Button>

        <span className="pdf-viewer__page-field">
          <input
            className="pdf-viewer__page-input"
            value={pageInput}
            inputMode="numeric"
            aria-label="Page number"
            onChange={(e) => setPageInput(e.target.value)}
            onBlur={submitPageInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitPageInput();
            }}
          />
          <span className="pdf-viewer__page-total">/ {numPages || '—'}</span>
        </span>

        <Button
          variant="icon"
          title="Next page"
          aria-label="Next page"
          disabled={pageNum >= numPages}
          onClick={() => goToPage(pageNum + 1)}
        >
          <Icon name="chevron-right" size={15} />
        </Button>

        <span className="pdf-viewer__spacer" />

        <Button
          variant="icon"
          title="Zoom out"
          aria-label="Zoom out"
          disabled={zoom <= MIN_SCALE}
          onClick={() => setZoom((s) => Math.max(MIN_SCALE, +(s - 0.15).toFixed(2)))}
        >
          <Icon name="minus" size={15} />
        </Button>
        <span className="pdf-viewer__zoom">{Math.round(zoom * 100)}%</span>
        <Button
          variant="icon"
          title="Zoom in"
          aria-label="Zoom in"
          disabled={zoom >= MAX_SCALE}
          onClick={() => setZoom((s) => Math.min(MAX_SCALE, +(s + 0.15).toFixed(2)))}
        >
          <Icon name="plus" size={15} />
        </Button>

        <a
          className="pdf-viewer__open-link"
          href={documentsService.fileUrl(docId)}
          target="_blank"
          rel="noopener noreferrer"
          title="Open in a new tab"
          aria-label="Open in a new tab"
        >
          <Icon name="external" size={15} />
        </a>
      </div>

      <div className="pdf-viewer__canvas-scroll" ref={scrollRef}>
        {loading ? (
          <Spinner size="sm" label="Loading document…" />
        ) : (
          <canvas ref={canvasRef} className="pdf-viewer__canvas" />
        )}
      </div>
    </div>
  );
}
