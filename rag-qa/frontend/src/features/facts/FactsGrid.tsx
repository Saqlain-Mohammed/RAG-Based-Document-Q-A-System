import { EmptyState } from '@/components/ui';
import { FactCard } from './FactCard';
import type { ExtractionField } from '@/types';
import './FactsGrid.css';

export interface FactsGridProps {
  docId: string;
  fields: ExtractionField[];
  onSave: (field: string, value: string) => Promise<void>;
  onRestore: (field: string) => Promise<void>;
}

export function FactsGrid({ docId, fields, onSave, onRestore }: FactsGridProps) {
  if (fields.length === 0) {
    return (
      <EmptyState
        icon="grid"
        title="No facts extracted yet"
        description='Click "Extract facts" to pull structured fields from this document.'
      />
    );
  }

  return (
    <div className="facts-grid">
      {fields.map((field) => (
        <FactCard key={field.field} docId={docId} field={field} onSave={onSave} onRestore={onRestore} />
      ))}
    </div>
  );
}
