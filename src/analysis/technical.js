// Technische analyse van één munt op één timeframe, en de combinatie van meerdere timeframes.
// Pure functies: candles in, snapshot + deelscore (-100…+100) + redenen (Nederlands) uit.
import { ema, rsi, macd, bollinger, atr, volumeRatio, last } from './indicators.js';
import { swingPoints, marketStructure, supportResistance, detectDivergence } from './structure.js';

export const MIN_CANDLES = 60; // onder dit aantal geven we geen oordeel
export const TF_WEIGHTS = { '1d': 0.45, '4h': 0.35, '1h': 0.2 }; // hogere timeframe weegt zwaarder

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const fmt = (v) => (v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(2) : v.toPrecision(3));

// Gewicht van elke deelfactor in de score van één timeframe (som = 1).
// De leer-job (fase 8) kan deze per munttype/marktfase bijstellen met een vermenigvuldiger (zie src/learning/).
export const FACTOR_WEIGHTS = Object.freeze({ trend: 0.3, structure: 0.15, momentum: 0.2, macd: 0.15, bands: 0.05, divergence: 0.05, volume: 0.05, levels: 0.05 });
export const FACTOR_KEYS = Object.keys(FACTOR_WEIGHTS);

/**
 * Score (-100…+100) van één timeframe uit de factoren (elk -1…+1). Ontbrekende factoren tellen niet mee.
 * Gedeeld door de analyse en de leer-job, zodat die een oud signaal exact kan narekenen met andere gewichten.
 * @param {Record<string, number|null|undefined>} f
 * @param {Record<string, number>} [weights]  standaard FACTOR_WEIGHTS
 */
export function scoreFromFactors(f, weights = FACTOR_WEIGHTS) {
  let wSum = 0;
  let sum = 0;
  for (const k of FACTOR_KEYS) {
    const w = weights[k] ?? FACTOR_WEIGHTS[k];
    if (f[k] == null || !(w > 0)) continue;
    sum += w * clamp(f[k], -1, 1);
    wSum += w;
  }
  return round(wSum > 0 ? clamp((sum / wSum) * 100, -100, 100) : 0, 1);
}

/**
 * Combineert de scores van meerdere timeframes: gewogen gemiddelde (hogere timeframe zwaarder),
 * versterkt of gedempt door de onderlinge overeenstemming.
 * @param {Record<string, number>} scores  bv. { '1d': 40, '4h': 12 } (enkel beschikbare timeframes)
 * @returns {null | { score: number, baseScore: number, agreement: number|null }}
 */
export function combineTfScores(scores) {
  const entries = Object.entries(scores).filter(([tf, s]) => TF_WEIGHTS[tf] && Number.isFinite(s));
  if (!entries.length) return null;
  const wTotal = entries.reduce((s, [tf]) => s + TF_WEIGHTS[tf], 0);
  const baseScore = entries.reduce((s, [tf, v]) => s + TF_WEIGHTS[tf] * v, 0) / wTotal;
  // Overeenstemming: gewogen aandeel dat dezelfde kant op wijst (zwakke scores < 10 tellen niet mee).
  const dirs = entries.filter(([, v]) => Math.abs(v) >= 10);
  let agreement = null; // -1 (tegenstrijdig) … +1 (eensgezind)
  if (entries.length >= 2 && dirs.length >= 2) {
    const wDirs = dirs.reduce((s, [tf]) => s + TF_WEIGHTS[tf], 0);
    const net = dirs.reduce((s, [tf, v]) => s + TF_WEIGHTS[tf] * Math.sign(v), 0);
    agreement = (Math.abs(net) / wDirs) * 2 - 1;
  }
  const score = clamp(baseScore * (1 + 0.15 * (agreement ?? 0)), -100, 100);
  return { score: round(score, 1), baseScore, agreement, dirs: dirs.map(([tf]) => tf) };
}

