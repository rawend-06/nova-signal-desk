// Track record (fase 5): trefkans per adviestype, munt en betrouwbaarheidsniveau + laatste backtest.
import { Router } from 'express';
import { buildTrackRecord, overallVerdict } from '../accuracy/stats.js';
import { outcomeRows } from '../accuracy/rows.js';

export function createAccuracyRouter({ outcomesRepo, outcomeChecker, config }) {
  const router = Router();
  const acc = config.scoring.accuracy;

  router.get('/', (req, res) => {
    const record = buildTrackRecord(outcomeRows(outcomesRepo, config), acc);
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
