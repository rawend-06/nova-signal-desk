// Marktstructuur: swing highs/lows, trend, steun/weerstand en divergenties. Pure functies.

/**
 * Swing-punten: een high die hoger is dan de `left` candles ervoor en de `right` candles erna
 * (en omgekeerd voor lows). De laatste `right` candles kunnen nog geen swing zijn.
 * Bij gelijke toppen telt de eerste.
 * @returns {{ highs: {i:number, price:number}[], lows: {i:number, price:number}[] }}
 */
export function swingPoints(candles, { left = 3, right = 3 } = {}) {
  const highs = [];
  const lows = [];
  for (let i = left; i < candles.length - right; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      const before = j < i;
      if (before ? candles[j].high >= candles[i].high : candles[j].high > candles[i].high) isHigh = false;
      if (before ? candles[j].low <= candles[i].low : candles[j].low < candles[i].low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ i, price: candles[i].high });
    if (isLow) lows.push({ i, price: candles[i].low });
  }
  return { highs, lows };
}

/**
 * Trend: kijkt naar de laatste twee swing highs en lows.
 * 'up' = hogere toppen én hogere bodems, 'down' = lagere toppen én lagere bodems, anders 'range'.
 */
export function marketStructure(swings) {
  const [h1, h2] = swings.highs.slice(-2);
  const [l1, l2] = swings.lows.slice(-2);
  if (!h1 || !h2 || !l1 || !l2) return { trend: 'unknown', higherHighs: null, higherLows: null };
  // Verschillen kleiner dan `flat` (0,3 %) tellen als "gelijk": dubbele top/bodem = zijwaarts.
  const flat = 0.003;
  const dir = (a, b) => (b > a * (1 + flat) ? 1 : b < a * (1 - flat) ? -1 : 0);
  const hh = dir(h1.price, h2.price);
  const hl = dir(l1.price, l2.price);
  const higherHighs = hh > 0;
  const higherLows = hl > 0;
  const trend = hh > 0 && hl > 0 ? 'up' : hh < 0 && hl < 0 ? 'down' : 'range';
  return { trend, higherHighs, higherLows };
}

/**
 * Steun/weerstand: swing-punten die dicht bij elkaar liggen (binnen `tolerance`, als fractie van
 * de prijs) vormen samen één zone. Meer aanrakingen = sterker; recentere punten wegen iets zwaarder.
 * @returns {{ support: Level[], resistance: Level[] }}  Level = { price, touches, strength, from, to }
 *   support = onder de huidige koers, resistance = erboven; telkens de dichtstbijzijnde eerst.
 */
export function supportResistance(candles, swings, { tolerance = 0.015, max = 3 } = {}) {
  if (!candles.length) return { support: [], resistance: [] };
  const price = candles[candles.length - 1].close;
  const points = [...swings.highs, ...swings.lows].sort((a, b) => a.price - b.price);

  const clusters = [];
  for (const p of points) {
    const c = clusters[clusters.length - 1];
    if (c && (p.price - c.min) / c.min <= tolerance) c.pts.push(p);
    else clusters.push({ pts: [p], min: p.price });
  }

  const n = candles.length;
  const levels = clusters.map((c) => {
    const avg = c.pts.reduce((s, p) => s + p.price, 0) / c.pts.length;
    const strength = c.pts.reduce((s, p) => s + 0.5 + 0.5 * (p.i / n), 0); // 0.5 … 1 per aanraking
    const idx = c.pts.map((p) => p.i);
    return { price: avg, touches: c.pts.length, strength: Math.round(strength * 100) / 100, from: Math.min(...idx), to: Math.max(...idx) };
  });

  const byDistance = (a, b) => Math.abs(a.price - price) - Math.abs(b.price - price);
  return {
    support: levels.filter((l) => l.price < price).sort(byDistance).slice(0, max),
    resistance: levels.filter((l) => l.price >= price).sort(byDistance).slice(0, max),
  };
}

/**
 * RSI/prijs-divergentie op basis van de laatste twee swing-punten (met RSI-waarde op die candle).
 *  - bullish: prijs maakt een lagere bodem, RSI een hogere bodem
 *  - bearish: prijs maakt een hogere top, RSI een lagere top
 * Alleen recente divergenties tellen (tweede punt binnen `maxAge` candles van het einde).
 * @returns {{ type: 'bullish'|'bearish', from, to, price, rsi, age } | null}  de meest recente
 */
export function detectDivergence(candles, swings, rsiValues, { maxAge = 20, minRsiDiff = 2 } = {}) {
  const end = candles.length - 1;
  const usable = (pts) => pts.filter((p) => rsiValues[p.i] != null).slice(-2);
  const found = [];

  const lows = usable(swings.lows);
  if (lows.length === 2) {
    const [a, b] = lows;
    if (end - b.i <= maxAge && b.price < a.price && rsiValues[b.i] - rsiValues[a.i] >= minRsiDiff)
      found.push({ type: 'bullish', from: a.i, to: b.i, price: [a.price, b.price], rsi: [rsiValues[a.i], rsiValues[b.i]], age: end - b.i });
  }
  const highs = usable(swings.highs);
  if (highs.length === 2) {
    const [a, b] = highs;
    if (end - b.i <= maxAge && b.price > a.price && rsiValues[a.i] - rsiValues[b.i] >= minRsiDiff)
      found.push({ type: 'bearish', from: a.i, to: b.i, price: [a.price, b.price], rsi: [rsiValues[a.i], rsiValues[b.i]], age: end - b.i });
  }
  return found.sort((x, y) => x.age - y.age)[0] ?? null;
}
