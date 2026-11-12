import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTimeframe, combineTimeframes, MIN_CANDLES } from '../src/analysis/technical.js';
import { createCandlesRepo } from '../src/db/repos/candles.js';
import trendline from '../src/agents/trendline.js';
import { makeContext } from './helpers.js';

const HOUR = 3_600_000;

/** Genereert candles uit een slotkoersreeks (deterministisch, met lichte ruis in high/low). */
function candlesFrom(closes, { tfMs = HOUR, end = Date.now(), volume = 100 } = {}) {
  const start = end - closes.length * tfMs;
  return closes.map((c, i) => {
    const prev = i ? closes[i - 1] : c;
    return {
      time: start + i * tfMs,
      open: prev,
      high: Math.max(prev, c) * 1.004,
      low: Math.min(prev, c) * 0.996,
      close: c,
      volume,
    };
  });
}

// Stijgende trend met golfjes: hogere toppen en bodems.
const uptrend = (n = 260) => Array.from({ length: n }, (_, i) => 100 + i * 0.5 + Math.sin(i / 4) * 3);
const downtrend = (n = 260) => Array.from({ length: n }, (_, i) => 300 - i * 0.5 + Math.sin(i / 4) * 3);

test('analyzeTimeframe geeft null bij te weinig candles', () => {
  assert.equal(analyzeTimeframe(candlesFrom(uptrend(MIN_CANDLES - 1)), '1d'), null);
  assert.equal(analyzeTimeframe(null, '1d'), null);
});

test('stijgende trend → positieve score met redenen vóór', () => {
  const a = analyzeTimeframe(candlesFrom(uptrend()), '1d');
  assert.ok(a.score > 20, `score ${a.score}`);
  assert.equal(a.trend.aboveEma200, true);
  assert.equal(a.trend.structure, 'up');
  assert.ok(a.pros.some((p) => p.includes('boven EMA200')));
  assert.ok(a.confidence > 0.3);
  assert.ok(a.score <= 100 && a.score >= -100);
});

test('dalende trend → negatieve score met redenen tegen', () => {
  const a = analyzeTimeframe(candlesFrom(downtrend()), '1d');
  assert.ok(a.score < -20, `score ${a.score}`);
  assert.equal(a.trend.aboveEma200, false);
  assert.ok(a.cons.some((c) => c.includes('onder EMA200')));
});

test('te weinig candles voor EMA200 → waarschuwing en lagere betrouwbaarheid', () => {
  const short = analyzeTimeframe(candlesFrom(uptrend(100)), '4h');
  const long = analyzeTimeframe(candlesFrom(uptrend(260)), '4h');
  assert.equal(short.trend.aboveEma200, null);
  assert.ok(short.warnings.some((w) => w.includes('EMA200')));
  assert.ok(short.confidence <= long.confidence);
});

test('overbought RSI na een scherpe stijging wordt als nadeel gemeld', () => {
  const closes = [...new Array(120).fill(100), ...Array.from({ length: 30 }, (_, i) => 100 + i * 2)];
  const a = analyzeTimeframe(candlesFrom(closes), '1h');
  assert.ok(a.indicators.rsi >= 70);
  assert.ok(a.cons.some((c) => c.includes('overbought')));
});

test('alle getallen zijn eindig, ook bij een volledig vlakke koers', () => {
  const a = analyzeTimeframe(candlesFrom(new Array(250).fill(50), { volume: 0 }), '1d');
  assert.ok(Number.isFinite(a.score) && Number.isFinite(a.confidence));
  assert.ok(a.score >= -100 && a.score <= 100);
});

test('combineTimeframes: eensgezind → hogere betrouwbaarheid dan tegenstrijdig', () => {
  const up = analyzeTimeframe(candlesFrom(uptrend()), '1d');
  const down = analyzeTimeframe(candlesFrom(downtrend()), '4h');
  const up2 = analyzeTimeframe(candlesFrom(uptrend(240)), '4h');

  const agree = combineTimeframes({ '1d': up, '4h': up2, '1h': null });
  const conflict = combineTimeframes({ '1d': up, '4h': down, '1h': null });
  assert.ok(agree.agreement > conflict.agreement);
  assert.ok(agree.confidence > conflict.confidence);
  assert.ok(Math.abs(agree.score) > Math.abs(conflict.score));
  assert.ok(conflict.warnings.some((w) => w.includes('spreken elkaar tegen')));
  assert.ok(agree.pros.some((p) => p.includes('Alle timeframes')));
  assert.ok(agree.warnings.some((w) => w.includes('1h')));
});

