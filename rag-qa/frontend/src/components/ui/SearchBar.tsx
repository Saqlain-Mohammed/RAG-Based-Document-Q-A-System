import { useEffect, useState } from 'react';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { Input } from './Field';

export interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  delayMs?: number;
}

/**
 * Debounced search input. Keeps its own immediate value so typing stays
 * responsive, and only reports upward once typing pauses.
 */
export function SearchBar({
  value,
  onChange,
  placeholder = 'Search…',
  label,
  delayMs = 250,
}: SearchBarProps) {
  const [draft, setDraft] = useState(value);
  const debounced = useDebouncedValue(draft, delayMs);

  useEffect(() => {
    if (debounced !== value) onChange(debounced);
    // `onChange` identity is not part of the condition to report.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  // Adopt external resets (e.g. "clear filters") without fighting the user.
  useEffect(() => {
    setDraft((current) => (current === value ? current : value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <Input
      type="search"
      value={draft}
      label={label}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      aria-label={label ?? placeholder}
    />
  );
}
