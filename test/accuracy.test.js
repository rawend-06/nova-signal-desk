// Fase 5: uitkomsten meten, trefkans vs. toeval, checker en backtest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeOutcome, HOUR } from '../src/accuracy/outcomes.js';
import { isHit, baselineRates, summarize, buildTrackRecord, overallVerdict } from '../src/accuracy/stats.js';
import { backtestCoin, runBacktest, signalAt } from '../src/backtest/engine.js';
import { loadConfigFiles } from '../src/config/files.js';
import { makeContext } from './helpers.js';

const config = loadConfigFiles();
const ACC = config.scoring.accuracy;
const T0 = Date.UTC(2026, 10, 1, 12, 20); // signaal om 12:20
const DAY = 24 * HOUR;

/** 1u-candles vanaf `from` (afgekapt op het uur) met koersen uit `fn(i)`. */
function hourly(from, count, fn) {
  const start = Math.floor(from / HOUR) * HOUR;
  return Array.from({ length: count }, (_, i) => {
    const close = fn(i);
    return { time: start + i * HOUR, open: close, high: close * 1.001, low: close * 0.999, close, volume: 1 };
  });
}

// ── Configuratie ──

test('accuracy-config: standaardwaarden en validatie', () => {
  assert.deepEqual(ACC.horizons.map((h) => h.hours), [24, 72, 168]);
  assert.equal(ACC.minSamples, 30);
});

// ── computeOutcome ──

test('computeOutcome: begin- en eindkoers = slot van de laatst gesloten candle (geen vooruitkijken)', () => {
  const candles = hourly(T0 - 5 * HOUR, 5 + 30, (i) => 100 + i); // koers stijgt 1 per uur
  const o = computeOutcome({ candles, ts: T0, horizonH: 24, advice: 'WACHTEN', levels: null });
  assert.equal(o.status, 'ok');
  // Candle 11:00–12:00 sloot om 12:00 (index 6 vanaf T0-5h → 11:00 = i 5? eerste candle = 07:00).
  const startClose = candles.find((c) => c.time + HOUR <= T0 && c.time + 2 * HOUR > T0).close;
  assert.equal(o.priceStart, startClose);
  const expectedEnd = candles.filter((c) => c.time + HOUR <= T0 + 24 * HOUR).at(-1).close;
  assert.equal(o.priceEnd, expectedEnd);
  assert.ok(Math.abs(o.returnPct - ((expectedEnd - startClose) / startClose) * 100) < 0.01);
});

test('computeOutcome: geen candles of te veel gaten → no_data (niet gokken)', () => {
  assert.equal(computeOutcome({ candles: [], ts: T0, horizonH: 24, advice: 'WACHTEN' }).status, 'no_data');
  const sparse = hourly(T0 - 3 * HOUR, 30, (i) => 100).filter((_, i) => i < 4 || i === 29); // bijna alles weg
  const o = computeOutcome({ candles: sparse, ts: T0, horizonH: 24, advice: 'WACHTEN' });
  assert.equal(o.status, 'no_data');
  assert.match(o.note, /ontbrekende candles|meetmoment/);
  // Laatste candle te oud voor het meetmoment
  const old = hourly(T0 - 3 * HOUR, 6, () => 100);
  assert.equal(computeOutcome({ candles: old, ts: T0, horizonH: 24, advice: 'WACHTEN' }).status, 'no_data');
});

test('computeOutcome: stop eerst geraakt bij KOPEN OVERWEGEN; stop wint bij beide in één candle', () => {
  const base = hourly(T0 - 3 * HOUR, 40, () => 100);
  const levels = { stop: 95, targets: [110] };
  const withStop = base.map((c, i) => (i === 10 ? { ...c, low: 94 } : c));
  assert.equal(computeOutcome({ candles: withStop, ts: T0, horizonH: 24, advice: 'KOPEN OVERWEGEN', levels }).trade, 'stop');
  const both = base.map((c, i) => (i === 10 ? { ...c, low: 94, high: 111 } : c));
  assert.equal(computeOutcome({ candles: both, ts: T0, horizonH: 24, advice: 'KOPEN OVERWEGEN', levels }).trade, 'stop');
  const target = base.map((c, i) => (i === 10 ? { ...c, high: 111 } : c));
  assert.equal(computeOutcome({ candles: target, ts: T0, horizonH: 24, advice: 'KOPEN OVERWEGEN', levels }).trade, 'target');
  assert.equal(computeOutcome({ candles: base, ts: T0, horizonH: 24, advice: 'KOPEN OVERWEGEN', levels }).trade, 'none');
  assert.equal(computeOutcome({ candles: base, ts: T0, horizonH: 24, advice: 'WACHTEN', levels }).trade, null);
});

