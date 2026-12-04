// Auto-save bookkeeping for clinical screens (no big Save button, §4).
//
// Cards wrap every write in `save(() => api(...))`. The tracker shows:
//   Saving…              while any write is in flight
//   Saved · HH:MM        after the last success
//   Offline – will retry when the network failed; the SAME write is retried
//                        every few seconds, in order, until it gets through
// Business errors (409, 422…) are NOT retried: they are thrown back to the
// card, which shows them next to the field.
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

const RETRY_MS = 3000;
const SaveContext = createContext(null);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function SaveProvider({ children }) {
  const [state, setState] = useState({ pending: 0, offline: false, lastSavedAt: null });
  // Writes run one after another, so a retried write never overtakes a later one.
  const chain = useRef(Promise.resolve());

  const save = useCallback((write) => {
    const run = async () => {
      setState((s) => ({ ...s, pending: s.pending + 1 }));
      try {
        for (;;) {
          try {
            const result = await write();
            setState((s) => ({ ...s, offline: false, lastSavedAt: new Date() }));
            return result;
          } catch (err) {
            if (err.code !== 'NETWORK_ERROR') throw err;
            setState((s) => ({ ...s, offline: true }));
            await wait(RETRY_MS);
          }
        }
      } finally {
        setState((s) => ({ ...s, pending: s.pending - 1 }));
      }
    };
    const result = chain.current.then(run, run);
    chain.current = result.catch(() => {});
    return result;
  }, []);

  const value = useMemo(() => ({ ...state, save }), [state, save]);
  return <SaveContext.Provider value={value}>{children}</SaveContext.Provider>;
}

export function useSave() {
  const ctx = useContext(SaveContext);
  if (!ctx) throw new Error('useSave must be used inside <SaveProvider>');
  return ctx;
}
