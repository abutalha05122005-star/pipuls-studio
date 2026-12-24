import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from './api';

/** Loads something when the screen opens, and again on request. Old answers never replace newer ones. */
export function useRemote<T>(load: () => Promise<T | undefined>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const latest = useRef(load);
  latest.current = load;

  const reload = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const next = await latest.current();
      if (mine === request.current && next !== undefined) {
        setData(next);
        setError('');
      }
    } catch (err) {
      if (mine === request.current) setError(messageOf(err));
    }
    if (mine === request.current) setLoading(false);
  }, []);
  useEffect(() => {
    setData(null);
    void reload();
    return () => void request.current++;
  }, deps);

  return { data, setData, error, loading, reload };
}
