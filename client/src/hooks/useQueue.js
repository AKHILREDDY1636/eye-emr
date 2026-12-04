// Today's queue board, refreshed every 5 s while the tab is visible.
// Each poll cancels the previous one (AbortController); polling stops while
// the page is hidden, so background tabs send no traffic.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

export const POLL_MS = 5000;

export function useQueue() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const timer = useRef(null);
  const ctrl = useRef(null);

  const stop = useCallback(() => {
    clearTimeout(timer.current);
    ctrl.current?.abort();
  }, []);

  const poll = useCallback(async () => {
    stop();
    ctrl.current = new AbortController();
    try {
      setData(await api('/api/queue', { signal: ctrl.current.signal }));
      setError('');
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message);
    }
    if (document.visibilityState === 'visible') timer.current = setTimeout(poll, POLL_MS);
  }, [stop]);

  useEffect(() => {
    const onVisibility = () => (document.visibilityState === 'visible' ? poll() : stop());
    document.addEventListener('visibilitychange', onVisibility);
    poll();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [poll, stop]);

  return { data, error };
}
