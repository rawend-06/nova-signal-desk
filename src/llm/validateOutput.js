// Controle van AI-tekst: de LLM mag interpreteren, maar geen cijfers verzinnen en geen ander advies geven.

const NUM_RE = /-?\d+(?:[.,]\d+)*/g;

/** Alle getallen uit een (geneste) invoer, plus gangbare schrijfwijzen (procenten, afgerond). */
export function allowedNumbers(input) {
  const out = [];
  const walk = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out.push(v, Math.abs(v));
      if (Math.abs(v) <= 1) out.push(v * 100, Math.abs(v) * 100); // 0,52 → 52 %
    } else if (typeof v === 'string') {
      for (const m of v.match(NUM_RE) ?? []) for (const x of interpretations(m)) out.push(x, Math.abs(x));
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(input);
  return out;
}

/** "1.234,5" / "1,5" / "1.5" / "65,000" → mogelijke waarden (Nederlandse en Engelse notatie). */
function interpretations(token) {
  const t = token.replace(/^-/, '');
  const sign = token.startsWith('-') ? -1 : 1;
  const cands = new Set([
    Number(t.replace(/,/g, '.')), // 1,5 → 1.5
    Number(t.replace(/\./g, '').replace(',', '.')), // 1.234,5 → 1234.5
    Number(t.replace(/,/g, '')), // 65,000 → 65000
  ]);
  return [...cands].filter(Number.isFinite).map((x) => sign * x);
}

/** Klopt een getal (binnen een kleine afrondingsmarge) met iets uit de invoer? */
function matches(x, allowed) {
  return allowed.some((a) => {
    const tol = Math.max(0.051, Math.abs(a) * 0.006); // 0,6 % of afronding op 1 decimaal
    return Math.abs(Math.abs(x) - Math.abs(a)) <= tol;
  });
}

/**
 * @returns {string[]} getallen in de tekst die niet in de invoer staan (kleine gehele getallen ≤ 10 mogen altijd,
 *          bv. "3 redenen", "1–7 dagen")
 */
export function unknownNumbers(text, allowed) {
  const bad = [];
  for (const m of String(text).match(NUM_RE) ?? []) {
    const cands = interpretations(m);
    if (cands.some((x) => Number.isInteger(x) && Math.abs(x) <= 10)) continue;
    if (!cands.some((x) => matches(x, allowed))) bad.push(m);
  }
  return [...new Set(bad)];
}

const ADVICE_WORDS = ['KOPEN OVERWEGEN', 'WACHTEN', 'VERMIJDEN'];

/**
 * Controleert een tekst tegen de invoer. Geeft een lijst met problemen (leeg = in orde).
 * @param {string} text
 * @param {{ allowed: number[], advice?: string|null, minLength?: number, maxLength?: number }} opts
 */
export function checkText(text, { allowed, advice = null, minLength = 30, maxLength = 1500 }) {
  const problems = [];
  const t = String(text ?? '').trim();
  if (t.length < minLength) problems.push('tekst te kort');
  if (t.length > maxLength) problems.push('tekst te lang');
  const bad = unknownNumbers(t, allowed);
  if (bad.length) problems.push(`verzonnen cijfers: ${bad.slice(0, 5).join(', ')}`);
  if (advice) {
    const other = ADVICE_WORDS.filter((w) => w !== advice && t.includes(w));
    if (other.length) problems.push(`noemt een ander advies (${other.join(', ')})`);
  }
  if (/[一-鿿]|<\/?[a-z]+>/i.test(t)) problems.push('vreemde tekens of HTML');
  return problems;
}
