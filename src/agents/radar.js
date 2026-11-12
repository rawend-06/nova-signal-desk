// Radar — marktdata (fase 1).
//
// Elke run (standaard elke 15 min):
//   1. bepaalt per munt of Binance een geldig spot-paar heeft (anders CoinGecko-fallback voor candles),
//   2. haalt marktdata op (CoinGecko; bij uitval Binance 24u-ticker als noodoplossing),
//   3. haalt BTC-dominantie, Fear & Greed en EUR/USD op,
//   4. werkt de candles (1h/4h/1d) bij in de database, zodat Trendline ze kan analyseren,
//   5. geeft per munt een voorlopige marktscore (prijsmomentum 24u/7d) terug.
// Een bron die faalt maakt de run niet kapot: de rest gaat door en het ontbrekende staat in
// `meta.missing` en de waarschuwingen. Alleen als alles faalt, gooit Radar een fout.
import { TIMEFRAME_MS } from '../sources/binance.js';

const TIMEFRAMES = ['1h', '4h', '1d'];
const INITIAL_CANDLES = 300; // genoeg voor EMA200
const OVERLAP = 3; // laatste candles opnieuw ophalen: de lopende candle wordt zo bijgewerkt
const CONCURRENCY = 4;
const KEEP_1H_MS = 90 * 24 * 3_600_000;

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const errMsg = (e) => String(e?.message ?? e).slice(0, 200);

