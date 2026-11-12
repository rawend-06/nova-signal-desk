// Nieuws en sentiment voor de UI: laatste Pulse-scores, bronstatus, events en recente berichten.
import { Router } from 'express';

const SOURCE_KEYS = ['reddit', 'bluesky', 'cryptopanic'];

// URL's komen uit externe feeds: enkel http(s) doorgeven (nooit javascript:-links).
const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);

export function createPulseRouter({ pulseRepo, runsRepo, sources, config }) {
  const router = Router();

  router.get('/', (req, res) => {
    const now = Date.now();
    const last = runsRepo.lastAgentRun('pulse');
    const coin = typeof req.query.coin === 'string' && /^[A-Z0-9]{1,15}$/.test(req.query.coin) ? req.query.coin : null;
    res.json({
      lastRun: last ? { at: last.finishedAt ?? last.startedAt, status: last.status, meta: last.meta ?? null } : null,
      configured: Object.fromEntries(SOURCE_KEYS.map((k) => [k, !!sources[k]?.configured])),
      telegram: config.accounts.telegram.length > 0 ? 'niet ondersteund' : null,
      coins: runsRepo.latestCoinResults('pulse'),
      events: pulseRepo
        .upcomingEvents({ now })
        .filter((e) => !coin || e.coin === coin || e.coin === null)
        .map((e) => ({ ...e, url: safeUrl(e.url) })),
      posts: pulseRepo.recentPosts({ coin, limit: 25, since: now - 864e5 }).map((p) => ({
        source: p.source,
        kind: p.kind,
        title: p.title || p.text.slice(0, 140),
        url: safeUrl(p.url),
        ts: p.ts,
        sentiment: p.sentiment,
        coins: p.coins,
      })),
    });
  });

  return router;
}
