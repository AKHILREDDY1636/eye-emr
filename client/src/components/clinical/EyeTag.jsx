// Eye label: RE blue, LE orange, always RE/LE/BE (never OD/OS, §4).
export default function EyeTag({ eye }) {
  if (!eye) return null;
  const cls = eye === 'RE' ? 'eye-re' : eye === 'LE' ? 'eye-le' : 'eye-other';
  return <span className={`eye-tag ${cls}`}>{eye}</span>;
}