/**
 * @param {{ time:number, open:number, high:number, low:number, close:number, volume:number }[]} candles  oud → nieuw
 * @param {string} tf  '1h' | '4h' | '1d' (alleen voor de teksten)
 * @param {{ weights?: Record<string, number> }} [opts]  gewichten van de factoren (standaard FACTOR_WEIGHTS)
 * @returns {null | { tf, price, indicators, trend, levels, divergence, factors, score, confidence, pros, cons, warnings }}
 */
export function analyzeTimeframe(candles, tf = '1d', { weights = FACTOR_WEIGHTS } = {}) {
  if (!Array.isArray(candles) || candles.length < MIN_CANDLES) return null;

  const closes = candles.map((c) => c.close);
  const n = candles.length - 1;
  const price = closes[n];

  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsiArr = rsi(closes, 14);
  const m = macd(closes);
  const bb = bollinger(closes);
  const atrArr = atr(candles);
  const vol = volumeRatio(candles.map((c) => c.volume));

  const swings = swingPoints(candles);
  const structure = marketStructure(swings);
  const levels = supportResistance(candles, swings);
  const divergence = detectDivergence(candles, swings, rsiArr);

  const ind = {
    rsi: round(last(rsiArr), 1),
    macd: round(last(m.macd), 6),
    macdSignal: round(last(m.signal), 6),
    macdHist: round(last(m.histogram), 6),
    ema20: last(ema20),
    ema50: last(ema50),
    ema200: last(ema200),
    bbUpper: last(bb.upper),
    bbLower: last(bb.lower),
    bbPercentB: round(last(bb.percentB), 2),
    atr: last(atrArr),
    volumeRatio: round(last(vol), 2),
  };
  const atrNow = ind.atr;
  const hasEma200 = ind.ema200 != null;
  const warnings = [];
  if (!hasEma200) warnings.push(`${tf}: te weinig candles voor EMA200 (${candles.length}/200)`);

  const pros = [];
  const cons = [];
  const f = {}; // factoren, elk -1…+1

  // ── Trend: koers t.o.v. EMA's ──
  let trend = 0;
  if (hasEma200) trend += price > ind.ema200 ? 0.5 : -0.5;
  if (ind.ema50 != null) trend += price > ind.ema50 ? 0.25 : -0.25;
  if (ind.ema20 != null && ind.ema50 != null) trend += ind.ema20 > ind.ema50 ? 0.25 : -0.25;
  f.trend = hasEma200 ? trend : trend * 0.5; // zonder EMA200 minder zeker
  if (hasEma200) (price > ind.ema200 ? pros : cons).push(`Koers ${price > ind.ema200 ? 'boven' : 'onder'} EMA200 (${tf})`);
  if (ind.ema20 != null && ind.ema50 != null)
    (ind.ema20 > ind.ema50 ? pros : cons).push(`EMA20 ${ind.ema20 > ind.ema50 ? 'boven' : 'onder'} EMA50 (${tf})`);

  // ── Structuur: hogere toppen/bodems ──
  f.structure = structure.trend === 'up' ? 1 : structure.trend === 'down' ? -1 : 0;
  if (structure.trend === 'up') pros.push(`Hogere toppen en hogere bodems (${tf})`);
  if (structure.trend === 'down') cons.push(`Lagere toppen en lagere bodems (${tf})`);

  // ── Momentum: RSI (overbought/oversold als waarschuwing, gezonde zone als plus) ──
  const r = ind.rsi;
  if (r != null) {
    if (r >= 70) {
      f.momentum = -clamp(0.2 + ((r - 70) / 30) * 0.3, 0.2, 0.5); // bewust mild: in een sterke trend blijft RSI lang extreem
      cons.push(`RSI ${tf} = ${Math.round(r)} (overbought)`);
    } else if (r <= 30) {
      f.momentum = clamp(0.2 + ((30 - r) / 30) * 0.3, 0.2, 0.5);
      pros.push(`RSI ${tf} = ${Math.round(r)} (oversold, mogelijk herstel)`);
    } else {
      f.momentum = (r - 50) / 20 * 0.6; // 50–70 licht positief, 30–50 licht negatief
      if (r >= 55) pros.push(`RSI ${tf} = ${Math.round(r)} (positief momentum)`);
      else if (r <= 45) cons.push(`RSI ${tf} = ${Math.round(r)} (zwak momentum)`);
    }
  }

  // ── MACD: ligging t.o.v. signaallijn + richting van het histogram ──
  if (ind.macdHist != null && atrNow) {
    const prevHist = m.histogram[n - 1];
    const rising = prevHist != null && ind.macdHist > prevHist;
    const strength = clamp(Math.abs(ind.macdHist) / (atrNow * 0.15), 0, 1);
    f.macd = (ind.macdHist > 0 ? 1 : -1) * (0.5 + 0.5 * strength) * (rising === ind.macdHist > 0 ? 1 : 0.5);
    if (ind.macdHist > 0) pros.push(`MACD ${tf} boven signaallijn${rising ? ' en stijgend' : ''}`);
    else cons.push(`MACD ${tf} onder signaallijn${rising ? '' : ' en dalend'}`);
  }

  // ── Bollinger: aan de rand = uitgerekt (tegenovergesteld teken, zwak gewicht) ──
  if (ind.bbPercentB != null) {
    f.bands = clamp(-(ind.bbPercentB - 0.5) * 2, -1, 1) * (ind.bbPercentB > 1 || ind.bbPercentB < 0 ? 1 : 0.3);
    if (ind.bbPercentB > 1) cons.push(`Koers boven bovenste Bollinger Band (${tf}), uitgerekt`);
    if (ind.bbPercentB < 0) pros.push(`Koers onder onderste Bollinger Band (${tf}), mogelijk oververkocht`);
  }

  // ── Divergentie ──
  if (divergence) {
    f.divergence = divergence.type === 'bullish' ? 1 : -1;
    (divergence.type === 'bullish' ? pros : cons).push(
      divergence.type === 'bullish'
        ? `Bullish RSI-divergentie (${tf}): prijs lagere bodem, RSI hogere bodem`
        : `Bearish RSI-divergentie (${tf}): prijs hogere top, RSI lagere top`,
    );
  } else f.divergence = 0;

  // ── Volume: bevestigt de richting van de laatste candle ──
  if (ind.volumeRatio != null) {
    const dir = candles[n].close >= candles[n].open ? 1 : -1;
    f.volume = clamp((ind.volumeRatio - 1) / 1.5, -0.5, 1) * dir * (ind.volumeRatio >= 1 ? 1 : 0.3);
    if (ind.volumeRatio >= 1.8) (dir > 0 ? pros : cons).push(`Hoog volume (${ind.volumeRatio}× gemiddelde) bij ${dir > 0 ? 'stijgende' : 'dalende'} candle (${tf})`);
  }

  // ── Steun/weerstand: dichtbij steun = plus, dichtbij weerstand = min (in ATR) ──
  f.levels = 0;
  if (atrNow) {
    const s = levels.support[0];
    const res = levels.resistance[0];
    const dS = s ? (price - s.price) / atrNow : null;
    const dR = res ? (res.price - price) / atrNow : null;
    if (dS != null && dS <= 1.5) {
      f.levels += 0.6;
      pros.push(`Koers vlak boven steun ${fmt(s.price)} (${tf}, ${s.touches}× getest)`);
    }
    if (dR != null && dR <= 1.5) {
      f.levels -= 0.6;
      cons.push(`Koers vlak onder weerstand ${fmt(res.price)} (${tf}, ${res.touches}× getest)`);
    }
    f.levels = clamp(f.levels, -1, 1);
  }

  // ── Score + betrouwbaarheid ──
  // Eerst afronden: de leer-job rekent later met dezelfde (opgeslagen) afgeronde factoren.
  const factors = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, round(v, 3)]));
  const score = scoreFromFactors(factors, weights);

  // Betrouwbaarheid: genoeg data + hoe eensgezind de belangrijkste factoren zijn.
  const main = [f.trend, f.structure, f.momentum, f.macd].filter((v) => v != null && Math.abs(v) > 0.05);
  const agree = main.length ? Math.abs(main.reduce((s, v) => s + Math.sign(v), 0)) / main.length : 0;
  const dataQuality = hasEma200 ? 1 : 0.6;
  const confidence = clamp((0.25 + 0.55 * agree) * dataQuality, 0.05, 0.9);

  return {
    tf,
    price,
    indicators: ind,
    trend: { structure: structure.trend, aboveEma200: hasEma200 ? price > ind.ema200 : null },
    levels,
    divergence,
    factors,
    score,
    confidence: round(confidence, 3),
    pros,
    cons,
    warnings,
  };
}

