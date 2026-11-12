// Sentiment via een woordenlijst (lexicon). Geen AI nodig, dus snel, gratis en voorspelbaar.
// Score: -1 (zeer negatief) … +1 (zeer positief); strength: 0 … 1 (hoe uitgesproken, ongeacht richting).
// Houdt rekening met ontkenningen ("not bullish"), versterkers ("very bullish") en crypto-jargon.
// Beperking: puur woordgebaseerd; sarcasme en context ziet het niet. Daarom weegt Pulse het sentiment
// samen met bronweging en aantal posts, en geeft het bij weinig data geen score.

const POSITIVE = {
  bullish: 2, bull: 1.5, moon: 1.5, mooning: 2, rally: 2, rallies: 2, surge: 2, surges: 2, soar: 2, soars: 2,
  breakout: 2, pump: 1, pumps: 1, gain: 1, gains: 1, rise: 1, rises: 1, rising: 1, jump: 1.5, jumps: 1.5,
  record: 1, ath: 2, adoption: 1.5, approve: 1.5, approved: 2, approval: 2, partnership: 1.5, launch: 1,
  upgrade: 1.5, accumulate: 1.5, accumulating: 1.5, buy: 1, buying: 1, long: 0.5, hodl: 1, undervalued: 1.5,
  strong: 1, strength: 1, recover: 1.5, recovery: 1.5, rebound: 1.5, optimistic: 1.5, positive: 1, profit: 1,
  profits: 1, inflows: 1.5, inflow: 1.5, support: 0.5, boost: 1, boosts: 1, win: 1, wins: 1, growth: 1,
  milestone: 1, outperform: 1.5, outperforms: 1.5, uptrend: 1.5, green: 0.5, bullrun: 2, integration: 1,
};

const NEGATIVE = {
  bearish: 2, bear: 1.5, crash: 2.5, crashes: 2.5, dump: 2, dumps: 2, dumping: 2, plunge: 2.5, plunges: 2.5,
  tumble: 2, tumbles: 2, drop: 1, drops: 1, fall: 1, falls: 1, falling: 1, slump: 2, selloff: 2,
  liquidation: 2, liquidations: 2, liquidated: 2, hack: 2.5, hacked: 2.5, exploit: 2, exploited: 2, scam: 2.5,
  rug: 2.5, rugpull: 3, fraud: 2.5, lawsuit: 2, sues: 2, sued: 2, ban: 2, bans: 2, banned: 2, crackdown: 2,
  investigation: 1.5, fear: 1.5, panic: 2, fud: 1.5, weak: 1, weakness: 1, decline: 1.5, declines: 1.5,
  loss: 1.5, losses: 1.5, outflows: 1.5, outflow: 1.5, sell: 1, selling: 1, short: 0.5, overvalued: 1.5,
  bankrupt: 3, bankruptcy: 3, insolvent: 3, delist: 2, delisted: 2, delisting: 2, rejected: 2, rejects: 2,
  downtrend: 1.5, red: 0.5, collapse: 2.5, risk: 0.5, warning: 1, warns: 1, concern: 1, concerns: 1, vulnerability: 1.5,
  stolen: 2.5, theft: 2.5, outage: 1.5, delay: 1, delayed: 1, postponed: 1, capitulation: 2, rekt: 2, bagholder: 1.5,
};

const NEGATIONS = new Set(['not', 'no', 'never', "isn't", "aren't", "won't", "don't", "doesn't", "didn't", "can't", 'without', 'hardly']);
const BOOSTERS = { very: 1.4, extremely: 1.6, hugely: 1.5, massive: 1.4, massively: 1.5, super: 1.3, highly: 1.3, strongly: 1.4 };
const DAMPENERS = { slightly: 0.6, somewhat: 0.7, mildly: 0.6, barely: 0.5, little: 0.7 };

const ALIASES = [
  [/\bto the moon\b/g, ' moon '],
  [/\ball[- ]time high\b/g, ' ath '],
  [/\bbull run\b/g, ' bullrun '],
  [/\brug pull\b/g, ' rugpull '],
  [/\bsell[- ]off\b/g, ' selloff '],
  [/🚀|📈|🟢|💎|🔥/gu, ' bullish '],
  [/📉|🔴|💀|⚠️/gu, ' bearish '],
];

export function tokenize(text) {
  let t = String(text ?? '').toLowerCase();
  for (const [re, rep] of ALIASES) t = t.replace(re, rep);
  return t.match(/[a-z][a-z'-]*/g) ?? [];
}

/** Zoekt een woord op, ook in vervoegde vorm (slumps, slumped, slumping → slump). */
function lookup(w) {
  const direct = POSITIVE[w] ?? (NEGATIVE[w] ? -NEGATIVE[w] : 0);
  if (direct || w.length < 5) return direct;
  const stems = [w.replace(/(ies)$/, 'y'), w.replace(/(es|s)$/, ''), w.replace(/(ed|ing)$/, ''), w.replace(/(ed|ing)$/, 'e')];
  for (const s of stems) {
    if (s === w) continue;
    const v = POSITIVE[s] ?? (NEGATIVE[s] ? -NEGATIVE[s] : 0);
    if (v) return v;
  }
  return 0;
}

/** @returns {{ score: number, strength: number, hits: number }} */
export function scoreSentiment(text) {
  const words = tokenize(text);
  let sum = 0;
  let hits = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const v = lookup(w);
    if (!v) continue;
    // Kijk 3 woorden terug naar ontkenning en versterker/verzwakker.
    let mult = 1;
    for (let k = 1; k <= 3 && i - k >= 0; k++) {
      const prev = words[i - k];
      if (NEGATIONS.has(prev)) mult *= -0.7;
      else if (BOOSTERS[prev]) mult *= BOOSTERS[prev];
      else if (DAMPENERS[prev]) mult *= DAMPENERS[prev];
    }
    sum += v * mult;
    hits++;
  }
  if (!hits) return { score: 0, strength: 0, hits: 0 };
  // tanh houdt de score tussen -1 en 1; twee sterke woorden geven ≈ 0,9.
  const score = Math.tanh(sum / 2.5);
  const strength = Math.min(1, hits / 4) * Math.min(1, Math.abs(score) + 0.2);
  return { score: Math.round(score * 1000) / 1000, strength: Math.round(strength * 1000) / 1000, hits };
}
