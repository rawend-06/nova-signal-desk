// Overzichtstabel van alle gevolgde munten (fase 6): advies, score, betrouwbaarheid, 24u-verandering, sentiment.
// Eén aanroep in plaats van vier, zodat sorteren en filteren in de browser snel blijft.
import { Router } from 'express';
import { confidenceLevel } from '../scoring/engine.js';
import { sourceStatuses } from './market.js';

export function createOverviewRouter({ config, signalsRepo, marketRepo, runsRepo, heartbeatsRepo }) {
  const router = Router();

  router.get('/', (req, res) => {
    const runId = signalsRepo.latestRunId();
    const signals = new Map((runId == null ? [] : signalsRepo.forRun(runId)).map((s) => [s.coin, s]));
    const market = new Map(marketRepo.latestSnapshots().map((m) => [m.coin, m]));
    const sentiment = new Map(runsRepo.latestCoinResults('pulse').map((r) => [r.coin, r]));
    const pulseRun = runsRepo.lastAgentRun('pulse');

    const coins = config.coins.coins.map((c) => {
      const s = signals.get(c.symbol);
      const m = market.get(c.symbol);
      const p = sentiment.get(c.symbol);
      return {
        coin: c.symbol,
        name: c.name,
        meme: !!c.meme,
        advice: s?.advice ?? null,
        score: s?.score ?? null,
        confidence: s?.confidence ?? null,
        confidenceLevel: s ? confidenceLevel(s.confidence, config.scoring.confidenceLevels) : null,
        risk: s?.risk ?? null,
        price: m?.price ?? s?.price ?? null,
        change24hPct: m?.change24hPct ?? null,
        change7dPct: m?.change7dPct ?? null,
        // Sentiment van Pulse (-100 … +100). null = te weinig berichten voor een score.
        sentiment: p ? { score: p.score, confidence: p.confidence } : null,
      };
    });

    res.json({
      runId,
      signalsTs: signals.size ? [...signals.values()][0].ts : null,
      marketTs: Math.max(0, ...[...market.values()].map((m) => m.ts)) || null,
      pulseTs: pulseRun ? (pulseRun.finishedAt ?? pulseRun.startedAt) : null,
      thresholds: config.scoring.thresholds,
      coins,
      sources: sourceStatuses(heartbeatsRepo),
    });
  });

  return router;
}
