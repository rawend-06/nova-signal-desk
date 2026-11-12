import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sma, ema, rsi, macd, bollinger, atr, volumeRatio, last } from '../src/analysis/indicators.js';

const close = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b} (±${eps})`);

test('sma: voortschrijdend gemiddelde, null tot er genoeg data is', () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(sma([1, 2], 3), [null, null]);
});

test('ema: start met SMA, daarna k = 2/(n+1)', () => {
  const out = ema([1, 2, 3, 4, 5], 3);
  assert.deepEqual(out.slice(0, 2), [null, null]);
  assert.equal(out[2], 2); // SMA van 1,2,3
  assert.equal(out[3], 3); // 4*0.5 + 2*0.5
  assert.equal(out[4], 4);
  assert.deepEqual(ema([1, 2], 5), [null, null]);
});

test('rsi: klassiek voorbeeld (Wilder / StockCharts)', () => {
  const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0, 46.03, 46.41, 46.22, 45.64];
  const out = rsi(closes, 14);
  assert.equal(out[13], null);
  // StockCharts rondt tussenwaarden af, daarom ±0,15.
  close(out[14], 70.53, 0.15);
  close(out[15], 66.32, 0.15);
  close(out[16], 66.55, 0.15);
  close(out[17], 69.41, 0.15);
  close(out[19], 57.97, 0.15);
});

test('rsi: alleen stijgers = 100, alleen dalers = 0, vlak = 50', () => {
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  const down = Array.from({ length: 30 }, (_, i) => 100 - i);
  assert.equal(last(rsi(up)), 100);
  assert.equal(last(rsi(down)), 0);
  assert.equal(last(rsi(new Array(30).fill(5))), 50);
});

test('macd: lijn = EMA12 − EMA26, histogram = lijn − signaal', () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 5) * 10 + i * 0.2);
  const m = macd(closes);
  const e12 = ema(closes, 12);
  const e26 = ema(closes, 26);
  assert.equal(m.macd[24], null);
  close(m.macd[60], e12[60] - e26[60], 1e-9);
  assert.equal(m.signal[32], null); // 26-1 + 9-1 = 33 → eerste signaalwaarde op index 33
  assert.notEqual(m.signal[33], null);
  close(m.histogram[60], m.macd[60] - m.signal[60], 1e-9);
});

test('bollinger: midden = SMA, bandbreedte volgt standaardafwijking', () => {
  const closes = [1, 2, 3, 4, 5];
  const b = bollinger(closes, 5, 2);
  assert.equal(b.mid[4], 3);
  const sd = Math.sqrt(2); // populatie-sd van 1..5
  close(b.upper[4], 3 + 2 * sd, 1e-9);
  close(b.lower[4], 3 - 2 * sd, 1e-9);
  close(b.percentB[4], (5 - b.lower[4]) / (b.upper[4] - b.lower[4]), 1e-9);
  // vlakke reeks → geen deling door nul
  assert.equal(last(bollinger(new Array(25).fill(7)).percentB), 0.5);
});

test('atr: constante true range geeft die waarde terug', () => {
  const candles = Array.from({ length: 30 }, (_, i) => ({ high: 102 + i, low: 100 + i, close: 101 + i }));
  const a = atr(candles, 14);
  assert.equal(a[13], null);
  // high − low = 2; |high − vorige close| = 2; |low − vorige close| = 0 → true range = 2
  close(last(a), 2, 1e-9);
});

test('volumeRatio: t.o.v. gemiddelde van de voorgaande candles', () => {
  const v = [...new Array(20).fill(100), 300];
  assert.equal(volumeRatio(v, 20)[20], 3);
  assert.equal(volumeRatio(v, 20)[19], null);
});