// ── Stats ──

const hz = { hours: 24, waitBandPct: 2 };

test('isHit: definities per adviestype', () => {
  assert.equal(isHit('KOPEN OVERWEGEN', 0.5, hz, ACC), true);
  assert.equal(isHit('KOPEN OVERWEGEN', 0.4, hz, ACC), false);
  assert.equal(isHit('VERMIJDEN', 0, hz, ACC), true);
  assert.equal(isHit('VERMIJDEN', 0.1, hz, ACC), false);
  assert.equal(isHit('WACHTEN', -1.9, hz, ACC), true);
  assert.equal(isHit('WACHTEN', 2.1, hz, ACC), false);
});

const row = (advice, returnPct, extra = {}) => ({ signalId: Math.random(), coin: 'BTC', advice, confidenceLevel: 'middel', meme: false, horizonH: 24, returnPct, trade: null, ...extra });

test('summarize: onder minSamples → te weinig data, geen oordeel', () => {
  const rows = Array.from({ length: 10 }, () => row('KOPEN OVERWEGEN', 5));
  const base = baselineRates(rows, hz, ACC);
  const s = summarize(rows, base, hz, ACC);
  assert.equal(s.verdict, 'te_weinig_data');
  assert.equal(s.hitRate, 1);
  assert.equal(s.z, null);
});

test('summarize: alles stijgt → een koopadvies met 100% trefkans is NIET beter dan toeval', () => {
  const all = Array.from({ length: 100 }, (_, i) => row(i % 2 ? 'KOPEN OVERWEGEN' : 'WACHTEN', 3));
  const base = baselineRates(all, hz, ACC); // basis: kopen was altijd raak
  const buys = all.filter((r) => r.advice === 'KOPEN OVERWEGEN');
  const s = summarize(buys, base, hz, ACC);
  assert.equal(s.hitRate, 1);
  assert.equal(s.expectedRate, 1);
  assert.equal(s.verdict, 'gelijk');
});

test('summarize: duidelijk beter en duidelijk slechter dan toeval', () => {
  // Markt: 50% van de koersen stijgt. Koopsignalen vallen alleen bij stijgers → beter.
  const ups = Array.from({ length: 60 }, () => row('KOPEN OVERWEGEN', 4));
  const downs = Array.from({ length: 60 }, () => row('WACHTEN', -6));
  const base = baselineRates([...ups, ...downs], hz, ACC);
  assert.equal(summarize(ups, base, hz, ACC).verdict, 'beter');
  const badBuys = downs.map((r) => ({ ...r, advice: 'KOPEN OVERWEGEN' }));
  const base2 = baselineRates([...ups.map((r) => ({ ...r, advice: 'WACHTEN' })), ...badBuys], hz, ACC);
  assert.equal(summarize(badBuys, base2, hz, ACC).verdict, 'slechter');
});

test('buildTrackRecord: groepeert per advies, vertrouwen, soort munt en munt; trades en meerrendement', () => {
  const rows = [
    row('KOPEN OVERWEGEN', 3, { trade: 'target', confidenceLevel: 'hoog' }),
    row('KOPEN OVERWEGEN', -4, { trade: 'stop', coin: 'PEPE', meme: true, confidenceLevel: 'laag' }),
    row('VERMIJDEN', -2, { coin: 'PEPE', meme: true }),
    row('WACHTEN', 0.5),
    row('WACHTEN', 1, { horizonH: 72 }),
  ];
  const rec = buildTrackRecord(rows, ACC);
  assert.deepEqual(rec.map((h) => h.hours), [24, 72, 168]);
  const d1 = rec[0];
  assert.equal(d1.n, 4);
  assert.equal(d1.byAdvice['KOPEN OVERWEGEN'].n, 2);
  assert.equal(d1.byAdvice['KOPEN OVERWEGEN'].hits, 1);
  assert.equal(d1.byConfidence.hoog.n, 1);
  assert.equal(d1.byType['meme coins'].n, 2);
  assert.deepEqual(Object.keys(d1.byCoin), ['BTC', 'PEPE']);
  assert.deepEqual(d1.trades, { n: 2, target: 1, stop: 1, none: 0 });
  assert.ok(Math.abs(d1.buyExcessReturnPct - 0.125) < 0.011); // koop gem. -0,5 vs. alle signalen -0,625
  assert.equal(rec[2].n, 0);
});

