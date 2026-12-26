import { useCallback, useState } from 'react';

/**
 * State persisted to localStorage.
 *
 * Every access is guarded: storage throws in private-browsing modes and when
 * site data is blocked, and a preference failing to persist must never take the
 * page down with it.
 */
export function useLocalStorage<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });

  const update = useCallback(
    (next: T | ((current: T) => T)) => {
      setValue((current) => {
        const resolved = typeof next === 'function' ? (next as (c: T) => T)(current) : next;
        try {
          window.localStorage.setItem(key, JSON.stringify(resolved));
        } catch {
          // Preference is not persisted; the session still works.
        }
        return resolved;
      });
    },
    [key],
  );

  return [value, update] as const;
}
