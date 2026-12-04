// The one input pattern (§4): type, pick, Enter.
//
// - Suggestions load 250 ms after the last keystroke; a newer keystroke
//   aborts the older request (AbortController), so results never arrive
//   out of order.
// - Focusing the empty input loads the default items (the server returns
//   isDefault items for an empty query).
// - ↑/↓ move the highlight, Enter picks, Esc closes.
// - `renderDetails(item, { pick })` renders extra controls INSIDE the
//   highlighted row (e.g. duration + site for a complaint). Without it, a
//   click picks the item directly.
// - A lookup that failed while offline is re-run on the browser's 'online' event.
// - `onPick(item)` may return false (or a promise of false) to keep the
//   query, e.g. when a required detail is missing.
//
// `fetchItems(query, signal)` must be stable (useCallback), or every render
// would trigger a new request.
import { useEffect, useId, useRef, useState } from 'react';

function Highlight({ text, query }) {
  const i = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + query.length)}</mark>
      {text.slice(i + query.length)}
    </>
  );
}

export default function TypeAhead({
  label,
  placeholder,
  fetchItems,
  itemKey,
  itemLabel,
  onPick,
  renderDetails,
  disabled = false,
  emptyText = 'No matches',
}) {
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!open) return undefined;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        setItems(await fetchItems(query.trim(), ctrl.signal));
        setActive(0);
        setError('');
      } catch (err) {
        if (err.name !== 'AbortError') setError(err.message);
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query, open, fetchItems, refresh]);

  // A lookup that failed offline is retried as soon as the network is back.
  useEffect(() => {
    const onOnline = () => setRefresh((n) => n + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  async function pick(index = active) {
    const item = items[index];
    if (!item) return;
    const ok = await onPick(item, { query: query.trim() });
    if (ok === false) return;
    setQuery('');
    setRefresh((n) => n + 1);
    inputRef.current?.focus();
  }

  function onKeyDown(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpen(true);
      if (items.length === 0) return undefined;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      return setActive((a) => (a + step + items.length) % items.length);
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (open && items.length) pick();
      return undefined;
    }
    if (e.key === 'Escape') setOpen(false);
    return undefined;
  }

  // Close only when focus leaves the whole widget (detail controls included).
  function onBlur(e) {
    if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  }

  const activeId = open && items[active] ? `${id}-opt-${active}` : undefined;

  return (
    <div className="typeahead" onBlur={onBlur}>
      {label && (
        <label htmlFor={`${id}-input`} className="typeahead-label">
          {label}
        </label>
      )}
      <input
        id={`${id}-input`}
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder={placeholder}
        disabled={disabled}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      {open && (
        <div className="typeahead-pop">
          <ul id={listId} role="listbox" aria-label={label ?? placeholder}>
            {items.map((item, i) => (
              <li
                key={itemKey(item)}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'active' : undefined}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()} // keep focus in the input
                onClick={() => (renderDetails ? setActive(i) : pick(i))}
              >
                <span className="option-label">
                  <Highlight text={itemLabel(item)} query={query.trim()} />
                </span>
                {renderDetails && i === active && (
                  <span className="option-details" onMouseDown={(e) => e.stopPropagation()}>
                    {renderDetails(item, { pick: () => pick(i) })}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {!loading && items.length === 0 && <p className="typeahead-empty">{error || emptyText}</p>}
          {loading && items.length === 0 && <p className="typeahead-empty">Searching…</p>}
        </div>
      )}
    </div>
  );
}
