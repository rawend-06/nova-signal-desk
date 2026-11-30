// De leer-job (fase 8) als pure functie: gemeten signalen + feedback + huidig model → voorstel + oordeel.
//
// Werkwijze (elke nacht):
//  1. Neem alle signalen met een gemeten uitkomst op het leer-horizon (standaard 72 u) en hun kenmerken.
//     Per munt maximaal één signaal per horizon-venster ("uitdunnen"): elk uur een signaal over dezelfde
//     3 dagen is geen nieuwe informatie, en zou het aantal metingen kunstmatig opblazen.
//  2. Splits op TIJD: de oudste ~70 % om van te leren, de nieuwste ~30 % om te toetsen (walk-forward).
//     Leer-signalen waarvan het meetvenster in de toetsperiode loopt, vallen weg (geen lek).
//  3. Per segment (munttype × marktfase) en per knop: hoe voorspellend was de factor? (rangcorrelatie
//     met het latere rendement; voor risicofactoren met de latere maximale daling). Pas aan vanaf
//     `minSamples` metingen in dat segment, met hoogstens ±`maxStep` (10 %) per keer.
//  4. Reken alle toets-signalen na met het oude én het nieuwe model. Alleen als het nieuwe model daar
//     beter scoort (hogere samenhang tussen score en rendement) wordt het overgenomen.
// Jouw feedback (duim omhoog/omlaag) telt mee bij het leren, maar weegt minder dan echte uitkomsten
// en telt nooit mee in de toets.
import { SEGMENTS, inSegment, inheritedMultiplier, RISK_KEYS, TREND_KEYS } from './segments.js';
import { simulateScore } from './features.js';
import { TF_WEIGHTS } from '../analysis/technical.js';
import { rankCorrelation, tStat, median } from './stats.js';

const HOUR = 3_600_000;
const BUY = 'KOPEN OVERWEGEN';
const AVOID = 'VERMIJDEN';
const r3 = (v) => (v == null ? null : Math.round(v * 1000) / 1000);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Per munt hoogstens één signaal per `horizonH` uur (oudste eerst). */
export function thin(samples, horizonH) {
  const last = new Map();
  const out = [];
  for (const s of [...samples].sort((a, b) => a.ts - b.ts)) {
    const prev = last.get(s.coin);
    if (prev != null && s.ts < prev + horizonH * HOUR) continue;
    last.set(s.coin, s.ts);
    out.push(s);
  }
  return out;
}

/** Gemiddelde van een Trendline-factor over de timeframes (hogere timeframe weegt zwaarder). */
function trendFactor(features, levelsAgent, key) {
  const tf = features.agents?.[levelsAgent]?.tf;
  if (!tf) return null;
  let s = 0;
  let w = 0;
  for (const [name, f] of Object.entries(tf)) {
    if (!Number.isFinite(f[key]) || !TF_WEIGHTS[name]) continue;
    s += TF_WEIGHTS[name] * f[key];
    w += TF_WEIGHTS[name];
  }
  return w > 0 ? s / w : null;
}

/** De knoppen die in deze gegevens voorkomen (agents dynamisch: ook nieuwe agents leren mee). */
export function knobsFor(samples, scoring) {
  const agents = new Set();
  for (const s of samples) for (const a of Object.keys(s.features.agents ?? {})) agents.add(a);
  return [
    ...[...agents].sort().map((a) => `agent.${a}`),
    ...TREND_KEYS.map((k) => `trend.${k}`),
    ...RISK_KEYS.map((k) => `risk.${k}`),
  ].filter((k) => !(k === `agent.${scoring.riskAgent}`));
}
export const INFO_KNOBS = ['info.fearGreed', 'info.sentiment', 'info.mentionRatio', 'info.rsi1d', 'info.change7d'];

/** Waarde van een knop/kenmerk voor één signaal, en waartegen we die meten. */
function valueOf(knob, features, scoring) {
  const dot = knob.indexOf('.');
  const group = knob.slice(0, dot);
  const key = knob.slice(dot + 1);
  if (group === 'agent') return features.agents?.[key]?.s ?? null;
  if (group === 'trend') return trendFactor(features, scoring.levelsAgent, key);
  if (group === 'risk') return features.risk?.f?.[key] ?? null;
  return features.info?.[key] ?? null;
}
// Risicofactoren horen te voorspellen hoe diep de koers terugvalt; de rest hoe hoog het rendement is.
const targetOf = (knob, s) => (knob.startsWith('risk.') ? (s.maxDownPct == null ? null : -s.maxDownPct) : s.returnPct);

/**
 * Hoe voorspellend is één knop in een groep signalen?
 * @returns {{ ic:number|null, n:number, nFeedback:number, t:number }}
 */
