// Signaal-engine van Nova (fase 4): van deelscores naar één advies per munt.
// Volledig regel-gebaseerd en configureerbaar in config/scoring.yaml — de AI beslist hier niets.
//
//   basisscore  = gewogen gemiddelde van alle agents behalve de risico-agent (zie aggregate.js)
//   eindscore   = basisscore − risico × risk.penalty × gewicht(risico-agent)
//   betrouwbaarheid = dekking (welke agents bijdroegen) × (1 − risico × risk.confidenceCut)
//   advies      = drempels + harde regels; elke regel die het advies bepaalt staat in `why`.
// Fase 8: het geleerde model (vermenigvuldigers per munttype × marktfase) past de agent-gewichten per munt
// aan; elk signaal bewaart zijn kenmerken zodat de leer-job het later kan narekenen.
import { aggregateScores } from './aggregate.js';
import { tradeLevels } from './tradeLevels.js';
import { btcTrendOf, coinType, marketPhase, multiplierFor } from '../learning/segments.js';
import { buildFeatures } from '../learning/features.js';

export const ADVICE = Object.freeze({ BUY: 'KOPEN OVERWEGEN', WAIT: 'WACHTEN', AVOID: 'VERMIJDEN' });
const START_MODEL = Object.freeze({ id: 1, version: 'v1', params: { multipliers: {} } });

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const pct = (v) => `${Math.round(v * 100)}%`;
const nl = (v) => String(v).replace('.', ','); // Nederlandse decimale komma in de uitlegtekst

export function confidenceLevel(c, levels) {
  return c >= levels.high ? 'hoog' : c >= levels.medium ? 'middel' : 'laag';
}

/** Neemt om beurten de redenen van de invloedrijkste agents, zonder dubbels. */
function pickReasons(lists, n) {
  const out = [];
  const seen = new Set();
  for (let i = 0; out.length < n && lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const r = l[i];
      if (r && !seen.has(r) && out.length < n) {
        seen.add(r);
        out.push(r);
      }
    }
  }
  return out;
}

/**
 * @param {object} p
 * @param {Record<string, {coins: object, meta?: object}>} p.results  geslaagde agents
 * @param {Record<string, number>} p.weights  gewicht per deelnemende agent (ook mislukte)
 * @param {{symbol:string, meme?:boolean}[]} p.coinsConfig
 * @param {object} p.scoring  config/scoring.yaml
 * @param {{id:number, version:string, params:object}} [p.model]  actief geleerd model (fase 8)
 * @returns {object[]} één signaal per munt met minstens één bijdragende agent
 */
