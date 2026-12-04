// Save state for a clinical screen (no Save buttons, §4).
//
// Two kinds of writers report here, and the stage bar shows ONE indicator:
//   save(fn)      one-off writes (add a complaint, an allergy, an IOP row).
//                 Chained, so they run in order; a network failure retries
//                 the same write with backoff; business errors (409/422)
//                 are thrown back to the card.
//   useAutoSave   records edited in place (vision, Glass Rx) report their
//                 own state via report(id, …) and register a flush function.
//
// Indicator precedence: conflict > not saved (error) > offline > saving > saved.
// flushAll() saves everything pending, e.g. before "Complete & send to Doctor".
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

const SaveContext = createContext(null);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** 1 s, 2 s, 4 s, 8 s, then every 15 s. */
export const backoff = (attempt) => Math.min(1000 * 2 ** attempt, 15000);

export function SaveProvider({ children }) {
  const [sources, setSources] = useState({}); // id → { pending, offline, conflict, error, savedAt }
  const flushers = useRef(new Map());
  const chain = useRef(Promise.resolve());

  const report = useCallback((id, patch) => {
    setSources((s) => ({ ...s, [id]: { ...s[id], ...patch } }));
  }, []);

  const register = useCallback((id, flush) => {
    flushers.current.set(id, flush);
    return () => flushers.current.delete(id);
  }, []);

  /** Resolves true when every autosave source has saved its latest value. */
  const flushAll = useCallback(async () => {
    const results = await Promise.all([...flushers.current.values()].map((f) => f()));
    await chain.current;
    return results.every(Boolean);
  }, []);

  const pendingWrites = useRef(0);
  const save = useCallback(
    (write) => {
      const run = async () => {
        pendingWrites.current += 1;
        report('writes', { pending: true });
        try {
          for (let attempt = 0; ; attempt += 1) {
            try {
              const result = await write();
              report('writes', { offline: false, savedAt: new Date() });
              return result;
            } catch (err) {
              if (err.code !== 'NETWORK_ERROR') throw err;
              report('writes', { offline: true });
              await wait(backoff(attempt));
            }
          }
        } finally {
          pendingWrites.current -= 1;
          if (pendingWrites.current === 0) report('writes', { pending: false });
        }
      };
      const result = chain.current.then(run, run);
      chain.current = result.catch(() => {});
      return result;
    },
    [report],
  );

  const summary = useMemo(() => {
    const all = Object.values(sources);
    const savedAt = all.reduce((max, s) => (s.savedAt && (!max || s.savedAt > max) ? s.savedAt : max), null);
    return {
      conflict: all.some((s) => s.conflict),
      error: all.find((s) => s.error)?.error ?? null,
      offline: all.some((s) => s.offline),
      pending: all.some((s) => s.pending),
      lastSavedAt: savedAt,
    };
  }, [sources]);

  const value = useMemo(() => ({ ...summary, save, report, register, flushAll }), [summary, save, report, register, flushAll]);
  return <SaveContext.Provider value={value}>{children}</SaveContext.Provider>;
}

export function useSave() {
  const ctx = useContext(SaveContext);
  if (!ctx) throw new Error('useSave must be used inside <SaveProvider>');
  return ctx;
}
