// Segmenten (munttype × marktfase) en "knoppen" die de leer-job (fase 8) mag bijstellen.
//
// Het geleerde model is een set VERMENIGVULDIGERS op de bestaande gewichten (standaard 1 = niets veranderd):
//   agent.<naam>    gewicht van een agent in de eindscore (radar, trendline, pulse en elke nieuwe agent)
//   trend.<factor>  gewicht van een factor binnen Trendline (trend, momentum/RSI, MACD, …)
//   risk.<factor>   gewicht van een risicofactor binnen Sentinel (volatiliteit, Fear & Greed, …)
// Per segment kan een eigen waarde gelden. Opzoeken gaat van specifiek naar algemeen:
//   "<type>|<fase>"  →  "<type>"  →  "alle"  →  1
import { FACTOR_KEYS } from '../analysis/technical.js';

export const TYPES = ['groot', 'meme'];
export const PHASES = ['stijgend', 'dalend', 'zijwaarts'];
export const SEGMENTS = ['alle', ...TYPES, ...TYPES.flatMap((t) => PHASES.map((p) => `${t}|${p}`))];
export const RISK_KEYS = ['volatility', 'liquidity', 'meme', 'btcTrend', 'fearGreed', 'unlock', 'macro', 'pumpDump', 'extremeMove'];
export const TREND_KEYS = FACTOR_KEYS;

export const coinType = (meme) => (meme ? 'meme' : 'groot');

/** BTC-trend (-1…+1) uit de Trendline-factoren van BTC: dezelfde bron als Sentinel. */
export function btcTrendOf(trendlineCoins) {
  const f = trendlineCoins?.BTC?.factors;
  if (!f) return null;
  const v = f.trend_1d ?? f.score_1d ?? f.trend_4h ?? null;
  return Number.isFinite(v) ? v : null;
}

/** Marktfase uit de BTC-trend: duidelijk boven/onder de EMA's = stijgend/dalend, anders zijwaarts. */
export function marketPhase(btcTrend) {
  if (!Number.isFinite(btcTrend)) return null;
  return btcTrend >= 0.4 ? 'stijgend' : btcTrend <= -0.4 ? 'dalend' : 'zijwaarts';
}

/** Volgorde van opzoeken voor een munt: van specifiek naar algemeen. */
export function lookupOrder(type, phase) {
  return [...(phase ? [`${type}|${phase}`] : []), type, 'alle'];
}

/** Vermenigvuldiger van een knop voor een segment (1 als er niets geleerd is). */
export function multiplierFor(params, type, phase, knob) {
  const m = params?.multipliers;
  if (!m) return 1;
  for (const seg of lookupOrder(type, phase)) {
    const v = m[seg]?.[knob];
    if (Number.isFinite(v)) return v;
  }
  return 1;
}

/** Waarde die een segment zou erven als het zelf nog niets geleerd heeft (ouder in de keten). */
export function inheritedMultiplier(params, segment, knob) {
  const [type, phase] = segment.split('|');
  const chain = segment === 'alle' ? ['alle'] : phase ? [segment, type, 'alle'] : [segment, 'alle'];
  for (const seg of chain) {
    const v = params?.multipliers?.[seg]?.[knob];
    if (Number.isFinite(v)) return v;
  }
  return 1;
}

/** Hoort een munt (type, fase) bij een segment? */
export function inSegment(segment, type, phase) {
  if (segment === 'alle') return true;
  const [t, p] = segment.split('|');
  return t === type && (!p || p === phase);
}

// ── Leesbare namen (Nederlands) ──
const AGENT_LABELS = {
  radar: 'Marktbeweging (Radar: 24u/7d)',
  trendline: 'Technische analyse (Trendline)',
  pulse: 'Sentiment uit nieuws en sociale media (Pulse)',
};
const TREND_LABELS = {
  trend: 'Trend (koers t.o.v. EMA 20/50/200)',
  structure: 'Marktstructuur (hogere/lagere toppen en bodems)',
  momentum: 'Momentum (RSI)',
  macd: 'MACD',
  bands: 'Bollinger Bands',
  divergence: 'RSI-divergentie',
  volume: 'Volume',
  levels: 'Steun en weerstand',
};
const RISK_LABELS = {
  volatility: 'volatiliteit',
  liquidity: 'lage liquiditeit',
  meme: 'meme-status',
  btcTrend: 'dalende BTC-trend',
  fearGreed: 'Fear & Greed-extremen',
  unlock: 'token-unlocks',
  macro: 'macro-events (CPI/Fed)',
  pumpDump: 'pump & dump',
  extremeMove: 'extreme 24u-beweging',
};
const INSIGHT_LABELS = {
  'info.fearGreed': 'Fear & Greed-index (hoog = hebzucht)',
  'info.sentiment': 'Sentiment-score (Pulse)',
  'info.mentionRatio': 'Mention-spike (vermeldingen t.o.v. normaal)',
  'info.rsi1d': 'RSI op de dagkaart',
  'info.change7d': 'Koersverandering laatste 7 dagen',
};

export function knobLabel(knob) {
  const [group, key] = [knob.slice(0, knob.indexOf('.')), knob.slice(knob.indexOf('.') + 1)];
  if (group === 'agent') return AGENT_LABELS[key] ?? `Agent ${key}`;
  if (group === 'trend') return TREND_LABELS[key] ?? key;
  if (group === 'risk') return `Risico: ${RISK_LABELS[key] ?? key}`;
  return INSIGHT_LABELS[knob] ?? knob;
}

export function segmentLabel(segment) {
  if (segment === 'alle') return 'alle munten';
  const [t, p] = segment.split('|');
  const type = t === 'meme' ? 'meme coins' : 'grote munten';
  return p ? `${type} in een ${p}e markt` : type;
}
