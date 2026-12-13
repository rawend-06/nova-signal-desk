// Muntdetail (fase 6): signaal, indicatoren, sentiment, bijdragen van de agents en de grafiekdata.
import { Router } from 'express';
import { confidenceLevel } from '../scoring/engine.js';
import { analyzeTimeframe } from '../analysis/technical.js';
import { ema } from '../analysis/indicators.js';
import { sourceStatuses } from './market.js';

const TIMEFRAMES = ['1h', '4h', '1d'];
const CHART_CANDLES = 200; // zichtbaar in de grafiek
const WARMUP_CANDLES = 300; // nodig om EMA200 vanaf het begin van de grafiek te hebben

// URL's komen uit externe feeds: enkel http(s) doorgeven.
const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
const round = (v, d = 6) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

export function createCoinsRouter({ config, signalsRepo, reportsRepo, marketRepo, pulseRepo, runsRepo, candlesRepo, heartbeatsRepo, learningRepo, explainer, portfolio }) {
  const router = Router();
  const bySymbol = new Map(config.coins.coins.map((c) => [c.symbol, c]));
  const coinOr404 = (req, res) => {
    const symbol = String(req.params.coin).toUpperCase();
    const coin = bySymbol.get(symbol);
    if (!coin) res.status(404).json({ error: 'Onbekende munt.' });
    return coin;
  };
  const technical = (coin, tf) => {
    try {
      return analyzeTimeframe(candlesRepo.get(coin, tf, WARMUP_CANDLES), tf);
    } catch {
      return null;
    }
  };

  router.get('/:coin', (req, res) => {
    const coin = coinOr404(req, res);
    if (!coin) return;
    const symbol = coin.symbol;

    const history = signalsRepo.history(symbol, 30);
    const latest = history[0] ?? null;
    // Jouw duim omhoog/omlaag per signaal (fase 8).
    const feedback = learningRepo ? learningRepo.feedbackMap(history.map((s) => s.id)) : {};
    const signal = latest && { ...latest, confidenceLevel: confidenceLevel(latest.confidence, config.scoring.confidenceLevels), feedback: feedback[latest.id] ?? null };
    const report = latest && !latest.paused ? (reportsRepo.forRun(latest.runId).find((r) => r.coin === symbol) ?? null) : null;
    const market = marketRepo.latestSnapshots().find((m) => m.coin === symbol) ?? null;

    const a1d = technical(symbol, '1d');
    const tech = a1d && {
      tf: '1d',
      price: a1d.price,
      indicators: a1d.indicators,
      trend: a1d.trend,
      divergence: a1d.divergence && { type: a1d.divergence.type, age: a1d.divergence.age },
      levels: { support: a1d.levels.support.slice(0, 3).map((l) => l.price), resistance: a1d.levels.resistance.slice(0, 3).map((l) => l.price) },
      score: a1d.score,
      pros: a1d.pros,
      cons: a1d.cons,
    };

    const pulse = runsRepo.latestCoinResults('pulse').find((r) => r.coin === symbol) ?? null;
    const pulseRun = runsRepo.lastAgentRun('pulse');
    const agents = signal
      ? signal.contributors.map((c) => {
          const own = runsRepo.latestCoinResults(c.agent).find((r) => r.coin === symbol);
          return { agent: c.agent, score: c.score, confidence: c.confidence, weight: c.weight, pros: own?.pros ?? [], cons: own?.cons ?? [], warnings: own?.warnings ?? [] };
        })
      : [];

    const candleTimes = Object.fromEntries(TIMEFRAMES.map((tf) => [tf, candlesRepo.newestTime(symbol, tf)]));

    res.json({
      coin: { symbol, name: coin.name, meme: !!coin.meme },
      signal,
      report,
      history: history.map((s) => ({ id: s.id, ts: s.ts, advice: s.advice, score: s.score, confidence: s.confidence, risk: s.risk, price: s.price, modelVersion: s.modelVersion, feedback: feedback[s.id] ?? null })),
      market,
      technical: tech,
      why: explainer.forCoin(symbol),
      position: portfolio.position(symbol),
      sentiment: pulse && { score: pulse.score, confidence: pulse.confidence, factors: pulse.factors, pros: pulse.pros, cons: pulse.cons, warnings: pulse.warnings },
      posts: pulseRepo.recentPosts({ coin: symbol, limit: 15, since: Date.now() - 864e5 }).map((p) => ({
        source: p.source,
        kind: p.kind,
        title: p.title || p.text.slice(0, 140),
        url: safeUrl(p.url),
        ts: p.ts,
        sentiment: p.sentiment,
      })),
      events: pulseRepo
        .upcomingEvents({ now: Date.now() })
        .filter((e) => e.coin === symbol || e.coin === null)
        .slice(0, 6)
        .map((e) => ({ ...e, url: safeUrl(e.url) })),
      agents,
      freshness: {
        candles: candleTimes,
        market: market?.ts ?? null,
        signal: latest?.ts ?? null,
        pulse: pulseRun ? (pulseRun.finishedAt ?? pulseRun.startedAt) : null,
        sources: sourceStatuses(heartbeatsRepo),
      },
    });
  });

  // Grafiekdata: candles + EMA's + steun/weerstand + signaalmarkeringen (enkel veranderingen van advies).
  router.get('/:coin/chart', (req, res) => {
    const coin = coinOr404(req, res);
    if (!coin) return;
    const tf = TIMEFRAMES.includes(req.query.tf) ? req.query.tf : '1d';
    const all = candlesRepo.get(coin.symbol, tf, WARMUP_CANDLES);
    if (!all.length) return res.json({ coin: coin.symbol, tf, candles: [], note: 'Nog geen candles voor deze munt: Radar haalt ze bij de eerstvolgende ronde op.' });

    const closes = all.map((c) => c.close);
    const shown = all.slice(-CHART_CANDLES);
    const offset = all.length - shown.length;
    const sec = (c) => Math.floor(c.time / 1000);
    const line = (period) => {
      const values = ema(closes, period);
      return shown.map((c, i) => ({ c, v: values[offset + i] })).filter((x) => x.v != null).map((x) => ({ time: sec(x.c), value: round(x.v) }));
    };

    const a = technical(coin.symbol, tf);
    const firstTime = shown[0].time;
    const candleMs = tf === '1h' ? 3_600_000 : tf === '4h' ? 14_400_000 : 86_400_000;
    const sigs = signalsRepo.history(coin.symbol, 300).reverse(); // oud → nieuw
    const markers = [];
    let prev = null;
    for (const s of sigs) {
      if (s.advice === prev) continue;
      prev = s.advice;
      if (s.advice === 'WACHTEN' || s.ts < firstTime) continue;
      // Het signaal hoort bij de candle waarin het viel.
      const candle = [...shown].reverse().find((c) => c.time <= s.ts);
      if (candle && s.ts - candle.time < candleMs * 2) markers.push({ time: sec(candle), advice: s.advice, score: s.score });
    }

    res.json({
      coin: coin.symbol,
      tf,
      candles: shown.map((c) => ({ time: sec(c), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })),
      ema: { 20: line(20), 50: line(50), 200: line(200) },
      levels: a ? { support: a.levels.support.slice(0, 2).map((l) => l.price), resistance: a.levels.resistance.slice(0, 2).map((l) => l.price) } : { support: [], resistance: [] },
      markers,
      lastCandleTime: all.at(-1).time,
      note: a ? null : 'Te weinig candles voor steun/weerstand op dit timeframe.',
    });
  });

  return router;
}
