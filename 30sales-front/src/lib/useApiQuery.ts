import { useCallback, useEffect, useRef, useState } from 'react';

export interface ApiQueryResult<T> {
  data: T | null;
  loading: boolean;
  error: boolean;
  refresh: () => Promise<void>;
}

/**
 * Manages the loading/error/data lifecycle for an API call.
 *
 * Pass a stable fetcher reference (via useCallback) to control when the query re-runs.
 * The query fires once on mount and again whenever `fetcher` identity changes.
 *
 * @example
 * const fetcher = useCallback(() => api.audit.list(params), [params])
 * const { data, loading, error, refresh } = useApiQuery(fetcher)
 */
export function useApiQuery<T>(fetcher: () => Promise<T>): ApiQueryResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const revisionRef = useRef(0);

  const refresh = useCallback(async () => {
    const revision = ++revisionRef.current;
    setLoading(true);
    setError(false);
    try {
      const result = await fetcher();
      if (revision !== revisionRef.current) return;
      setData(result);
    } catch {
      if (revision === revisionRef.current) setError(true);
    } finally {
      if (revision === revisionRef.current) setLoading(false);
    }
  }, [fetcher]);

  useEffect(() => { void refresh(); }, [refresh]);

  return { data, loading, error, refresh };
}
