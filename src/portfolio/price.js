// Actuele koers van een munt: de marktmomentopname, anders de laatste uurcandle.
const HOUR = 3_600_000;

/**
 * Een oude koers wordt wel teruggegeven (met `stale`), maar daarop wordt niet bewaakt of gehandeld.
 * @returns {{ usd: number|null, ts: number|null, stale: boolean }}
 */
export function currentPrice({ coin, snapshots, candlesRepo, maxAgeHours, now }) {
  const maxAge = maxAgeHours * HOUR;
  const snap = snapshots.find((s) => s.coin === coin);
  if (snap?.price > 0 && now - snap.ts <= maxAge) return { usd: snap.price, ts: snap.ts, stale: false };
  const candle = candlesRepo.get(coin, '1h', 1)[0];
  if (candle && now - candle.time <= maxAge) return { usd: candle.close, ts: candle.time, stale: false };
  return snap?.price > 0 ? { usd: snap.price, ts: snap.ts, stale: true } : { usd: null, ts: null, stale: true };
}
