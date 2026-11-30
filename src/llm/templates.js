// Automatische teksten (zonder AI) — fallback als Ollama niet draait of een fout antwoord geeft.
// Ook de bron voor de compacte invoer die de AI krijgt, zodat AI en template dezelfde cijfers gebruiken.
import { modelSafe } from './untrusted.js';

const nl = (v, d = 2) =>
  v == null ? '—' : Number(v).toLocaleString('nl-BE', { maximumSignificantDigits: 5, maximumFractionDigits: d > 2 ? d : 8 });
const pct = (v) => `${Math.round(v * 100)}%`;
const signed = (v) => `${v > 0 ? '+' : ''}${String(v).replace('.', ',')}`;
const riskWord = (r) => (r == null ? 'onbekend' : r >= 0.7 ? 'hoog' : r >= 0.4 ? 'middel' : 'laag');

/** Compacte, vaste invoer voor de AI (alle cijfers die de tekst mag gebruiken). */
export function coinInput(s) {
  return {
    munt: s.coin,
    advies: s.advice,
    score: s.score,
    betrouwbaarheid: `${s.confidenceLevel} (${pct(s.confidence)})`,
    risico: s.risk == null ? 'onbekend' : `${riskWord(s.risk)} (${pct(s.risk)})`,
    horizon: s.horizon,
    prijs: s.price,
    ...(s.levels
      ? {
          instapzone: s.levels.entry,
          stopLoss: s.levels.stop,
          doelen: s.levels.targets,
          risicoRendement: s.levels.rewardRisk,
          vervaltBijSlotOnder: s.advice === 'VERMIJDEN' ? undefined : s.levels.invalidationBelow,
          vervaltBijSlotBoven: s.advice === 'VERMIJDEN' ? s.levels.invalidationAbove : undefined,
        }
      : { niveaus: 'onbekend (geen technische analyse)' }),
    // Geciteerde koppen uit externe bronnen gaan nooit naar het model.
    voor: modelSafe(s.pros),
    tegen: modelSafe(s.cons),
    waarschuwingen: modelSafe(s.warnings).slice(0, 3),
    waaromDitAdvies: s.why,
  };
}

export function overviewInput(signals, global) {
  const count = (a) => signals.filter((s) => s.advice === a).length;
  return {
    markt: {
      fearGreed: global?.fearGreed ?? null,
      fearGreedLabel: global?.fearGreedLabel ?? null,
      btcDominantie: global?.btcDominance == null ? null : Math.round(global.btcDominance * 10) / 10,
      marktkapVerandering24u: global?.marketCapChange24hPct == null ? null : Math.round(global.marketCapChange24hPct * 10) / 10,
    },
    aantallen: { kopenOverwegen: count('KOPEN OVERWEGEN'), wachten: count('WACHTEN'), vermijden: count('VERMIJDEN'), totaal: signals.length },
    munten: signals.map((s) => ({ munt: s.coin, advies: s.advice, score: s.score, risico: riskWord(s.risk), sterksteReden: modelSafe(s.pros)[0] ?? null, grootsteRisico: modelSafe(s.cons)[0] ?? null })),
  };
}

/** Korte uitleg per munt. */
export function coinTemplate(s) {
  const parts = [`${s.coin}: ${s.advice} — score ${signed(s.score)}, betrouwbaarheid ${s.confidenceLevel} (${pct(s.confidence)}), risico ${riskWord(s.risk)}.`];
  if (s.pros.length) parts.push(`Voor: ${s.pros.join('; ')}.`);
  if (s.cons.length) parts.push(`Tegen: ${s.cons.join('; ')}.`);
  const L = s.levels;
  if (L && s.advice === 'KOPEN OVERWEGEN')
    parts.push(
      `Instapzone ${nl(L.entry[0])}–${nl(L.entry[1])}, stop-loss ${nl(L.stop)}, doelen ${L.targets.map((t) => nl(t)).join(' en ')} (horizon ${s.horizon}). Dit signaal vervalt als de koers sluit onder ${nl(L.invalidationBelow)}.`,
    );
  else if (L && s.advice === 'VERMIJDEN') parts.push(`Dit oordeel vervalt als de koers sluit boven ${nl(L.invalidationAbove)}.`);
  else if (L) parts.push(`Interessante zone bij een verbetering: ${nl(L.entry[0])}–${nl(L.entry[1])}; onder ${nl(L.invalidationBelow)} verzwakt het beeld.`);
  return { uitleg: parts.join(' ') };
}

/** Overzicht van de ronde. */
export function overviewTemplate(signals, global) {
  const inp = overviewInput(signals, global);
  const a = inp.aantallen;
  const m = inp.markt;
  const mood = [];
  if (m.fearGreed != null) mood.push(`Fear & Greed staat op ${m.fearGreed}${m.fearGreedLabel ? ` (${m.fearGreedLabel})` : ''}`);
  if (m.btcDominantie != null) mood.push(`BTC-dominantie ${String(m.btcDominantie).replace('.', ',')}%`);
  const buys = signals.filter((s) => s.advice === 'KOPEN OVERWEGEN').sort((x, y) => y.score - x.score);
  const avoids = signals.filter((s) => s.advice === 'VERMIJDEN').sort((x, y) => x.score - y.score);
  return {
    samenvatting: `Van de ${a.totaal} munten: ${a.kopenOverwegen}× KOPEN OVERWEGEN, ${a.wachten}× WACHTEN en ${a.vermijden}× VERMIJDEN.${mood.length ? ` ${mood.join(', ')}.` : ''}`,
    kansen: buys.length
      ? buys.slice(0, 4).map((s) => `${s.coin} (score ${signed(s.score)}${s.pros[0] ? `: ${s.pros[0]}` : ''})`).join('; ') + '.'
      : 'Geen munt haalt nu alle voorwaarden voor KOPEN OVERWEGEN.',
    risicos: avoids.length
      ? avoids.slice(0, 4).map((s) => `${s.coin} (score ${signed(s.score)}${s.cons[0] ? `: ${s.cons[0]}` : ''})`).join('; ') + '.'
      : 'Geen munt valt nu onder VERMIJDEN.',
  };
}
