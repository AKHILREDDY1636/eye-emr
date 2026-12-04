// For small idempotent forms (review interval, surgery advice): call
// `write(value)` ~700 ms after the last change, through the screen's save
// tracker (one indicator, offline retry, writes in order, so the last
// change is the one that ends up stored). No Save button.
//
// `ready(value)` → false skips saving (e.g. a required field still empty).
// Returns { error } for the last failed attempt (business errors only).
import { useEffect, useRef, useState } from 'react';
import { useSave } from './useSaveTracker.jsx';

export function useDebouncedSave(value, write, { delay = 700, ready = () => true, enabled = true } = {}) {
  const { save } = useSave();
  const [error, setError] = useState('');
  const first = useRef(true);
  const writeRef = useRef(write);
  writeRef.current = write;
  const key = JSON.stringify(value);

  useEffect(() => {
    if (first.current) {
      first.current = false; // the initial value came from the server: nothing to save
      return undefined;
    }
    if (!enabled || !ready(value)) return undefined;
    const timer = setTimeout(() => {
      save(() => writeRef.current(value))
        .then(() => setError(''))
        .catch((err) => setError(err.details?.map((d) => d.message).join(', ') || err.message));
    }, delay);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key captures value
  }, [key, enabled]);

  return { error };
}