export function buildSignals({ results, weights, coinsConfig, scoring, model = START_MODEL }) {
  const riskName = scoring.riskAgent;
  const T = scoring.thresholds;
  const R = scoring.risk;
  const baseResults = Object.fromEntries(Object.entries(results).filter(([n]) => n !== riskName));
  const baseWeights = Object.fromEntries(Object.entries(weights).filter(([n]) => n !== riskName));

  // Segment per munt (munttype × marktfase) en de geleerde vermenigvuldigers voor dat segment.
  const btcTrend = btcTrendOf(results[scoring.levelsAgent]?.coins);
  const phase = marketPhase(btcTrend);
  const memeOf = new Map(coinsConfig.map((c) => [c.symbol, !!c.meme]));
  const segmentOf = (coin) => ({ type: coinType(memeOf.get(coin)), phase, btcTrend });
  const weightsForCoin = (coin) =>
    Object.fromEntries(
      Object.entries(baseWeights).map(([name, w]) => [
        name,
        Math.round(Math.min(scoring.maxAgentWeight, w * multiplierFor(model.params, coinType(memeOf.get(coin)), phase, `agent.${name}`)) * 1000) / 1000,
      ]),
    );
  const agg = aggregateScores(baseResults, baseWeights, weightsForCoin);

  const riskPlanned = riskName in weights && weights[riskName] > 0;
  const riskWeight = clamp(weights[riskName] ?? 0, 0, scoring.maxAgentWeight);
  const riskCoins = results[riskName]?.coins ?? null;
  const levelMeta = results[scoring.levelsAgent]?.meta?.levels ?? {};
  const order = new Map(coinsConfig.map((c, i) => [c.symbol, i]));

  const signals = [];
  for (const [coin, a] of Object.entries(agg)) {
    if (!order.has(coin) || a.contributors.length === 0) continue;
    const why = [];
    const warnings = [];

    // ── Risico ──
    const r = riskCoins?.[coin];
    const risk = r && Number.isFinite(r.factors?.risk) ? clamp(r.factors.risk, 0, 1) : null;
    let score = a.score;
    let confidence = a.confidence;
    if (risk != null) {
      const penalty = risk * R.penalty * riskWeight;
      score -= penalty;
      confidence *= 1 - risk * R.confidenceCut;
      if (penalty >= 1) why.push(`Risico ${pct(risk)} trekt ${nl(round(penalty))} punten af (basisscore ${nl(round(a.score))}).`);
    } else if (riskPlanned) {
      confidence *= 0.8;
      warnings.push('Risico-analyse (Sentinel) ontbreekt voor deze munt: betrouwbaarheid verlaagd.');
    }
    score = round(clamp(score, -100, 100));
    confidence = round(clamp(confidence, 0, 1), 3);

    // ── Niveaus ──
    const levels = tradeLevels(levelMeta[coin], scoring.levels);

    // ── Advies (regels in volgorde; de eerste die beslist, wint) ──
    let advice;
    if (risk != null && risk >= R.forceAvoid) {
      advice = ADVICE.AVOID;
      why.push(`Risico ${pct(risk)} ≥ ${pct(R.forceAvoid)}: altijd VERMIJDEN.`);
    } else if (score <= T.avoid) {
      advice = ADVICE.AVOID;
      why.push(`Eindscore ${nl(score)} ≤ ${T.avoid}.`);
    } else if (score >= T.buy) {
      const blocks = [];
      if (confidence < T.minConfidence) blocks.push(`betrouwbaarheid ${pct(confidence)} < ${pct(T.minConfidence)}`);
      if (risk != null && risk >= R.blockBuy) blocks.push(`risico ${pct(risk)} ≥ ${pct(R.blockBuy)}`);
      if (!levels) blocks.push('geen technische analyse (geen instap/stop te bepalen)');
      else if (levels.rewardRisk != null && levels.rewardRisk < scoring.levels.minRewardRisk)
        blocks.push(`risico/rendement ${nl(levels.rewardRisk)} < ${nl(scoring.levels.minRewardRisk)}`);
      if (blocks.length) {
        advice = ADVICE.WAIT;
        why.push(`Eindscore ${nl(score)} ≥ ${T.buy}, maar ${blocks.join(' en ')}.`);
      } else {
        advice = ADVICE.BUY;
        why.push(`Eindscore ${nl(score)} ≥ ${T.buy} en betrouwbaarheid ${pct(confidence)} ≥ ${pct(T.minConfidence)}.`);
      }
    } else {
      advice = ADVICE.WAIT;
      why.push(`Eindscore ${nl(score)} ligt tussen ${T.avoid} en ${T.buy}.`);
    }

    // ── Redenen: invloedrijkste agents eerst ──
    const byInfluence = [...a.contributors].sort((x, y) => y.weight * y.confidence * Math.abs(y.score) - x.weight * x.confidence * Math.abs(x.score));
    const res = (name) => results[name]?.coins?.[coin];
    const pros = pickReasons([...byInfluence.map((c) => res(c.agent)?.pros ?? []), r?.pros ?? []], 3);
    const riskCons = risk != null && risk >= 0.4 ? (r?.cons ?? []) : [];
    const cons = pickReasons([riskCons, ...byInfluence.map((c) => res(c.agent)?.cons ?? []), risk != null && risk < 0.4 ? (r?.cons ?? []) : []], 3);
    for (const c of [...byInfluence.map((x) => res(x.agent)), r]) for (const w of c?.warnings ?? []) if (!warnings.includes(w)) warnings.push(w);
    if (a.missing.length) warnings.push(`Geen bijdrage van: ${a.missing.join(', ')}.`);

    signals.push({
      coin,
      advice,
      score,
      baseScore: a.score,
      confidence,
      confidenceLevel: confidenceLevel(confidence, scoring.confidenceLevels),
      risk,
      price: levels?.price ?? results.radar?.meta?.market?.[coin]?.price ?? null,
      levels,
      horizon: levels?.horizon ?? null,
      pros,
      cons,
      warnings: warnings.slice(0, 6),
      why,
      contributors: a.contributors,
      missing: a.missing,
      modelVersion: model.version,
      features: buildFeatures({ coin, segment: segmentOf(coin), contributors: a.contributors, baseWeights, results, scoring, riskWeight: risk != null ? riskWeight : null }),
    });
  }
  return signals.sort((x, y) => order.get(x.coin) - order.get(y.coin));
}