test('overallVerdict: te weinig data, toeval en beter worden eerlijk benoemd', () => {
  const empty = buildTrackRecord([], ACC);
  assert.equal(overallVerdict(empty, ACC).status, 'te_weinig_data');
  const wait = Array.from({ length: 40 }, (_, i) => row('WACHTEN', i % 2 ? 1 : -1));
  assert.equal(overallVerdict(buildTrackRecord(wait, ACC), ACC).status, 'toeval');
  const mixed = [...Array.from({ length: 60 }, () => row('KOPEN OVERWEGEN', 4)), ...Array.from({ length: 60 }, () => row('WACHTEN', -6))];
  const v = overallVerdict(buildTrackRecord(mixed, ACC), ACC);
  assert.equal(v.status, 'beter');
  assert.match(v.text, /KOPEN OVERWEGEN/);
});

// ── Checker + database ──

function saveSignal(ctx, { runId, ts, coin = 'BTC', advice = 'WACHTEN', levels = null, confidence = 0.5 }) {
  ctx.signalsRepo.saveRun(runId, ts, [
    { coin, advice, score: 10, baseScore: 10, confidence, risk: 0.2, price: 100, levels, horizon: null, pros: [], cons: [], warnings: [], why: [], contributors: [], modelVersion: 'v1' },
  ]);
}

test('uitkomst-checker: meet alleen als het meetmoment voorbij is, en slechts één keer', () => {
  const ctx = makeContext();
  ctx.candlesRepo.saveMany('BTC', '1h', hourly(T0 - 4 * HOUR, 24 * 8, (i) => 100 + i * 0.1), 'test');
  saveSignal(ctx, { runId: 1, ts: T0 });

  assert.equal(ctx.outcomeChecker.check(T0 + 10 * HOUR).saved, 0); // 24u nog niet voorbij
  const r1 = ctx.outcomeChecker.check(T0 + 25 * HOUR);
  assert.equal(r1.saved, 1);
  assert.equal(ctx.outcomeChecker.check(T0 + 26 * HOUR).saved, 0); // niet dubbel
  const r2 = ctx.outcomeChecker.check(T0 + 8 * DAY);
  assert.equal(r2.saved, 2); // 72u en 7d
  const rows = ctx.outcomesRepo.okRows();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.horizon_h).sort((a, b) => a - b), [24, 72, 168]);
  assert.ok(rows.every((r) => r.return_pct > 0));
});

test('uitkomst-checker: ontbrekende candles → eerst wachten, na de coulance-periode "no_data"', () => {
  const ctx = makeContext();
  saveSignal(ctx, { runId: 1, ts: T0 });
  const early = ctx.outcomeChecker.check(T0 + 25 * HOUR);
  assert.equal(early.waiting, 1);
  assert.equal(early.noData, 0);
  const late = ctx.outcomeChecker.check(T0 + 24 * HOUR + (ACC.graceHours + 1) * HOUR);
  assert.equal(late.noData, 1);
  assert.equal(ctx.outcomesRepo.okRows().length, 0);
  assert.deepEqual(ctx.outcomesRepo.noDataCounts(), { 24: 1 });
});

test('/api/accuracy-router: track record uit opgeslagen uitkomsten', async () => {
  const ctx = makeContext();
  ctx.candlesRepo.saveMany('BTC', '1h', hourly(T0 - 4 * HOUR, 24 * 3, (i) => 100 + i), 'test');
  saveSignal(ctx, { runId: 1, ts: T0, advice: 'KOPEN OVERWEGEN', confidence: 0.7, levels: { stop: 50, targets: [500] } });
  ctx.outcomeChecker.check(T0 + 26 * HOUR);

  const { createAccuracyRouter } = await import('../src/routes/accuracy.js');
  const router = createAccuracyRouter(ctx);
  const handler = router.stack.find((l) => l.route?.path === '/').route.stack[0].handle;
  let body;
  handler({}, { json: (b) => (body = b) });
  assert.equal(body.signals, 1);
  assert.equal(body.measured[24], 1);
  assert.equal(body.record[0].byAdvice['KOPEN OVERWEGEN'].n, 1);
  assert.equal(body.record[0].byConfidence.hoog.n, 1);
  assert.equal(body.verdict.status, 'te_weinig_data');
  assert.equal(body.backtest, null);
});

