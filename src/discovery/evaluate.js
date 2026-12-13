// Radar voor nieuwe munten (fase 12): grof filteren en beoordelen. Pure functies, geen AI.
// Een nieuwe munt krijgt nooit "veilig" of "goed": hoogstens "interessant om te volgen".

import { scoreOf } from '../scam/analyze.js';

export const VERDICTS = {
  oplichting: '🔴 Waarschijnlijk oplichting',
  hoog_risico: '⚠️ Hoog risico',
  interessant: '🟡 Interessant om te volgen',
};
export const ALWAYS = 'De meeste nieuwe tokens verliezen binnen korte tijd het grootste deel van hun waarde.';

const usd = (v) => (v == null ? 'onbekend' : `$ ${Math.round(v).toLocaleString('nl-BE')}`);
const count = (v) => v.toLocaleString('nl-BE');

/** Grove filter op gegevens die één goedkope oproep oplevert. @returns {string|null} reden van afkeuren */
export function rejectReason(token, cfg, now = Date.now()) {
  if (!token) return 'Geen handelspaar (meer) gevonden.';
  const born = token.createdAt ?? token.bornAt;
  if (born && now - born > cfg.maxAgeHours * 3_600_000) return `Niet nieuw: het handelspaar is ouder dan ${Math.round(cfg.maxAgeHours / 24)} dagen.`;
  const low = [];
  for (const [label, value, min] of [
    ['Liquiditeit', token.liquidityUsd, cfg.filter.liquidityUsd],
    ['Volume per dag', token.volume24hUsd, cfg.filter.volume24hUsd],
  ]) {
    if (!(value >= min)) low.push(`${label} ${value == null ? 'onbekend' : `te laag: ${usd(value)}`} (minstens ${usd(min)}).`);
  }
  return low.length ? low.join(' ') : null;
}

/**
 * @param {object} p
 * @param {object} p.scam     uitslag van de scam-check
 * @param {object} p.token    samengevoegde marktgegevens
 * @param {number|null} p.holders
 * @param {string[]|null} p.exchanges  null = niet gecontroleerd
 * @param {{ count: number, sentiment: number|null }} p.mentions
 * @param {object} p.cfg      config.scoring.discovery
 * @param {number} p.strictness  door de leer-job verhoogde drempels (≥ 1)
 */
export function judge({ scam, token, holders = null, exchanges = null, mentions = { count: 0, sentiment: null }, cfg, strictness = 1 }) {
  const need = Object.fromEntries(Object.entries(cfg.interesting).map(([k, v]) => [k, v * strictness]));
  const bad = scam.checks.filter((c) => c.level === 'bad').map((c) => c.text);
  const warn = scam.checks.filter((c) => c.level === 'warn').map((c) => c.text);
  const short = [];
  // Elke munt van de radar is een paar dagen oud: de leeftijd telt hier niet mee (ze staat wel bij de risico's),
  // anders zou geen enkele nieuwe munt ooit 🟡 kunnen halen.
  const contract = scam.checks.filter((c) => c.key !== 'age');
  const score = scoreOf(contract);
  const fraud = contract.some((c) => c.key === 'honeypot' && c.level === 'bad') || score >= 60;
  if (scam.level === 'onbekend') short.push(scam.verdict);
  else if (score >= 30) short.push('De contractcontrole vond meerdere of zware rode vlaggen.');
  if (scam.checks.find((c) => c.key === 'honeypot')?.level === 'unknown') short.push('Niet na te gaan of je weer kunt verkopen.');
  if (!(token.liquidityUsd >= need.liquidityUsd)) short.push(`Liquiditeit ${usd(token.liquidityUsd)} is laag (voor 🟡 minstens ${usd(need.liquidityUsd)}).`);
  if (!(token.volume24hUsd >= need.volume24hUsd)) short.push(`Volume ${usd(token.volume24hUsd)} per dag is laag (voor 🟡 minstens ${usd(need.volume24hUsd)}).`);
  if (holders == null) short.push('Het aantal houders is onbekend.');
  else if (holders < need.holders) short.push(`Maar ${count(holders)} houders (voor 🟡 minstens ${count(Math.round(need.holders))}).`);
  if (!token.websites.length && !token.socials.length) short.push('Geen website of sociale media gevonden.');

  const verdict = fraud ? 'oplichting' : short.length ? 'hoog_risico' : 'interessant';
  const why = [
    `Liquiditeit ${usd(token.liquidityUsd)}, volume ${usd(token.volume24hUsd)} in 24 uur${holders == null ? '' : `, ${count(holders)} houders`}.`,
    token.websites.length || token.socials.length ? `Online aanwezig: ${[token.websites.length ? 'website' : null, token.socials.length ? 'sociale media' : null].filter(Boolean).join(' en ')} (niet nagekeken of die echt zijn).` : 'Geen website of sociale media.',
    exchanges == null ? 'Noteringen op exchanges konden niet gecontroleerd worden.' : exchanges.length ? `Genoteerd volgens CoinGecko: ${exchanges.slice(0, 5).join(', ')}.` : 'Nog niet genoteerd op exchanges die CoinGecko kent.',
    mentions.count ? `${mentions.count} vermelding(en) in nieuws en sociale media${mentions.sentiment == null ? '' : mentions.sentiment > 0.15 ? ', overwegend positief' : mentions.sentiment < -0.15 ? ', overwegend negatief' : ', gemengd'}.` : 'Niet genoemd in het verzamelde nieuws of de sociale media.',
  ];
  const risks = [...bad, ...short, ...warn];
  if (!risks.length) risks.push('Geen team of product gecontroleerd: de prijs kan puur op hype drijven.');
  return { verdict, why, risks: risks.slice(0, 6), advice: ALWAYS };
}

/** Na genoeg metingen de drempels voor 🟡 strenger (of weer losser, nooit onder de config). */
export function tuneStrictness(changes, current = 1, { minSamples = 20, step = 1.25, max = 3 } = {}) {
  if (changes.length < minSamples) return { strictness: current, median: null, changed: false };
  const sorted = [...changes].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const next = median <= -50 ? Math.min(max, current * step) : median >= -10 ? Math.max(1, current / step) : current;
  return { strictness: next, median, changed: next !== current };
}
