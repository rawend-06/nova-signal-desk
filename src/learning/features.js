// Kenmerken van een signaal: een kleine momentopname van alles wat de eindscore bepaalde.
// Wordt bij elk signaal bewaard (kolom signals.features_json), zodat de leer-job een oud signaal
// later kan NAREKENEN met andere gewichten — ook als de ruwe agent-resultaten al opgeschoond zijn.
// Daarnaast een paar losse cijfers (Fear & Greed, sentiment, …) die enkel gemeten worden.
import { combineRisk } from '../agents/sentinel.js';
import { FACTOR_WEIGHTS, scoreFromFactors, combineTfScores } from '../analysis/technical.js';
import { multiplierFor, RISK_KEYS, TREND_KEYS } from './segments.js';

export const FEATURES_VERSION = 1;
const TFS = ['1h', '4h', '1d'];
const r3 = (v) => Math.round(v * 1000) / 1000;
const num = (v) => (Number.isFinite(v) ? r3(v) : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Per timeframe de Trendline-factoren uit de platte factoren (`trend_1d`, `macd_4h`, …). */
export function trendlineTimeframes(factors) {
  const out = {};
  for (const tf of TFS) {
    if (!Number.isFinite(factors?.[`score_${tf}`])) continue; // timeframe niet beschikbaar
    const f = {};
    for (const k of TREND_KEYS) if (Number.isFinite(factors[`${k}_${tf}`])) f[k] = factors[`${k}_${tf}`];
    out[tf] = f;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * @param {object} p
 * @param {string} p.coin
 * @param {{type:string, phase:string|null, btcTrend:number|null}} p.segment
 * @param {{agent:string, score:number, confidence:number}[]} p.contributors  (zonder risico-agent)
 * @param {Record<string, number>} p.baseWeights  gewicht per agent VÓÓR de geleerde vermenigvuldiger
 * @param {Record<string, object>} p.results  agent-resultaten van de ronde
 * @param {object} p.scoring
 * @param {number|null} p.riskWeight
 */
export function buildFeatures({ coin, segment, contributors, baseWeights, results, scoring, riskWeight }) {
  const agents = {};
  for (const c of contributors) {
    const a = { s: c.score, c: c.confidence, w: baseWeights[c.agent] ?? c.weight };
    if (c.agent === scoring.levelsAgent) {
      const tf = trendlineTimeframes(results[c.agent]?.coins?.[coin]?.factors);
      if (tf) a.tf = tf;
    }
    agents[c.agent] = a;
  }
  const rf = results[scoring.riskAgent]?.coins?.[coin]?.factors;
  let risk = null;
  if (rf && Number.isFinite(rf.risk)) {
    const f = {};
    for (const k of RISK_KEYS) if (Number.isFinite(rf[`risk_${k}`])) f[k] = rf[`risk_${k}`];
    risk = { w: riskWeight ?? 0, f };
  }
  const pf = results.pulse?.coins?.[coin]?.factors;
  const tf = results[scoring.levelsAgent]?.coins?.[coin]?.factors;
  const rd = results.radar?.coins?.[coin]?.factors;
  return {
    v: FEATURES_VERSION,
    type: segment.type,
    phase: segment.phase,
    btcTrend: num(segment.btcTrend),
    agents,
    risk,
    info: {
      fearGreed: num(results.radar?.meta?.global?.fearGreed),
      sentiment: num(pf?.sentiment),
      mentionRatio: num(pf?.mention_ratio),
      rsi1d: num(tf?.rsi_1d),
      change7d: num(rd?.change_7d),
    },
  };
}

/** Trendline-score opnieuw berekend met (geleerde) factorgewichten. */
export function trendlineScore(tfFactors, mult) {
  const weights = Object.fromEntries(TREND_KEYS.map((k) => [k, FACTOR_WEIGHTS[k] * mult(`trend.${k}`)]));
  const scores = Object.fromEntries(Object.entries(tfFactors).map(([tf, f]) => [tf, scoreFromFactors(f, weights)]));
  return combineTfScores(scores)?.score ?? null;
}

/** Risico opnieuw berekend met (geleerde) gewichten per risicofactor. */
export function riskScore(riskFeatures, factorWeights, mult) {
  const factors = {};
  for (const [k, value] of Object.entries(riskFeatures.f)) {
    factors[k] = { value, weight: Math.min(1, (factorWeights[k] ?? 0) * mult(`risk.${k}`)) };
  }
  return combineRisk(factors);
}

/**
 * Rekent de eindscore van een signaal na met een (kandidaat-)model. Zelfde formules als de echte
 * signaal-engine; met het model waarmee het signaal gemaakt is komt dezelfde score eruit (getest).
 * @returns {{ score: number, baseScore: number, risk: number|null }}
 */
export function simulateScore(features, params, scoring) {
  const mult = (knob) => multiplierFor(params, features.type, features.phase, knob);
  let num_ = 0;
  let den = 0;
  for (const [name, a] of Object.entries(features.agents ?? {})) {
    const s = a.tf ? (trendlineScore(a.tf, mult) ?? a.s) : a.s;
    const w = Math.min(scoring.maxAgentWeight, a.w * mult(`agent.${name}`));
    num_ += w * a.c * s;
    den += w * a.c;
  }
  const baseScore = den > 0 ? Math.round((num_ / den) * 10) / 10 : 0;
  let score = baseScore;
  let risk = null;
  if (features.risk) {
    risk = riskScore(features.risk, scoring.risk.factors, mult);
    score -= risk * scoring.risk.penalty * features.risk.w;
  }
  return { score: Math.round(clamp(score, -100, 100) * 10) / 10, baseScore, risk };
}
