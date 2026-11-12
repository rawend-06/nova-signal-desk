// Trefkans en "beter dan toeval?" (pure functies). Zie config/scoring.yaml → accuracy.
//
// Eerlijkheidsregels:
//  - "Raak" is een vaste definitie per adviestype (zie isHit), niet achteraf aangepast.
//  - Elke trefkans wordt vergeleken met de kans dat een willekeurig signaal raak was
//    (zelfde horizon, alle signalen). Een hoge trefkans in een stijgende markt bewijst niets.
//  - Onder `minSamples` zeggen we niets. Signalen op hetzelfde moment zijn niet onafhankelijk
//    (de hele markt beweegt mee); de toets is dus een ruwe indicatie, geen bewijs.

export const ADVICES = ['KOPEN OVERWEGEN', 'WACHTEN', 'VERMIJDEN'];
const round = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Was dit advies raak, gegeven het rendement (%) na het horizon? */
export function isHit(advice, returnPct, { waitBandPct }, acc) {
  if (advice === 'KOPEN OVERWEGEN') return returnPct >= acc.buyMinReturnPct;
  if (advice === 'VERMIJDEN') return returnPct <= acc.avoidMaxReturnPct;
  return Math.abs(returnPct) <= waitBandPct;
}

const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Kans per adviestype dat een willekeurig signaal raak was (alle rijen van één horizon). */
export function baselineRates(rows, hz, acc) {
  const out = {};
  for (const a of ADVICES) out[a] = rows.length ? rows.filter((r) => isHit(a, r.returnPct, hz, acc)).length / rows.length : null;
  return out;
}

/**
 * @param {{advice:string, returnPct:number}[]} rows  één groep
 * @param {Record<string, number|null>} base  baselineRates van het horizon
 */
export function summarize(rows, base, hz, acc) {
  const n = rows.length;
  const hits = rows.filter((r) => isHit(r.advice, r.returnPct, hz, acc)).length;
  const probs = rows.map((r) => base[r.advice]);
  const out = {
    n,
    hits,
    hitRate: n ? hits / n : null,
    expectedRate: null,
    z: null,
    avgReturnPct: round(mean(rows.map((r) => r.returnPct)), 2),
    medianReturnPct: round(median(rows.map((r) => r.returnPct)), 2),
    verdict: 'te_weinig_data',
  };
  if (n < acc.minSamples || probs.some((p) => p == null)) return out;
  const expected = probs.reduce((s, p) => s + p, 0);
  const variance = probs.reduce((s, p) => s + p * (1 - p), 0);
  out.expectedRate = expected / n;
  out.z = variance > 0 ? (hits - expected) / Math.sqrt(variance) : 0;
  out.verdict = out.z >= acc.significanceZ ? 'beter' : out.z <= -acc.significanceZ ? 'slechter' : 'gelijk';
  return out;
}

const group = (rows, keyFn) => {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (k == null) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};

/**
 * @param {{signalId:number, coin:string, advice:string, confidenceLevel:string, meme:boolean, horizonH:number,
 *          returnPct:number, trade?:string|null}[]} rows  alleen status 'ok'
 * @param {object} acc  config.scoring.accuracy
 */
export function buildTrackRecord(rows, acc) {
  return acc.horizons.map((hz) => {
    const hRows = rows.filter((r) => r.horizonH === hz.hours);
    const base = baselineRates(hRows, hz, acc);
    const sum = (list) => summarize(list, base, hz, acc);

    const byAdvice = Object.fromEntries(ADVICES.map((a) => [a, sum(hRows.filter((r) => r.advice === a))]));
    const byConfidence = Object.fromEntries(
      ['hoog', 'middel', 'laag'].map((lvl) => [lvl, sum(hRows.filter((r) => r.confidenceLevel === lvl))]),
    );
    const byCoin = Object.fromEntries(
      [...group(hRows, (r) => r.coin)].map(([k, v]) => [k, sum(v)]).sort((a, b) => b[1].n - a[1].n),
    );
    const byType = { 'grote munten': sum(hRows.filter((r) => !r.meme)), 'meme coins': sum(hRows.filter((r) => r.meme)) };

    // KOPEN OVERWEGEN uitgesplitst: werd de stop of het eerste doel eerst geraakt?
    const buys = hRows.filter((r) => r.advice === 'KOPEN OVERWEGEN' && r.trade);
    const trades = buys.length
      ? {
          n: buys.length,
          target: buys.filter((r) => r.trade === 'target').length,
          stop: buys.filter((r) => r.trade === 'stop').length,
          none: buys.filter((r) => r.trade === 'none').length,
        }
      : null;

    const all = hRows.map((r) => r.returnPct);
    const buyAvg = byAdvice['KOPEN OVERWEGEN'].avgReturnPct;
    return {
      hours: hz.hours,
      waitBandPct: hz.waitBandPct,
      n: hRows.length,
      baseline: { rates: base, avgReturnPct: round(mean(all), 2) },
      byAdvice,
      byConfidence,
      byCoin,
      byType,
      trades,
      // Meerrendement van KOPEN OVERWEGEN t.o.v. het gemiddelde van alle signalen.
      buyExcessReturnPct: buyAvg == null || !all.length ? null : round(buyAvg - mean(all), 2),
    };
  });
}

/** Eén eerlijke zin voor bovenaan de Track record-pagina. */
export function overallVerdict(record, acc) {
  const label = (h) => (h.hours % 24 === 0 ? `${h.hours / 24} d` : `${h.hours} u`);
  const found = [];
  let enough = false;
  for (const h of record) {
    for (const a of ADVICES) {
      const s = h.byAdvice[a];
      if (s.verdict !== 'te_weinig_data') enough = true;
      if (s.verdict === 'beter' || s.verdict === 'slechter') found.push({ text: `${a} (${label(h)})`, verdict: s.verdict });
    }
  }
  if (!enough)
    return {
      status: 'te_weinig_data',
      text: `Nog te weinig afgeronde signalen (minimaal ${acc.minSamples} per adviestype en horizon) om iets te zeggen. Er is gewoon nog niets te meten.`,
    };
  const good = found.filter((p) => p.verdict === 'beter').map((p) => p.text);
  const bad = found.filter((p) => p.verdict === 'slechter').map((p) => p.text);
  if (!good.length && !bad.length)
    return {
      status: 'toeval',
      text: 'Het model doet het tot nu toe niet aantoonbaar beter dan toeval. Neem de signalen met een korrel zout en pas de gewichten niet aan op ruis.',
    };
  return {
    status: bad.length ? 'gemengd' : 'beter',
    text: [
      good.length && `Aantoonbaar beter dan toeval: ${good.join(', ')}.`,
      bad.length && `Slechter dan toeval: ${bad.join(', ')}.`,
      'Let op: signalen op hetzelfde moment zijn niet onafhankelijk, dus dit blijft een ruwe indicatie.',
    ]
      .filter(Boolean)
      .join(' '),
  };
}
