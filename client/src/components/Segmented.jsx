// Segmented toggle (e.g. RE | LE | BE, D | W | M | Y). RE is blue, LE orange.
export default function Segmented({ options, value, onChange, label, className = '', disabled = false }) {
  return (
    <span className={`segmented ${className}`} role="group" aria-label={label}>
      {options.map((o) => {
        const [val, text] = Array.isArray(o) ? o : [o, o];
        return (
          <button
            key={val}
            type="button"
            disabled={disabled}
            className={`${value === val ? 'on' : ''} ${val === 'RE' ? 'seg-re' : val === 'LE' ? 'seg-le' : ''}`}
            aria-pressed={value === val}
            onClick={() => onChange(val)}
          >
            {text}
          </button>
        );
      })}
    </span>
  );
}
