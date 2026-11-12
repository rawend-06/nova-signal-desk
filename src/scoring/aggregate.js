// Voorlopige combinatie van deelscores (fase 0).
// Het volledige, configureerbare scoringsmodel met advies, niveaus en invalidatie komt in fase 4.
//
// Score per munt  = Σ(gewicht × betrouwbaarheid × score) / Σ(gewicht × betrouwbaarheid)
// Betrouwbaarheid = Σ(gewicht × betrouwbaarheid) / Σ(gewicht van álle verwachte agents)
// → agents die ontbreken of geen data gaven voor een munt verlagen de betrouwbaarheid,
//   in plaats van stilzwijgend genegeerd te worden.

/**
 * @param {Record<string, {coins: Record<string, {score:number, confidence:number}>}>} resultsByAgent
 *        alleen de agents die geslaagd zijn
 * @param {Record<string, number>} weights gewicht van elke agent die had moeten bijdragen (ook mislukte)
 */
export function aggregateScores(resultsByAgent, weights) {
  const expected = Object.entries(weights).filter(([, w]) => w > 0);
  const totalWeight = expected.reduce((s, [, w]) => s + w, 0);
  const coins = new Set();
  for (const r of Object.values(resultsByAgent)) for (const c of Object.keys(r?.coins ?? {})) coins.add(c);

  const out = {};
  for (const coin of [...coins].sort()) {
    let num = 0;
    let den = 0;
    const contributors = [];
    const missing = [];
    for (const [agent, weight] of expected) {
      const r = resultsByAgent[agent]?.coins?.[coin];
      if (!r) {
        missing.push(agent);
        continue;
      }
      const w = weight * r.confidence;
      num += w * r.score;
      den += w;
      contributors.push({ agent, score: r.score, confidence: r.confidence, weight });
    }
    out[coin] = {
      score: den > 0 ? Math.round((num / den) * 10) / 10 : 0,
      confidence: totalWeight > 0 ? Math.round((den / totalWeight) * 1000) / 1000 : 0,
      contributors,
      missing,
    };
  }
  return out;
}
