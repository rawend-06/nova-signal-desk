// Koersniveaus voor een signaal: instapzone, stop-loss, doelen, invalidatie en risico/rendement.
// Gebaseerd op ATR en de steun/weerstand die Trendline vond. Geen ATR of prijs = geen niveaus (geen gokwerk).

/** Afronden op 5 significante cijfers (werkt voor BTC én voor PEPE). */
export const roundPrice = (p) => (p == null || !Number.isFinite(p) ? null : Number(p.toPrecision(5)));

export const HORIZON = { '1d': '1–7 dagen', '4h': '1–3 dagen', '1h': '< 1–2 dagen' };

/**
 * @param {{ price:number, atr:number, support?:number[], resistance?:number[], tf?:string }} level
 * @param {{ entryAtr:number, stopAtr:number, stopBufferAtr:number, targetAtr:number[] }} cfg
 */
export function tradeLevels(level, cfg) {
  const { price, atr } = level ?? {};
  if (!(price > 0) || !(atr > 0)) return null;
  const support = (level.support ?? []).filter((s) => s < price && price - s <= 3 * atr).sort((a, b) => b - a);
  const resistance = (level.resistance ?? []).filter((r) => r > price * 1.005).sort((a, b) => a - b);

  const s1 = support[0] ?? null;
  const entryLow = s1 != null ? Math.max(s1, price - cfg.entryAtr * atr) : price - cfg.entryAtr * atr;
  const entryHigh = price;
  let stop = s1 != null ? s1 - cfg.stopBufferAtr * atr : price - cfg.stopAtr * atr;
  stop = Math.min(stop, entryLow - 0.25 * atr);
  if (stop <= 0) stop = entryLow * 0.5; // extreem volatiele munt: nooit een negatieve stop

  const targets = resistance.slice(0, 2);
  for (const k of cfg.targetAtr) {
    if (targets.length >= 2) break;
    const t = price + k * atr;
    if (!targets.some((x) => Math.abs(x - t) < 0.5 * atr) && t > (targets.at(-1) ?? 0)) targets.push(t);
  }
  targets.sort((a, b) => a - b);

  const entryMid = (entryLow + entryHigh) / 2;
  const rewardRisk = entryMid > stop ? (targets[0] - entryMid) / (entryMid - stop) : null;

  return {
    tf: level.tf ?? null,
    price: roundPrice(price),
    atr: roundPrice(atr),
    entry: [roundPrice(entryLow), roundPrice(entryHigh)],
    stop: roundPrice(stop),
    targets: targets.map(roundPrice),
    rewardRisk: rewardRisk == null ? null : Math.round(rewardRisk * 100) / 100,
    // Long-signaal vervalt bij een slot onder de stop; een VERMIJDEN-signaal bij een slot boven de eerste weerstand.
    invalidationBelow: roundPrice(stop),
    invalidationAbove: roundPrice(resistance[0] ?? price + 2 * atr),
    horizon: HORIZON[level.tf] ?? '1–7 dagen',
  };
}