test('combineTimeframes: niets beschikbaar → null; één timeframe → lagere betrouwbaarheid', () => {
  assert.equal(combineTimeframes({ '1h': null, '4h': null, '1d': null }), null);
  const up = analyzeTimeframe(candlesFrom(uptrend()), '1d');
  const one = combineTimeframes({ '1d': up });
  assert.equal(one.agreement, null);
  assert.ok(one.confidence < up.confidence);
});

// ── De agent zelf ──

function setup(coinsData) {
  const ctx = makeContext();
  const repo = createCandlesRepo(ctx.db);
  const now = Date.now();
  for (const [coin, closesByTf] of Object.entries(coinsData)) {
    for (const [tf, closes] of Object.entries(closesByTf)) {
      const tfMs = { '1h': HOUR, '4h': 4 * HOUR, '1d': 24 * HOUR }[tf];
      repo.saveMany(coin, tf, candlesFrom(closes, { tfMs, end: now }));
    }
  }
  return { repo, now };
}

test('candles-repo: bewaart, overschrijft en geeft oud → nieuw', () => {
  const { repo } = setup({ BTC: { '1d': uptrend(10) } });
  const rows = repo.get('BTC', '1d', 5);
  assert.equal(rows.length, 5);
  assert.ok(rows[0].time < rows[4].time);
  repo.saveMany('BTC', '1d', [{ ...rows[4], close: 1 }]);
  assert.equal(repo.get('BTC', '1d', 1)[0].close, 1);
  assert.equal(repo.get('BTC', '1d', 100).length, 10);
  assert.equal(repo.newestTime('XXX', '1d'), null);
});

test('trendline-agent: beoordeelt munten met data en laat de rest weg', async () => {
  const { repo, now } = setup({
    BTC: { '1h': uptrend(), '4h': uptrend(), '1d': uptrend() },
    ETH: { '1d': downtrend() },
  });
  const res = await trendline.run({ candles: repo, coins: ['BTC', 'ETH', 'SOL'], now });
  assert.ok(res.coins.BTC.score > 20);
  assert.ok(res.coins.ETH.score < -20);
  assert.ok(res.coins.ETH.warnings.some((w) => w.includes('1h')));
  assert.equal(res.coins.SOL, undefined);
  assert.deepEqual(res.meta.missing, ['SOL']);
  assert.ok(res.meta.levels.BTC.support || res.meta.levels.BTC.resistance);
  assert.ok(res.meta.levels.BTC.atr > 0);
});

test('trendline-agent: zonder candles geeft hij eerlijk niets terug (geen verzonnen data)', async () => {
  const { repo, now } = setup({});
  const res = await trendline.run({ candles: repo, coins: ['BTC'], now });
  assert.deepEqual(res.coins, {});
  assert.match(res.meta.note, /geen candles/i);
});

test('trendline-agent: verouderde candles verlagen de betrouwbaarheid en geven een waarschuwing', async () => {
  const fresh = setup({ BTC: { '1d': uptrend() } });
  const stale = setup({ BTC: { '1d': uptrend() } });
  const a = await trendline.run({ candles: fresh.repo, coins: ['BTC'], now: fresh.now });
  const b = await trendline.run({ candles: stale.repo, coins: ['BTC'], now: stale.now + 10 * 24 * HOUR });
  assert.ok(b.coins.BTC.warnings.some((w) => w.includes('Verouderde')));
  assert.ok(b.coins.BTC.confidence < a.coins.BTC.confidence);
});

test('trendline-resultaat voldoet aan het agent-contract', async () => {
  const { normalizeResult } = await import('../src/core/agentContract.js');
  const { repo, now } = setup({ BTC: { '1h': uptrend(), '4h': uptrend(), '1d': uptrend() } });
  const raw = await trendline.run({ candles: repo, coins: ['BTC'], now });
  const out = normalizeResult(raw);
  assert.ok(out.coins.BTC);
  assert.ok(Object.keys(out.coins.BTC.factors).length > 5, 'factoren voor de leer-job blijven behouden');
  assert.ok(!out.meta.truncated);
});
