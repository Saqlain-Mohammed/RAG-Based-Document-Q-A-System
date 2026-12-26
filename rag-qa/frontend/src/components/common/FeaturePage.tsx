import type { ReactNode } from 'react';
import './FeaturePage.css';

export interface FeaturePageProps {
  /** Controls specific to this page — buttons, selects, exports. */
  toolbar: ReactNode;
  children: ReactNode;
  /** Analysis output benefits from a wider column than prose does. */
  wide?: boolean;
  /**
   * Give the children the whole panel instead of a scrolling measured column.
   * For content that manages its own height — a pair of PDF viewers, say —
   * where a max-width reading column would only shrink it.
   */
  fill?: boolean;
}

/**
 * Frame for the analysis pages (Facts, Timeline, Compare, Study).
 *
 * A toolbar and a content area. It used to also name the documents in play,
 * but the workspace's document bar now does that above every mode, and saying
 * it twice on the same screen just competed with the toolbar's own controls.
 */
export function FeaturePage({ toolbar, children, wide = true, fill = false }: FeaturePageProps) {
  return (
    <div className="feature-page">
      <div className="feature-page__toolbar">{toolbar}</div>
      {fill ? (
        <div className="feature-page__fill">{children}</div>
      ) : (
        <div className="feature-page__scroll">
          <div className={wide ? 'measure measure--wide' : 'measure'}>{children}</div>
        </div>
      )}
    </div>
  );
}
