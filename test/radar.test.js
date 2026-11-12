import { test } from 'node:test';
import assert from 'node:assert/strict';
import radar, { marketScore } from '../src/agents/radar.js';
import { normalizeResult } from '../src/core/agentContract.js';
import { createCandlesRepo } from '../src/db/repos/candles.js';
import { createMarketRepo } from '../src/db/repos/market.js';
import { makeContext } from './helpers.js';

const HOUR = 3_600_000;
const now = Date.UTC(2026, 10, 12, 12, 0, 0);

const coinsCfg = [
  { symbol: 'BTC', name: 'Bitcoin', coingeckoId: 'bitcoin', binance: 'BTCUSDT', meme: false },
  { symbol: 'ETH', name: 'Ethereum', coingeckoId: 'ethereum', binance: 'ETHUSDT', meme: false },
  { symbol: 'HYPE', name: 'Hyperliquid', coingeckoId: 'hyperliquid', binance: null, meme: false },
  { symbol: 'XYZ', name: 'Xyz', coingeckoId: 'xyz', binance: 'XYZUSDT', meme: false }, // paar bestaat niet
];

const klines = (n, tfMs) => Array.from({ length: n }, (_, i) => ({ time: now - (n - i) * tfMs, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 10 }));

function fakeSources(over = {}) {
  const calls = { klines: [], gecko: [] };
  return {
    calls,
    binance: {
      listPairs: async () => new Set(['BTCUSDT', 'ETHUSDT']),
      klines: async (pair, tf, o) => (calls.klines.push({ pair, tf, ...o }), klines(Math.min(o.limit, 300), { '1h': HOUR, '4h': 4 * HOUR, '1d': 24 * HOUR }[tf])),
      tickers: async () => new Map([['BTCUSDT', { price: 100, change24hPct: 2, quoteVolume: 1e6 }]]),
    },
    coingecko: {
      markets: async () =>
        new Map([
          ['bitcoin', { price: 100000, marketCap: 2e12, volume24h: 5e10, change24hPct: 4, change7dPct: 10 }],
          ['hyperliquid', { price: 30, marketCap: 1e10, volume24h: 1e8, change24hPct: -20, change7dPct: -5 }],
        ]),
      global: async () => ({ btcDominance: 58, totalMarketCap: 3e12, marketCapChange24hPct: 1 }),
      candles: async (id, tf) => (calls.gecko.push({ id, tf }), klines(40, 4 * HOUR)),
    },
    feargreed: { current: async () => ({ value: 40, label: 'Fear', previous: 35 }) },
    fx: { eurUsd: async () => ({ eurPerUsd: 0.9 }) },
    ...over,
  };
}

function setup(sourcesOver) {
  const ctx = makeContext();
  const sources = fakeSources(sourcesOver);
  const candles = createCandlesRepo(ctx.db);
  const market = createMarketRepo(ctx.db);
  const context = { sources, candles, market, coins: coinsCfg.map((c) => c.symbol), config: { coins: { coins: coinsCfg } }, now, signal: new AbortController().signal };
  return { ctx, sources, candles, market, context };
}

test('marketScore: bescheiden score uit 24u/7d, lagere betrouwbaarheid met minder data', () => {
  assert.deepEqual(marketScore({ change24hPct: 10, change7dPct: 25 }), { score: 60, confidence: 0.35 });
  assert.equal(marketScore({ change24hPct: -10, change7dPct: -25 }).score, -60);
  assert.deepEqual(marketScore({ change24hPct: 5, change7dPct: null }), { score: 30, confidence: 0.2 });
  assert.equal(marketScore({ change24hPct: null, change7dPct: null }), null);
  assert.equal(marketScore({ change24hPct: 500, change7dPct: 500 }).score, 60); // begrensd
});