export function measure(knob, rows, scoring, feedback = [], feedbackWeight = 0) {
  const xs = [];
  const ys = [];
  const ws = [];
  for (const s of rows) {
    const x = valueOf(knob, s.features, scoring);
    const y = targetOf(knob, s);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    xs.push(x);
    ys.push(y);
    ws.push(1);
  }
  const n = xs.length;
  let nFeedback = 0;
  // Feedback = extra "nep-meting": duim omhoog bij KOPEN OVERWEGEN ≈ een gewoon goed rendement, enz.
  // Alleen voor richting-knoppen (agents, Trendline); risico wordt enkel aan echte dalingen gemeten.
  if (feedback.length && feedbackWeight > 0 && !knob.startsWith('risk.') && !knob.startsWith('info.') && n > 0) {
    const typical = median(ys.map(Math.abs)) || 1;
    const fb = [];
    for (const f of feedback) {
      const dir = f.advice === BUY ? 1 : f.advice === AVOID ? -1 : 0;
      const x = valueOf(knob, f.features, scoring);
      if (!dir || !Number.isFinite(x)) continue;
      fb.push([x, dir * f.vote * typical]);
    }
    // Feedback weegt samen nooit meer dan de helft van de echte metingen.
    const w = fb.length ? Math.min(feedbackWeight, (0.5 * n) / fb.length) : 0;
    for (const [x, y] of fb) {
      xs.push(x);
      ys.push(y);
      ws.push(w);
    }
    nFeedback = fb.length;
  }
  const ic = rankCorrelation(xs, ys, ws);
  const nEff = ws.reduce((s, v) => s + v, 0);
  return { ic: r3(ic), n, nFeedback, t: r3(tStat(ic, nEff)) };
}

/** Oordeel in één woord over een meting. */
export function verdictOf(m, L) {
  if (m.n < L.minSamples) return 'te_weinig_data';
  if (m.ic == null) return 'geen_variatie'; // bv. een factor die (bijna) altijd dezelfde waarde heeft
  if (m.t >= L.tMin) return 'voorspellend';
  if (m.t <= -L.tMin) return 'averechts';
  return 'weinig';
}

/**
 * Voorgestelde stap voor een knop (relatief, bv. +0,1 = 10 % zwaarder), of null.
 *  - duidelijk verband (|t| ≥ tMin, standaard 2 ≈ 5 % kans dat het toeval is): stap in die richting,
 *    volle stap vanaf tFull;
 *  - "weinig voorspellend": pas met veel metingen én als de samenhang ZEKER klein is
 *    (samenhang + 1 standaardfout < weakIc): een halve stap omlaag.
 */
export function stepFor(m, L) {
  if (m.ic == null || m.n < L.minSamples) return null;
  if (Math.abs(m.t) >= L.tMin) {
    const strength = L.tFull > L.tMin ? (Math.abs(m.t) - L.tMin) / (L.tFull - L.tMin) : 1;
    return { step: Math.sign(m.t) * L.maxStep * (0.5 + 0.5 * Math.min(1, strength)), reason: m.t > 0 ? 'voorspellend' : 'averechts' };
  }
  if (m.n >= 2 * L.minSamples && Math.abs(m.ic) + 1 / Math.sqrt(m.n) < L.weakIc) return { step: -L.maxStep / 2, reason: 'weinig' };
  return null;
}

/** Het algemenere segment waarvan een segment erft. */
const parentOf = (seg) => (seg === 'alle' ? null : seg.includes('|') ? seg.split('|')[0] : 'alle');

const deepCopy = (o) => JSON.parse(JSON.stringify(o ?? {}));

/**
 * @param {object} p
 * @param {{signalId:number, coin:string, ts:number, advice:string, features:object, returnPct:number, maxDownPct:number|null}[]} p.samples
 * @param {{signalId:number, ts:number, advice:string, vote:1|-1, features:object}[]} [p.feedback]
 * @param {{id:number, params:object}} p.current
 * @param {object} p.scoring  config.scoring (met sectie learning)
 */