/** Voert `fn` uit voor alle items, met maximaal `limit` tegelijk. Fouten worden verzameld, niet gegooid. */
async function pool(items, limit, fn) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        results.push({ item, value: await fn(item) });
      } catch (error) {
        results.push({ item, error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Voorlopige marktscore uit prijsmomentum. Bewust bescheiden (|score| ≤ 60) en met lage betrouwbaarheid:
 * prijsverandering alleen zegt weinig; de echte beoordeling komt van Trendline, Pulse en Sentinel.
 */
export function marketScore({ change24hPct, change7dPct }) {
  const d1 = change24hPct == null ? null : clamp(change24hPct / 10, -1, 1);
  const d7 = change7dPct == null ? null : clamp(change7dPct / 25, -1, 1);
  const parts = [d1 == null ? null : [d1, 0.4], d7 == null ? null : [d7, 0.6]].filter(Boolean);
  if (!parts.length) return null;
  const w = parts.reduce((s, [, x]) => s + x, 0);
  const raw = parts.reduce((s, [v, x]) => s + v * x, 0) / w;
  return { score: Math.round(raw * 60 * 10) / 10, confidence: parts.length === 2 ? 0.35 : 0.2 };
}

export default {
  name: 'radar',
  description: 'Marktdata (koersen, candles, volume, marktkapitalisatie, Fear & Greed) en nieuwe munten.',
  icon: '📡',
  schedule: '*/15 * * * *', // koersen elke 15 minuten
  dependsOn: [],
  usesAI: false,
  timeoutMs: 110_000,
  defaultWeight: 1,

  async run(context) {
    const { sources, candles, market, signal, now } = context;
    if (!sources || !candles || !market) throw new Error('Radar mist bronnen of opslag in de context.');

    const coinCfg = context.config.coins.coins.filter((c) => context.coins.includes(c.symbol));
    const missing = []; // { what, error }
    const fail = (what, error) => missing.push({ what, error: errMsg(error) });

    // ── 1. Welke munten hebben een Binance-paar? ──
    let pairs = null;
    try {
      pairs = await sources.binance.listPairs({ signal });
    } catch (err) {
      fail('binance-paren', err);
    }
    const viaBinance = coinCfg.filter((c) => c.binance && pairs?.has(c.binance));
    const viaGecko = coinCfg.filter((c) => !viaBinance.includes(c));
    const badPairs = pairs ? coinCfg.filter((c) => c.binance && !pairs.has(c.binance)).map((c) => c.symbol) : [];

    // ── 2. Marktdata ──
    const snapshots = new Map(); // symbool → { price, marketCap, volume24h, change24hPct, change7dPct, source, stale }
    try {
      const m = await sources.coingecko.markets(coinCfg.map((c) => c.coingeckoId), { signal });
      for (const c of coinCfg) {
        const d = m.get(c.coingeckoId);
        if (d) snapshots.set(c.symbol, { ...d, source: 'coingecko' });
      }
    } catch (err) {
      fail('coingecko-markt', err);
    }
    const noMarket = viaBinance.filter((c) => !snapshots.has(c.symbol));
    if (noMarket.length) {
      try {
        const t = await sources.binance.tickers(noMarket.map((c) => c.binance), { signal });
        for (const c of noMarket) {
          const d = t.get(c.binance);
          if (d) snapshots.set(c.symbol, { price: d.price, change24hPct: d.change24hPct, volume24h: d.quoteVolume, source: 'binance' });
        }
      } catch (err) {
        fail('binance-ticker', err);
      }
    }

    // ── 3. Globale cijfers (elk apart: één falende bron mag de rest niet blokkeren) ──
    const global = {};
    const [g, fg, fx] = await Promise.allSettled([
      sources.coingecko.global({ signal }),
      sources.feargreed.current({ signal }),
      sources.fx.eurUsd({ signal }),
    ]);
    if (g.status === 'fulfilled') Object.assign(global, g.value);
    else fail('coingecko-global', g.reason);
    if (fg.status === 'fulfilled') Object.assign(global, { fearGreed: fg.value.value, fearGreedLabel: fg.value.label, fearGreedPrevious: fg.value.previous });
    else fail('fear-greed', fg.reason);
    if (fx.status === 'fulfilled') Object.assign(global, { eurPerUsd: fx.value.eurPerUsd });
    else fail('eur-usd', fx.reason);

    // ── 4. Candles bijwerken ──
    const jobs = [];
    for (const c of viaBinance) for (const tf of TIMEFRAMES) jobs.push({ coin: c, tf, via: 'binance' });
    for (const c of viaGecko) for (const tf of TIMEFRAMES) jobs.push({ coin: c, tf, via: 'coingecko' });

    const candleResults = await pool(jobs, CONCURRENCY, async ({ coin, tf, via }) => {
      if (via === 'binance') {
        const newest = candles.newestTime(coin.symbol, tf);
        const gap = newest ? Math.ceil((now - newest) / TIMEFRAME_MS[tf]) + OVERLAP : INITIAL_CANDLES;
        const rows = await sources.binance.klines(coin.binance, tf, { limit: Math.min(INITIAL_CANDLES, gap), signal });
        return candles.saveMany(coin.symbol, tf, rows, 'binance');
      }
      const rows = await sources.coingecko.candles(coin.coingeckoId, tf, { signal });
      return candles.saveMany(coin.symbol, tf, rows, 'coingecko');
    });
    const candleErrors = candleResults.filter((r) => r.error);
    for (const r of candleErrors.slice(0, 10)) fail(`candles ${r.item.coin.symbol} ${r.item.tf}`, r.error);
    if (candleErrors.length > 10) fail('candles (overig)', `nog ${candleErrors.length - 10} mislukt`);
    candles.purgeBefore('1h', now - KEEP_1H_MS);

    // Als werkelijk niets gelukt is: dat is een fout, geen "lege" run.
    const anyOk = snapshots.size > 0 || candleResults.some((r) => !r.error) || Object.keys(global).length > 0;
    if (!anyOk) throw new Error(`Alle databronnen faalden: ${missing.map((m) => `${m.what}: ${m.error}`).slice(0, 3).join(' | ')}`);

    // ── 5. Opslaan en scores ──
    market.saveSnapshots(
      now,
      [...snapshots.entries()].map(([coin, d]) => ({ coin, price: d.price, marketCap: d.marketCap ?? null, volume24h: d.volume24h ?? null, change24hPct: d.change24hPct ?? null, change7dPct: d.change7dPct ?? null, source: d.source })),
    );
    if (Object.keys(global).length)
      market.saveGlobal({
        ts: now,
        btcDominance: global.btcDominance ?? null,
        totalMarketCap: global.totalMarketCap ?? null,
        marketCapChange: global.marketCapChange24hPct ?? null,
        fearGreed: global.fearGreed ?? null,
        fearGreedLabel: global.fearGreedLabel ?? null,
        eurPerUsd: global.eurPerUsd ?? null,
      });

    const coins = {};
    const summary = {};
    for (const c of coinCfg) {
      const d = snapshots.get(c.symbol);
      if (!d) continue;
      summary[c.symbol] = {
        price: d.price,
        ch24: d.change24hPct == null ? null : Math.round(d.change24hPct * 100) / 100,
        ch7d: d.change7dPct == null ? null : Math.round(d.change7dPct * 100) / 100,
        cap: d.marketCap ?? null,
        vol: d.volume24h ?? null,
      };
      const s = marketScore(d);
      if (!s) continue;
      const pros = [];
      const cons = [];
      const warnings = [];
      if (d.change24hPct != null) (d.change24hPct >= 0 ? pros : cons).push(`24u: ${d.change24hPct >= 0 ? '+' : ''}${d.change24hPct.toFixed(1)}%`);
      if (d.change7dPct != null) (d.change7dPct >= 0 ? pros : cons).push(`7d: ${d.change7dPct >= 0 ? '+' : ''}${d.change7dPct.toFixed(1)}%`);
      if (Math.abs(d.change24hPct ?? 0) >= 15) warnings.push(`Extreme beweging in 24u (${d.change24hPct.toFixed(0)}%): kans op pump & dump of paniek`);
      if (d.stale) warnings.push('Marktdata is verouderd (bron tijdelijk onbereikbaar)');
      if (d.source === 'binance') warnings.push('Alleen Binance-koers beschikbaar (geen marktkapitalisatie, geen 7d)');
      if (viaGecko.includes(c)) warnings.push('Geen Binance-paar: candles via CoinGecko (zonder volume, minder historie)');
      coins[c.symbol] = {
        score: s.score,
        confidence: s.confidence * (d.stale ? 0.5 : 1),
        pros,
        cons,
        warnings,
        factors: {
          change_24h: clamp((d.change24hPct ?? 0) / 100, -1, 1),
          change_7d: clamp((d.change7dPct ?? 0) / 100, -1, 1),
          ...(d.volume24h && d.marketCap ? { volume_to_cap: clamp(d.volume24h / d.marketCap, 0, 5) } : {}),
        },
      };
    }

    return {
      coins,
      meta: {
        market: summary,
        global,
        candles: { ok: candleResults.length - candleErrors.length, failed: candleErrors.length, viaCoinGecko: viaGecko.map((c) => c.symbol) },
        badBinancePairs: badPairs,
        missing: missing.slice(0, 15),
        ...(missing.length ? { note: `${missing.length} bron(nen) gaven een fout; zie "missing".` } : {}),
      },
    };
  },
};