test('radar: haalt candles, marktdata en globale cijfers op en slaat ze op', async () => {
  const { context, candles, market, sources } = setup();
  const res = await radar.run(context);

  // Candles voor Binance-munten via Binance, HYPE en XYZ (paar bestaat niet) via CoinGecko.
  assert.equal(candles.get('BTC', '1d', 500).length, 300);
  assert.equal(candles.get('ETH', '1h', 500).length, 300);
  assert.ok(candles.get('HYPE', '4h', 500).length > 0);
  assert.ok(candles.get('XYZ', '4h', 500).length > 0);
  assert.deepEqual(res.meta.candles.viaCoinGecko.sort(), ['HYPE', 'XYZ']);
  assert.deepEqual(res.meta.badBinancePairs, ['XYZ']);
  assert.ok(sources.calls.klines.every((k) => ['BTCUSDT', 'ETHUSDT'].includes(k.pair)));

  // Marktdata
  const snaps = market.latestSnapshots();
  assert.deepEqual(snaps.map((s) => s.coin), ['BTC', 'HYPE']); // ETH/XYZ: geen marktdata → niet verzonnen
  assert.equal(snaps.find((s) => s.coin === 'BTC').source, 'coingecko');
  const g = market.latestGlobal();
  assert.equal(g.btcDominance, 58);
  assert.equal(g.fearGreed, 40);
  assert.equal(g.eurPerUsd, 0.9);

  // Scores
  assert.ok(res.coins.BTC.score > 0);
  assert.ok(res.coins.HYPE.score < 0);
  assert.ok(res.coins.HYPE.warnings.some((w) => w.includes('Extreme beweging')));
  assert.ok(res.coins.HYPE.warnings.some((w) => w.includes('Geen Binance-paar')));
  assert.equal(res.coins.XYZ, undefined); // geen marktdata → geen verzonnen score
  assert.equal(res.meta.missing.length, 0);

  // Past in het agent-contract
  const out = normalizeResult(res);
  assert.ok(out.coins.BTC && !out.meta.truncated);
});

test('radar: tweede run haalt alleen de ontbrekende candles op (incrementeel)', async () => {
  const { context, sources } = setup();
  await radar.run(context);
  sources.calls.klines.length = 0;
  await radar.run({ ...context, now: now + HOUR });
  const btc1h = sources.calls.klines.find((k) => k.pair === 'BTCUSDT' && k.tf === '1h');
  assert.ok(btc1h.limit <= 6, `limit ${btc1h.limit}`);
});

test('radar: CoinGecko valt uit → Binance-ticker als noodoplossing, met waarschuwing', async () => {
  const { context, market } = setup({});
  context.sources.coingecko.markets = async () => {
    throw new Error('HTTP 429');
  };
  const res = await radar.run(context);
  const btc = market.latestSnapshots().find((s) => s.coin === 'BTC');
  assert.equal(btc.source, 'binance');
  assert.equal(btc.marketCap, null);
  assert.ok(res.coins.BTC.warnings.some((w) => w.includes('Alleen Binance-koers')));
  assert.ok(res.meta.missing.some((m) => m.what === 'coingecko-markt'));
  assert.match(res.meta.note, /bron/);
});

test('radar: één kapotte bron blokkeert de rest niet (Fear & Greed + Binance-paren weg)', async () => {
  const { context, market } = setup();
  context.sources.feargreed.current = async () => {
    throw new Error('weg');
  };
  context.sources.binance.listPairs = async () => {
    throw new Error('binance down');
  };
  const res = await radar.run(context);
  assert.equal(market.latestGlobal().fearGreed, null);
  assert.equal(market.latestGlobal().btcDominance, 58);
  const failed = res.meta.missing.map((m) => m.what);
  assert.ok(failed.includes('fear-greed') && failed.includes('binance-paren'));
  assert.ok(res.coins.BTC); // marktdata kwam nog wel binnen
});

test('radar: gooit een fout als werkelijk alles faalt', async () => {
  const boom = async () => {
    throw new Error('geen internet');
  };
  const { context } = setup({
    binance: { listPairs: boom, klines: boom, tickers: boom },
    coingecko: { markets: boom, global: boom, candles: boom },
    feargreed: { current: boom },
    fx: { eurUsd: boom },
  });
  await assert.rejects(radar.run(context), /Alle databronnen faalden/);
});

test('radar + trendline samen: Radar vult candles, Trendline analyseert ze', async () => {
  const { default: trendline } = await import('../src/agents/trendline.js');
  const { context, candles } = setup();
  await radar.run(context);
  const res = await trendline.run({ candles, coins: context.coins, now });
  assert.ok(res.coins.BTC, 'BTC heeft 300 candles per timeframe');
  assert.ok(res.coins.HYPE === undefined || res.coins.HYPE.warnings.length > 0); // weinig candles → weg of gewaarschuwd
});
