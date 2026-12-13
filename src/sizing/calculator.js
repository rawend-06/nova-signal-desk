// Positiegrootte (fase 11, punt 2): hoeveel maximaal in één munt, gegeven je budget en het percentage dat
// je per trade wil riskeren. Pure functies; alle bedragen in euro.

const nl = (v, d = 1) => v.toLocaleString('nl-BE', { maximumFractionDigits: d });

/**
 * @param {object} p
 * @param {number} p.budgetEur  totaal dat je in crypto wil steken
 * @param {number} p.riskPct  maximaal verlies per trade, in % van het budget
 * @param {number} p.stopPct  afstand van de koers tot de stop-loss, in %
 * @param {number|null} p.risk  risico van de munt volgens Sentinel (0–1)
 * @param {boolean} p.meme
 * @param {object} p.cfg  config.scoring.sizing
 */
export function positionSize({ budgetEur, riskPct, stopPct, risk = null, meme = false, cfg }) {
  const maxLossEur = (budgetEur * riskPct) / 100;
  // Kosten en slippage komen bovenop het verlies tot de stop.
  const lossPct = stopPct + cfg.costPct;
  const byStop = maxLossEur / (lossPct / 100);
  const factor = risk == null || risk >= 0.7 ? cfg.highRiskFactor : risk >= 0.4 ? cfg.mediumRiskFactor : 1;
  const caps = [
    { key: 'stop', eur: byStop * factor, why: `Met een stop ${nl(stopPct)}% onder de koers (plus ${nl(cfg.costPct)}% kosten) verlies je dan hoogstens ongeveer je grens.` },
    { key: 'munt', eur: (budgetEur * cfg.maxCoinPct) / 100, why: `Niet meer dan ${nl(cfg.maxCoinPct)}% van je budget in één munt.` },
    ...(meme ? [{ key: 'meme', eur: (budgetEur * cfg.maxMemePct) / 100, why: `Meme coin: niet meer dan ${nl(cfg.maxMemePct)}% van je budget.` }] : []),
  ];
  const limit = caps.reduce((min, c) => (c.eur < min.eur ? c : min));
  const notes = [];
  if (factor < 1) notes.push(`${risk == null ? 'Onbekend' : risk >= 0.7 ? 'Hoog' : 'Verhoogd'} risico: het bedrag uit de stop-afstand is met ${nl((1 - factor) * 100, 0)}% verkleind.`);
  return {
    amountEur: Math.floor(limit.eur * 100) / 100,
    pctOfBudget: (limit.eur / budgetEur) * 100,
    maxLossEur,
    lossAtStopEur: (limit.eur * lossPct) / 100,
    reason: limit.why,
    notes,
  };
}

/**
 * Waarschuwt als je echte portfolio te veel in één munt of in meme coins zit.
 * @param {{coin:string, valueEur:number|null}[]} positions
 */
export function concentrationWarnings(positions, coins, cfg) {
  const priced = positions.filter((p) => p.valueEur > 0);
  const total = priced.reduce((s, p) => s + p.valueEur, 0);
  if (!(total > 0)) return [];
  const meme = new Set(coins.filter((c) => c.meme).map((c) => c.symbol));
  const out = [];
  for (const p of priced) {
    const share = (p.valueEur / total) * 100;
    if (share > cfg.warnCoinPct) out.push(`${p.coin} is ${nl(share)}% van je portfolio (grens ${nl(cfg.warnCoinPct)}%): één tegenvaller weegt dan zwaar.`);
  }
  const memeShare = (priced.filter((p) => meme.has(p.coin)).reduce((s, p) => s + p.valueEur, 0) / total) * 100;
  if (memeShare > cfg.warnMemePct) out.push(`${nl(memeShare)}% van je portfolio zit in meme coins (grens ${nl(cfg.warnMemePct)}%): die kunnen heel snel heel veel verliezen.`);
  return out;
}