export function learn({ samples, feedback = [], current, scoring }) {
  const L = scoring.learning;
  const curParams = current.params ?? {};
  const all = thin(samples.filter((s) => s.features && Number.isFinite(s.returnPct)), L.horizonHours);
  const knobs = knobsFor(all, scoring);

  // Wat is er nu bekend? (op alle gemeten signalen, zonder feedback: dit is de eerlijke meting)
  const insights = {};
  for (const seg of SEGMENTS) {
    const rows = all.filter((s) => inSegment(seg, s.features.type, s.features.phase));
    insights[seg] = {
      n: rows.length,
      knobs: Object.fromEntries([...knobs, ...INFO_KNOBS].map((k) => {
        const m = measure(k, rows, scoring);
        return [k, { ...m, verdict: verdictOf(m, L) }];
      })),
    };
  }
  const base = { insights, samples: all.length, knobs, dataUntil: all.length ? all[all.length - 1].ts : null };

  if (all.length < L.minSamples)
    return { ...base, status: 'te_weinig_data', message: `Nog te weinig gemeten signalen: ${all.length} van minstens ${L.minSamples} (na uitdunnen: per munt één signaal per ${L.horizonHours} uur).` };

  const since = curParams.dataUntil ?? null;
  const fresh = since == null ? all.length : all.filter((s) => s.ts > since).length;
  if (since != null && fresh < L.minNewSamples)
    return { ...base, status: 'wachten', message: `Sinds de vorige aanpassing zijn er ${fresh} nieuwe metingen; pas vanaf ${L.minNewSamples} wordt opnieuw geleerd.` };

  // ── Walk-forward: leren op het verleden, toetsen op wat daarna kwam ──
  const nTest = Math.max(1, Math.round(all.length * L.testFraction));
  const test = all.slice(all.length - nTest);
  const testStart = test[0].ts;
  const train = all.slice(0, all.length - nTest).filter((s) => s.ts + L.horizonHours * HOUR <= testStart);
  if (test.length < L.minTestSamples || train.length < L.minSamples)
    return {
      ...base,
      status: 'te_weinig_data',
      message: `Te weinig metingen om eerlijk te toetsen: ${train.length} om van te leren (min. ${L.minSamples}) en ${test.length} om te toetsen (min. ${L.minTestSamples}).`,
    };
  const fbTrain = feedback.filter((f) => f.features && f.ts < testStart);

  // ── Voorstel: per segment en knop een kleine stap ──
  const params = deepCopy(curParams);
  params.multipliers ??= {};
  const changes = [];
  const skipped = [];
  const stepped = {}; // segment → knop → richting van de stap in deze run
  // SEGMENTS staat van algemeen naar specifiek: "alle", dan de munttypes, dan type × marktfase.
  for (const seg of SEGMENTS) {
    const rows = train.filter((s) => inSegment(seg, s.features.type, s.features.phase));
    if (rows.length < L.minSamples) {
      skipped.push({ segment: seg, n: rows.length });
      continue;
    }
    const fb = fbTrain.filter((f) => inSegment(seg, f.features.type, f.features.phase));
    for (const knob of knobs) {
      const m = measure(knob, rows, scoring, fb, L.feedbackWeight);
      const step = stepFor(m, L);
      if (!step) continue;
      // Een specifieker segment krijgt pas een eigen waarde als het iets ANDERS laat zien dan het algemenere:
      // zelfde richting als de ouder → gewoon erven (minder knoppen, minder kans op toevalstreffers).
      const parent = parentOf(seg);
      const hasOwn = Number.isFinite(curParams.multipliers?.[seg]?.[knob]);
      (stepped[seg] ??= {})[knob] = Math.sign(step.step); // ook bij erven: dan erven de kinderen mee
      if (parent && !hasOwn && stepped[parent]?.[knob] === Math.sign(step.step)) continue;
      const old = inheritedMultiplier(curParams, seg, knob);
      const next = r3(clamp(old * (1 + step.step), L.minMultiplier, L.maxMultiplier));
      if (Math.abs(next - old) < 0.001) continue;
      (params.multipliers[seg] ??= {})[knob] = next;
      changes.push({ segment: seg, knob, from: r3(old), to: next, ic: m.ic, n: m.n, nFeedback: m.nFeedback, t: m.t, reason: step.reason });
    }
  }
  params.dataUntil = base.dataUntil;

  // ── Toets: oud vs. nieuw op signalen die het nieuwe model niet gezien heeft ──
  const testIc = (p) => rankCorrelation(test.map((s) => simulateScore(s.features, p, scoring).score), test.map((s) => s.returnPct));
  const oldIc = r3(testIc(curParams));
  const newIc = changes.length ? r3(testIc(params)) : oldIc;
  const metrics = {
    train: train.length,
    test: test.length,
    feedback: fbTrain.length,
    testFrom: testStart,
    testTo: test[test.length - 1].ts,
    oldIc,
    newIc,
    skippedSegments: skipped,
  };

  if (!changes.length)
    return { ...base, status: 'geen_wijziging', metrics, changes, message: 'Geen enkele factor week duidelijk genoeg af om iets aan te passen.' };
  const better = newIc != null && (oldIc == null || newIc > oldIc + L.minImprovement);
  return {
    ...base,
    status: better ? 'overgenomen' : 'afgewezen',
    metrics,
    changes,
    params: better ? params : null,
    rejectedParams: better ? null : params,
    message: better
      ? `${changes.length} aanpassing(en) overgenomen: op ${test.length} toets-signalen scoorde het nieuwe model beter.`
      : `${changes.length} aanpassing(en) voorgesteld maar NIET overgenomen: op ${test.length} toets-signalen scoorde het nieuwe model niet beter dan het huidige.`,
  };
}
