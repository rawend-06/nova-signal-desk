// Getallen zoals je ze typt (Nederlands of Engels). Gedeeld door de formulieren en de chatherkenning.

/** "0,5" → 0.5 · "1.000" → 1000 · "1.234,5" → 1234.5 · "0.25" → 0.25 · onzin → null */
export function parseNumber(text) {
  let t = String(text ?? '').trim().replace(/\s/g, '');
  if (!/^\d+(?:[.,]\d+)*$/.test(t)) return null;
  if (t.includes(',') && t.includes('.')) {
    t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (t.includes(',')) t = t.match(/,/g).length > 1 ? t.replace(/,/g, '') : t.replace(',', '.');
  else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
