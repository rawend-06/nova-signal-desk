// Signalen en het rapport van Nova voor de UI (fase 4).
import { Router } from 'express';
import { confidenceLevel } from '../scoring/engine.js';

const COIN_RE = /^[A-Z0-9]{1,15}$/;

export function createSignalsRouter({ signalsRepo, reportsRepo, reporter, config }) {
  const router = Router();
  const withLevel = (s) => s && { ...s, confidenceLevel: confidenceLevel(s.confidence, config.scoring.confidenceLevels) };

  // Laatste ronde met signalen + rapport.
  router.get('/', (req, res) => {
    const runId = signalsRepo.latestRunId();
    if (runId == null) return res.json({ runId: null, signals: [], overview: null, coinReports: {}, reporter: reporter.status() });
    const reports = reportsRepo.forRun(runId);
    const signals = signalsRepo.forRun(runId);
    // Tijdens een verlieslimiet-pauze noemt het rapport geen kansen.
    const paused = signals.find((s) => s.paused);
    const calm = (r) => r && paused ? { ...r, text: { ...r.text, samenvatting: paused.why[0], kansen: 'Tijdens de pauze toon ik geen kansen.' } } : r;
    const hidden = new Set(signals.filter((s) => s.paused).map((s) => s.coin));
    const overview = reports.find((r) => r.coin === null) ?? null;
    res.json({
      runId,
      signals: signals.map(withLevel),
      overview: calm(overview),
      // Is het rapport van deze ronde nog niet klaar, dan tonen we het vorige overzicht (gemarkeerd).
      previousOverview: overview ? null : calm(reportsRepo.latestOverview()),
      coinReports: Object.fromEntries(reports.filter((r) => r.coin && !hidden.has(r.coin)).map((r) => [r.coin, r])),
      reporter: reporter.status(),
      thresholds: config.scoring.thresholds,
    });
  });

  // Detail van één munt: laatste signaal, uitleg en geschiedenis.
  router.get('/:coin', (req, res) => {
    const coin = String(req.params.coin).toUpperCase();
    if (!COIN_RE.test(coin)) return res.status(400).json({ error: 'Ongeldige munt.' });
    const history = signalsRepo.history(coin, 30).map(withLevel);
    if (!history.length) return res.status(404).json({ error: 'Nog geen signaal voor deze munt.' });
    const report = history[0].paused ? null : (reportsRepo.forRun(history[0].runId).find((r) => r.coin === coin) ?? null);
    res.json({
      signal: history[0],
      report,
      history: history.map((s) => ({ ts: s.ts, advice: s.advice, score: s.score, confidence: s.confidence, risk: s.risk, price: s.price })),
    });
  });

  return router;
}
