import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/apiClient';

/**
 * Runs an async action and tracks loading/error/data for it.
 *
 * Exists so every panel does not re-implement the same four `useState` calls,
 * and so results from a superseded call cannot overwrite a newer one — each run
 * is tagged and stale completions are discarded.
 */
export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

export function useAsync<T, Args extends unknown[] = []>(
  action: (...args: Args) => Promise<T>,
  initial: T | null = null,
) {
  const [state, setState] = useState<AsyncState<T>>({
    data: initial,
    loading: false,
    error: null,
  });

  const runId = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (...args: Args): Promise<T | null> => {
      const id = ++runId.current;
      setState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const result = await action(...args);
        if (mounted.current && id === runId.current) {
          setState({ data: result, loading: false, error: null });
        }
        return result;
      } catch (err) {
        if (mounted.current && id === runId.current) {
          setState({ data: null, loading: false, error: errorMessage(err) });
        }
        return null;
      }
    },
    [action],
  );

  const setData = useCallback((data: T | null) => {
    setState((prev) => ({ ...prev, data }));
  }, []);

  const reset = useCallback(() => {
    runId.current++;
    setState({ data: initial, loading: false, error: null });
    // `initial` is intentionally captured once; callers pass a stable value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { ...state, run, setData, reset };
}