/**
 * Combineert de analyses van meerdere timeframes tot één deelscore voor de munt.
 * Multi-timeframe-overeenstemming is een extra factor: wijzen alle timeframes dezelfde kant op,
 * dan stijgt de betrouwbaarheid (en wordt de score iets versterkt); spreken ze elkaar tegen,
 * dan daalt de betrouwbaarheid en wordt de score gedempt.
 * @param {Record<string, ReturnType<typeof analyzeTimeframe>>} byTf  bv. { '1h': {...}, '4h': null, '1d': {...} }
 */
export function combineTimeframes(byTf) {
  const entries = Object.entries(byTf).filter(([tf, a]) => a && TF_WEIGHTS[tf]);
  if (!entries.length) return null;

  const wTotal = entries.reduce((s, [tf]) => s + TF_WEIGHTS[tf], 0);
  const baseConf = entries.reduce((s, [tf, a]) => s + TF_WEIGHTS[tf] * a.confidence, 0) / wTotal;
  const { score, baseScore, agreement, dirs: dirTfs } = combineTfScores(Object.fromEntries(entries.map(([tf, a]) => [tf, a.score])));
  const dirs = entries.filter(([tf]) => dirTfs.includes(tf));

  const adj = agreement == null ? 0 : agreement;
  const confidence = clamp(baseConf * (1 + 0.2 * adj) * (entries.length === 1 ? 0.8 : 1), 0.05, 0.95);

  const pros = [];
  const cons = [];
  const warnings = [];
  if (agreement != null && agreement >= 0.99) {
    const up = baseScore > 0;
    (up ? pros : cons).push(`Alle timeframes (${dirs.map(([tf]) => tf).join(', ')}) wijzen dezelfde kant op`);
  } else if (agreement != null && agreement <= 0.2) {
    warnings.push(`Timeframes spreken elkaar tegen (${entries.map(([tf, a]) => `${tf}: ${a.score > 0 ? '+' : ''}${Math.round(a.score)}`).join(', ')})`);
  }

  // Redenen: eerst van de zwaarste timeframe; max. 8 per lijst om de rapporten leesbaar te houden.
  const ordered = [...entries].sort((a, b) => TF_WEIGHTS[b[0]] - TF_WEIGHTS[a[0]]);
  for (const [, a] of ordered) {
    pros.push(...a.pros);
    cons.push(...a.cons);
    warnings.push(...a.warnings);
  }
  const missingTf = Object.keys(TF_WEIGHTS).filter((tf) => !byTf[tf]);
  if (missingTf.length) warnings.push(`Geen of te weinig candles voor: ${missingTf.join(', ')}`);

  // Ruwe factoren voor de leer-job (fase 8): per timeframe de deelscore en factoren.
  const factors = { mtf_agreement: agreement ?? 0 };
  for (const [tf, a] of entries) {
    factors[`score_${tf}`] = a.score / 100;
    for (const [k, v] of Object.entries(a.factors)) factors[`${k}_${tf}`] = v;
    if (a.indicators.rsi != null) factors[`rsi_${tf}`] = (a.indicators.rsi - 50) / 50;
  }

  return {
    score,
    confidence: round(confidence, 3),
    pros: pros.slice(0, 8),
    cons: cons.slice(0, 8),
    warnings: warnings.slice(0, 8),
    factors,
    agreement: agreement == null ? null : round(agreement, 2),
  };
}
