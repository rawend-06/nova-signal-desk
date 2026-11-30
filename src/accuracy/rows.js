// Gemeten uitkomsten in de vorm die accuracy/stats.js verwacht (Track record, chat en de Waarom-sectie).
import { confidenceLevel } from '../scoring/engine.js';

export function outcomeRows(outcomesRepo, config) {
  const memeSet = new Set(config.coins.coins.filter((c) => c.meme).map((c) => c.symbol));
  return outcomesRepo.okRows().map((r) => ({
    signalId: r.signal_id,
    coin: r.coin,
    advice: r.advice,
    confidenceLevel: confidenceLevel(r.confidence, config.scoring.confidenceLevels),
    meme: memeSet.has(r.coin),
    horizonH: r.horizon_h,
    returnPct: r.return_pct,
    trade: r.trade,
  }));
}
