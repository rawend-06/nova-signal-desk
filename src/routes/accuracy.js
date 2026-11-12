// Track record (fase 5): trefkans per adviestype, munt en betrouwbaarheidsniveau + laatste backtest.
import { Router } from 'express';
import { confidenceLevel } from '../scoring/engine.js';
import { buildTrackRecord, overallVerdict } from '../accuracy/stats.js';

export function createAccuracyRouter({ outcomesRepo, outcomeChecker, config }) {
  const router = Router();
  const acc = config.scoring.accuracy;
  const memeSet = new Set(config.coins.coins.filter((c) => c.meme).map((c) => c.symbol));

  router.get('/', (req, res) => {
    const rows = outcomesRepo.okRows().map((r) => ({
      signalId: r.signal_id,
      coin: r.coin,
      advice: r.advice,
      confidenceLevel: confidenceLevel(r.confidence, config.scoring.confidenceLevels),
      meme: memeSet.has(r.coin),
      horizonH: r.horizon_h,
      returnPct: r.return_pct,
      trade: r.trade,
    }));
    const record = buildTrackRecord(rows, acc);
    const total = outcomesRepo.totalSignals();
    const firstTs = outcomesRepo.firstSignalTs();
    res.json({
      signals: total,
      firstSignalTs: firstTs,
      measured: Object.fromEntries(record.map((h) => [h.hours, h.n])),
      noData: outcomesRepo.noDataCounts(),
      verdict: overallVerdict(record, acc),
      definitions: {
        buyMinReturnPct: acc.buyMinReturnPct,
        avoidMaxReturnPct: acc.avoidMaxReturnPct,
        minSamples: acc.minSamples,
      },
      record,
      recent: outcomesRepo.recent(15).map((r) => ({
        signalId: r.signal_id,
        coin: r.coin,
        advice: r.advice,
        ts: r.ts,
        horizonH: r.horizon_h,
        returnPct: r.return_pct,
        trade: r.trade,
      })),
      backtest: outcomesRepo.latestBacktest(),
      checker: outcomeChecker.status(),
    });
  });

  return router;
}