test('backtests worden opgeslagen en teruggelezen', () => {
  const ctx = makeContext();
  const id = ctx.outcomesRepo.saveBacktest({ a: 1 }, { summary: { ok: true } });
  const bt = ctx.outcomesRepo.latestBacktest();
  assert.equal(bt.id, id);
  assert.deepEqual(bt.result, { summary: { ok: true } });
});

// ── Backtest ──

/** Dagcandles met een sinus-trend + ruis (deterministisch). */
function daily(n, { drift = 0.001, amp = 0.03, start = 100 } = {}) {
  let p = start;
  return Array.from({ length: n }, (_, i) => {
    const open = p;
    p = p * (1 + drift + amp * Math.sin(i / 6) * 0.3 + 0.01 * Math.sin(i * 1.7));
    const hi = Math.max(open, p) * 1.01;
    const lo = Math.min(open, p) * 0.99;
    return { time: Date.UTC(2024, 0, 1) + i * DAY, open, high: hi, low: lo, close: p, volume: 1000 };
  });
}

test('backtest: te weinig candles → overgeslagen, geen verzonnen resultaat', () => {
  const r = backtestCoin({ symbol: 'X', candles: daily(150) }, config.scoring);
  assert.match(r.skipped, /te weinig/);
  const run = runBacktest([{ symbol: 'X', candles: daily(150) }], config.scoring);
  assert.equal(run.summary.coins, 0);
  assert.equal(run.summary.verdict.status, 'geen_data');
});

test('backtest: signalAt gebruikt alleen candles tot en met de dag zelf', () => {
  const candles = daily(320);
  const a = signalAt('X', candles.slice(0, 300), config.scoring);
  const changedFuture = candles.map((c, i) => (i >= 300 ? { ...c, close: c.close * 5, high: c.high * 5 } : c));
  const b = signalAt('X', changedFuture.slice(0, 300), config.scoring);
  assert.deepEqual(a, b);
  assert.ok(['KOPEN OVERWEGEN', 'WACHTEN', 'VERMIJDEN'].includes(a.advice));
});

test('backtest: rekent kosten mee en vergelijkt met kopen en houden', () => {
  const candles = daily(520);
  const free = backtestCoin({ symbol: 'X', candles }, config.scoring, { feePct: 0, slippagePct: 0 });
  const costly = backtestCoin({ symbol: 'X', candles }, config.scoring, { feePct: 1, slippagePct: 0 });
  assert.equal(free.days, 520 - 200);
  assert.ok(free.trades > 0, 'de testreeks geeft minstens één koopsignaal');
  assert.equal(free.trades, costly.trades);
  assert.ok(costly.strategyReturnPct < free.strategyReturnPct, 'kosten verlagen het resultaat');
  assert.ok(free.buyHoldReturnPct > costly.buyHoldReturnPct);
  assert.ok(free.timeInMarketPct > 0 && free.timeInMarketPct < 100);
  assert.ok(free.strategyMaxDrawdownPct <= 0);
  const stats = free.tradeList.map((t) => t.reason);
  assert.ok(stats.every((x) => ['stop', 'doel', 'vermijden', 'max. houdduur', 'einde test'].includes(x)));
  // Geen trade houdt langer dan de maximale houdduur (behalve het laatste "einde test").
  assert.ok(free.tradeList.filter((t) => t.reason !== 'einde test').every((t) => t.days <= 7));
});

test('backtest: samenvatting en eerlijk oordeel', () => {
  const run = runBacktest([{ symbol: 'X', candles: daily(520) }, { symbol: 'Y', meme: true, candles: daily(520, { drift: -0.002 }) }], config.scoring);
  assert.equal(run.summary.coins, 2);
  assert.ok(['beter', 'slechter', 'gelijk', 'geen_trades'].includes(run.summary.verdict.status));
  assert.ok(run.notes.some((n) => /sentiment/.test(n)));
  assert.equal(run.record.length, 3);
  assert.ok(run.coins.every((c) => !('rows' in c) && !('tradeList' in c)));
  assert.doesNotThrow(() => JSON.stringify(run));
});
