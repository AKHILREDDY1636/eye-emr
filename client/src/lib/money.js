// Money arrives as integer paise; it is formatted here only, never computed in floats.
const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 0 });

/** 250000 → '₹2,500'; 250050 → '₹2,500.5'. */
export function formatPaise(paise) {
  if (paise === null || paise === undefined) return '—';
  const rupees = Math.trunc(paise / 100);
  const rest = Math.abs(paise % 100);
  return `₹${inr.format(rupees)}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}
