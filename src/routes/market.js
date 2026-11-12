// Marktdata voor de UI: laatste momentopnames, globale cijfers en de status van elke databron.
import { Router } from 'express';

const SOURCE_LABELS = {
  binance: 'Binance (candles)',
  coingecko: 'CoinGecko (markt)',
  feargreed: 'Fear & Greed',
  fx: 'EUR/USD-koers',
};

export function createMarketRouter({ marketRepo, heartbeatsRepo }) {
  const router = Router();
  router.get('/', (req, res) => {
    const beats = heartbeatsRepo.all();
    res.json({
      coins: marketRepo.latestSnapshots(),
      global: marketRepo.latestGlobal(),
      sources: Object.entries(SOURCE_LABELS).map(([key, label]) => {
        const hb = beats.find((h) => h.task === `source.${key}`);
        return {
          key,
          label,
          lastOkAt: hb?.lastOkAt ?? null,
          lastErrorAt: hb?.lastErrorAt ?? null,
          lastError: hb?.lastError ?? null,
          failCount: hb?.failCount ?? 0,
        };
      }),
    });
  });
  return router;
}
