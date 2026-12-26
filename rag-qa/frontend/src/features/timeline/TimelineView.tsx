import { Badge, EmptyState } from '@/components/ui';
import { CitationPill } from '@/components/common';
import { joinClasses } from '@/lib/format';
import type { TimelineEvent } from '@/types';
import './TimelineView.css';

export interface TimelineViewProps {
  dated: TimelineEvent[];
  undated: TimelineEvent[];
}

function EventRow({ event }: { event: TimelineEvent }) {
  return (
    <li className={joinClasses('tl-event', `tl-event--${event.status}`)}>
      <p className="tl-event__date">{event.date || event.date_text || 'undated'}</p>
      <p className="tl-event__title">{event.title}</p>
      {event.description ? <p className="tl-event__description">{event.description}</p> : null}
      <div className="tl-event__meta">
        {event.status !== 'dated' ? (
          <Badge tone="warning">{event.status}</Badge>
        ) : null}
        {event.citations.map((citation) => (
          <CitationPill
            key={citation.chunk_id}
            docId={citation.doc_id || citation.document_id}
            page={citation.page_number}
          />
        ))}
        {event.status !== 'dated' && event.date_text ? (
          <span className="tl-event__aswritten">as written: "{event.date_text}"</span>
        ) : null}
      </div>
    </li>
  );
}

/**
 * F16: dated events sorted chronologically; relative/ambiguous ones shown
 * separately so an unresolved date is never mistaken for a real calendar date.
 */
export function TimelineView({ dated, undated }: TimelineViewProps) {
  if (dated.length === 0 && undated.length === 0) {
    return (
      <EmptyState icon="calendar" title="No dates found" description="No dates or deadlines were found in this document." />
    );
  }

  return (
    <div className="timeline-view">
      {dated.length > 0 ? (
        <section>
          <h2 className="timeline-view__heading">Dated events</h2>
          <ul className="timeline">
            {dated.map((event, index) => (
              <EventRow key={`${event.title}-${index}`} event={event} />
            ))}
          </ul>
        </section>
      ) : null}

      {undated.length > 0 ? (
        <section>
          <h2 className="timeline-view__heading">Relative or unclear dates — shown as written</h2>
          <ul className="timeline">
            {undated.map((event, index) => (
              <EventRow key={`${event.title}-${index}`} event={event} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
