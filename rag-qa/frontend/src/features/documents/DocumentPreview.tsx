import { useEffect, useState } from 'react';
import { analysisService } from '@/services';
import { useToast } from '@/hooks';
import { Spinner } from '@/components/ui';
import { PdfViewer } from '@/components/common';
import { SuggestedQuestions } from './SuggestedQuestions';
import './DocumentPreview.css';

export interface DocumentPreviewProps {
  docId: string;
  onAskSuggested: (question: string) => void;
  /**
   * Set false when the workspace's own source panel is already showing this
   * document — two copies of the same PDF side by side is not a preview, it
   * is a bug that happens to render.
   */
  showPdf?: boolean;
}

/**
 * PDF preview with suggested questions underneath (F08).
 *
 * Renders through `PdfViewer` (pdf.js) rather than handing the file to an
 * `<iframe>` — the browser's own PDF plugin looked complete but its
 * markup/annotation toolbar was never wired to anything this app does, so
 * those controls did nothing. `PdfViewer` only offers controls that work.
 * Callers only render this once a single document is selected; the
 * nothing-selected state is `ChatWelcome`'s job, not this component's.
 */
export function DocumentPreview({ docId, onAskSuggested, showPdf = true }: DocumentPreviewProps) {
  const { notify } = useToast();
  const [questions, setQuestions] = useState<string[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let attempts = 0;
    setQuestions([]);
    setLoadingQuestions(true);
    async function load() {
      try {
        const result = await analysisService.getSuggestedQuestions(docId);
        if (cancelled) return;
        if (result.questions.length) setQuestions(result.questions);
        else if (++attempts < 12) timer = window.setTimeout(load, 5000);
      } catch {
        // Manual regeneration remains available on provider failure.
      } finally {
        if (!cancelled) setLoadingQuestions(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [docId]);

  async function regenerate() {
    setRegenerating(true);
    try {
      const result = await analysisService.regenerateSuggestedQuestions(docId);
      setQuestions(result.questions);
    } catch {
      notify("Could not refresh suggestions. You can still ask a question.", "error");
    } finally {
      setRegenerating(false);
    }
  }

  return (
    <div className="preview">
      {showPdf ? <PdfViewer docId={docId} className="preview__frame" /> : <div className="preview__spacer" />}
      <div className="preview__suggestions">
        {loadingQuestions ? (
          <Spinner size="sm" label="Loading suggestions…" />
        ) : (
          <SuggestedQuestions
            questions={questions}
            regenerating={regenerating}
            onAsk={onAskSuggested}
            onRegenerate={regenerate}
          />
        )}
      </div>
    </div>
  );
}
