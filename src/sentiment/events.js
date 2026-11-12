// Events uit nieuwskoppen: token-unlocks, conferenties, macro-data (CPI, Fed) en dergelijke.
// De datum van het event wordt alleen ingevuld als ze duidelijk in de tekst staat; anders blijft ze leeg
// (we gokken niet).

const RULES = [
  { kind: 'unlock', re: /\b(token )?unlocks?\b|\bvesting\b|\bcliff\b/i },
  { kind: 'macro', re: /\b(cpi|ppi|pce|fomc|fed(?:eral reserve)?|rate (?:cut|hike|decision)|jobs report|nonfarm|inflation (?:data|report))\b/i },
  { kind: 'conference', re: /\b(conference|summit|consensus 20\d\d|bitcoin 20\d\d|token2049|ethcc|devcon|breakpoint|hackathon)\b/i },
  { kind: 'upgrade', re: /\b(hard fork|mainnet|halving|upgrade scheduled|upcoming upgrade)\b/i },
  { kind: 'listing', re: /\b(will list|to list|listing on|etf decision|etf deadline)\b/i },
];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthIdx = (name) => MONTHS.indexOf(name.toLowerCase().slice(0, 3));
const MON = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';

/** Zoekt een datum als "December 18", "18 Dec", "2026-12-18"; geeft epoch-ms (UTC) of null. `ref` = publicatietijd. */
export function extractEventDate(text, ref) {
  const s = String(text);
  let y = null;
  let mo;
  let d;
  let m = s.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  else if ((m = s.match(new RegExp(`\\b(${MON})[a-z]*\\.? (\\d{1,2})(?:st|nd|rd|th)?(?:,? (20\\d\\d))?\\b`, 'i')))) {
    [mo, d, y] = [monthIdx(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null];
  } else if ((m = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MON})[a-z]*\\.?(?:,? (20\\d\\d))?\\b`, 'i')))) {
    [d, mo, y] = [Number(m[1]), monthIdx(m[2]), m[3] ? Number(m[3]) : null];
  } else return null;
  if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
  if (y == null) {
    y = new Date(ref).getUTCFullYear();
    // Zonder jaar: ligt de datum al ruim voorbij, dan bedoelt de tekst waarschijnlijk volgend jaar.
    if (Date.UTC(y, mo, d) < ref - 30 * 864e5) y += 1;
  }
  const t = Date.UTC(y, mo, d);
  return Number.isNaN(t) ? null : t;
}

/**
 * @param {{ id: string, kind: string, source: string, title?: string, text: string, url?: string, ts: number }} post
 * @param {string[]} coins  in de post herkende munten
 */
export function detectEvents(post, coins) {
  // Enkel betrouwbare nieuwsbronnen leveren events; sociale posts zijn te ruisgevoelig.
  if (post.kind !== 'rss' && post.kind !== 'cryptopanic') return [];
  const hay = `${post.title ?? ''}. ${post.text}`;
  const rule = RULES.find((r) => r.re.test(hay));
  if (!rule) return [];
  // Macro-events gelden voor de hele markt; de rest voor de genoemde munt(en).
  const targets = rule.kind === 'macro' || coins.length === 0 ? [null] : coins.slice(0, 3);
  const eventAt = extractEventDate(hay, post.ts);
  return targets.map((coin) => ({
    id: `${post.id}|${coin ?? '*'}`,
    kind: rule.kind,
    coin,
    title: String(post.title || post.text).slice(0, 200),
    url: post.url ?? null,
    source: post.source,
    ts: post.ts,
    eventAt,
  }));
}
