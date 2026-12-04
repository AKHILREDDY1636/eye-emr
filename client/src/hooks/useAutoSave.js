// Auto-save for a record edited in place (vision, Glass Rx).
//
//   const { value, setValue, status } = useAutoSave({ id, initialValue, initialVersion, send })
//
// - Saves ~800 ms after the LAST change (debounce).
// - At most ONE request in flight. Edits made while it is in flight are not
//   lost: when it returns, the newest value is sent next (latest wins);
//   intermediate values are skipped.
// - Sends the version the server last returned (optimistic locking).
//   409 STALE_VERSION → status 'conflict' ("Changed elsewhere — reload");
//   saving stops until the card is reloaded, so nobody's work is overwritten.
// - Network error → status 'offline' and retries with backoff (1, 2, 4, 8,
//   15 s…), always with the newest value.
// - Any other error (e.g. 400) → status 'error'; the next edit tries again.
// - send(value, version) must resolve to { version, … }; it may throw
//   { code: 'LOCAL_INVALID', message } to skip saving until the input is fixed.
// - Warns before leaving the page with unsaved changes, and flushes on unmount.
import { useCallback, useEffect, useRef, useState } from 'react';
import { backoff, useSave, wait } from './useSaveTracker.jsx';

export function useAutoSave({ id, initialValue, initialVersion, send, onSaved, delay = 800 }) {
  const { report, register } = useSave();
  const [value, setValueState] = useState(initialValue);
  const [status, setStatus] = useState({ state: 'idle' });

  const latest = useRef(initialValue);
  const version = useRef(initialVersion);
  const dirty = useRef(false);
  const inFlight = useRef(null);
  const stopped = useRef(false);
  const timer = useRef(null);
  const sendRef = useRef(send);
  const onSavedRef = useRef(onSaved);
  sendRef.current = send;
  onSavedRef.current = onSaved;

  const set = useCallback(
    (state, extra = {}) => {
      setStatus({ state, ...extra });
      report(id, {
        pending: state === 'saving' || state === 'pending',
        offline: state === 'offline',
        conflict: state === 'conflict',
        error: state === 'error' ? extra.message : null,
        ...(state === 'saved' ? { savedAt: new Date() } : {}),
      });
    },
    [id, report],
  );

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (stopped.current) return false;
    if (inFlight.current) {
      await inFlight.current;
      return flush(); // newer edits may have arrived meanwhile
    }
    if (!dirty.current) return true;

    const run = (async () => {
      for (let attempt = 0; ; attempt += 1) {
        const snapshot = latest.current; // always the newest value
        dirty.current = false;
        set('saving');
        try {
          const res = await sendRef.current(snapshot, version.current);
          version.current = res.version;
          set(dirty.current ? 'pending' : 'saved');
          onSavedRef.current?.(res);
          return true;
        } catch (err) {
          dirty.current = true; // not saved: keep it pending
          if (err.code === 'NETWORK_ERROR') {
            set('offline');
            await wait(backoff(attempt));
            continue;
          }
          if (err.code === 'STALE_VERSION') {
            stopped.current = true;
            set('conflict', { message: 'Changed elsewhere — reload' });
            return false;
          }
          set('error', { message: err.message });
          return false;
        }
      }
    })();
    inFlight.current = run;
    const ok = await run;
    inFlight.current = null;
    return ok && dirty.current ? flush() : ok;
  }, [set]);

  /**
   * Update the value. { save: false } is for display-only changes (e.g.
   * reformatting '2' as '+2.00'): the next real save still includes it.
   */
  const setValue = useCallback(
    (next, { save = true } = {}) => {
      const v = typeof next === 'function' ? next(latest.current) : next;
      latest.current = v;
      setValueState(v);
      if (stopped.current || !save) return;
      dirty.current = true;
      if (!inFlight.current) set('pending');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, delay);
    },
    [delay, flush, set],
  );

  useEffect(() => register(id, flush), [id, flush, register]);

  useEffect(() => {
    const warn = (e) => {
      if (dirty.current || inFlight.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      if (dirty.current && !stopped.current) flush(); // leaving the screen: save now
      report(id, { pending: false, offline: false, conflict: false, error: null });
    };
  }, [flush, id, report]);

  return { value, setValue, status, flush };
}
