// Verzamelt de actuele gegevens voor de "Waarom?"-sectie van een munt (muntpagina en chat).
import { analyzeTimeframe } from '../analysis/technical.js';
import { baselineRates, summarize } from '../accuracy/stats.js';
import { outcomeRows } from '../accuracy/rows.js';
import { confidenceLevel } from '../scoring/engine.js';
import { buildWhy } from './why.js';

const TIMEFRAMES = ['1d', '4h', '1h'];
const CANDLES = 300;

export function createExplainer({ config, signalsRepo, marketRepo, pulseRepo, runsRepo, candlesRepo, outcomesRepo, currency = null }) {
  const acc = config.scoring.accuracy;
  let cache = { count: -1, byAdvice: new Map() };

  /** Trefkans van eerdere signalen met dit advies, per meetmoment (herberekend zodra er nieuwe uitkomsten zijn). */
  function history(advice) {
    const count = outcomesRepo.okCount();
    if (count !== cache.count) cache = { count, byAdvice: new Map(), rows: outcomeRows(outcomesRepo, config) };
    if (!cache.byAdvice.has(advice)) {
      cache.byAdvice.set(
        advice,
        acc.horizons.map((hz) => {
          const rows = cache.rows.filter((r) => r.horizonH === hz.hours);
          const base = baselineRates(rows, hz, acc);
          return { hours: hz.hours, summary: summarize(rows.filter((r) => r.advice === advice), base, hz, acc) };
        }),
      );
    }
    return cache.byAdvice.get(advice);
  }

  /** @returns {object|null} de Waarom-sectie, of null voor een onbekende munt */
  function forCoin(symbol, now = Date.now()) {
    const coin = config.coins.coins.find((c) => c.symbol === symbol);
    if (!coin) return null;
    const candles = Object.fromEntries(TIMEFRAMES.map((tf) => [tf, candlesRepo.get(symbol, tf, CANDLES)]));
    const analyses = Object.fromEntries(
      TIMEFRAMES.map((tf) => {
        try {
          return [tf, analyzeTimeframe(candles[tf], tf)];
        } catch {
          return [tf, null];
        }
      }),
    );
    const s = signalsRepo.history(symbol, 1)[0] ?? null;
    const signal = s && { ...s, confidenceLevel: confidenceLevel(s.confidence, config.scoring.confidenceLevels) };
    const latest = (agent) => runsRepo.latestCoinResults(agent).find((r) => r.coin === symbol) ?? null;
    const pulse = latest('pulse');
    const pulseRun = runsRepo.lastAgentRun('pulse');
    return buildWhy({
      currency: currency?.view() ?? null,
      symbol,
      analyses,
      candles1d: candles['1d'],
      candleTimes: Object.fromEntries(TIMEFRAMES.map((tf) => [tf, candles[tf].at(-1)?.time ?? null])),
      market: marketRepo.latestSnapshots().find((m) => m.coin === symbol) ?? null,
      signal,
      sentinel: latest(config.scoring.riskAgent),
      pulse: pulse && { ...pulse, ts: pulseRun?.status === 'ok' ? (pulseRun.finishedAt ?? pulseRun.startedAt) : null },
      events: pulseRepo.upcomingEvents({ now }),
      history: signal ? history(signal.advice) : [],
      scoring: config.scoring,
      now,
    });
  }

  return { forCoin };
}
