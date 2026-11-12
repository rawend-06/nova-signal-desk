import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swingPoints, marketStructure, supportResistance, detectDivergence } from '../src/analysis/structure.js';

// Maakt candles uit een lijst slotkoersen; high/low = close ± 0.5.
const fromCloses = (closes) =>
  closes.map((c, i) => ({ time: i * 3_600_000, open: c, high: c + 0.5, low: c - 0.5, close: c, volume: 100 }));

// Zigzag met gegeven toppen en bodems, elk punt 5 candles uit elkaar (lineair ertussen).
function zigzag(points) {
  const out = [points[0]];
  for (let k = 1; k < points.length; k++) {
    for (let s = 1; s <= 5; s++) out.push(points[k - 1] + ((points[k] - points[k - 1]) * s) / 5);
  }
  return out;
}

test('swingPoints vindt toppen en bodems, niet de randen', () => {
  const candles = fromCloses(zigzag([10, 20, 12, 22, 14, 24, 16]));
  const { highs, lows } = swingPoints(candles);
  assert.deepEqual(highs.map((h) => h.price), [20.5, 22.5, 24.5]);
  assert.deepEqual(lows.map((l) => l.price), [11.5, 13.5]);
});

test('swingPoints: gelijke toppen tellen één keer', () => {
  const closes = [1, 2, 3, 5, 5, 3, 2, 1, 1];
  const { highs } = swingPoints(fromCloses(closes), { left: 2, right: 2 });
  assert.equal(highs.length, 1);
});

test('marketStructure: up / down / range / unknown', () => {
  const up = swingPoints(fromCloses(zigzag([10, 20, 12, 22, 14, 24, 16])));
  assert.equal(marketStructure(up).trend, 'up');
  const down = swingPoints(fromCloses(zigzag([24, 14, 22, 12, 20, 10, 18])));
  assert.equal(marketStructure(down).trend, 'down');
  const range = swingPoints(fromCloses(zigzag([10, 20, 12, 20, 12, 20, 12])));
  assert.equal(marketStructure(range).trend, 'range'); // gelijke toppen → niet hoger
  assert.equal(marketStructure({ highs: [], lows: [] }).trend, 'unknown');
});

test('supportResistance clustert nabije swing-punten tot één zone', () => {
  // Toppen rond 100 (99.8, 100.4, 100.1 → één zone), bodem rond 80.
  const candles = fromCloses(zigzag([90, 100, 80, 100.2, 80.5, 99.6, 85]));
  const sw = swingPoints(candles);
  const { support, resistance } = supportResistance(candles, sw);
  assert.ok(resistance.length >= 1);
  const top = resistance[0];
  assert.ok(Math.abs(top.price - 100.4) < 1, `weerstand ${top.price}`);
  assert.equal(top.touches, 3);
  assert.ok(support[0].price < 85);
  assert.ok(support.every((l) => l.price < 85) && resistance.every((l) => l.price >= 85));
});

test('supportResistance: lege invoer geeft lege lijsten', () => {
  assert.deepEqual(supportResistance([], { highs: [], lows: [] }), { support: [], resistance: [] });
});

test('detectDivergence: bullish (lagere bodem prijs, hogere bodem RSI)', () => {
  const candles = fromCloses(zigzag([20, 10, 15, 8, 14, 12]));
  const sw = swingPoints(candles);
  const rsiVals = new Array(candles.length).fill(50);
  const [a, b] = sw.lows;
  rsiVals[a.i] = 25;
  rsiVals[b.i] = 35;
  const d = detectDivergence(candles, sw, rsiVals);
  assert.equal(d?.type, 'bullish');
});

test('detectDivergence: bearish (hogere top prijs, lagere top RSI)', () => {
  const candles = fromCloses(zigzag([10, 20, 15, 24, 16, 18]));
  const sw = swingPoints(candles);
  const rsiVals = new Array(candles.length).fill(50);
  const [a, b] = sw.highs;
  rsiVals[a.i] = 78;
  rsiVals[b.i] = 66;
  assert.equal(detectDivergence(candles, sw, rsiVals)?.type, 'bearish');
});

test('detectDivergence: geen divergentie bij gelijklopende RSI, of als hij te oud is', () => {
  const candles = fromCloses(zigzag([20, 10, 15, 8, 14, 12]));
  const sw = swingPoints(candles);
  const flat = new Array(candles.length).fill(50);
  assert.equal(detectDivergence(candles, sw, flat), null);

  const rsiVals = new Array(candles.length).fill(50);
  const [a, b] = sw.lows;
  rsiVals[a.i] = 25;
  rsiVals[b.i] = 35;
  assert.equal(detectDivergence(candles, sw, rsiVals, { maxAge: 0 }), null);
});
