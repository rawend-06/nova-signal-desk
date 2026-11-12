// CoinGecko (gratis): marktdata, BTC-dominantie en OHLC-fallback voor munten zonder Binance-paar.
// Zonder key werkt de publieke API (strenger beperkt); met een gratis "Demo"-key in .env
// (COINGECKO_API_KEY) zijn de limieten ruimer. De limiet (±30 calls/min) wordt gerespecteerd
// via een minimale tijd tussen verzoeken en backoff bij 429.
import { TIMEFRAME_MS } from './binance.js';

const BASE = 'https://api.coingecko.com/api/v3';
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Zet kleinere candles om naar een groter timeframe (bv. 30 min → 1 uur). Onvolledige groepen blijven weg. */
export function aggregateCandles(rows, tfMs, minParts = 2) {
  const groups = new Map();
  for (const c of rows) {
    const bucket = Math.floor(c.time / tfMs) * tfMs;
    const g = groups.get(bucket) ?? [];
    g.push(c);
    groups.set(bucket, g);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, g]) => g.length >= minParts)
    .map(([time, g]) => ({
      time,
      open: g[0].open,
      high: Math.max(...g.map((c) => c.high)),
      low: Math.min(...g.map((c) => c.low)),
      close: g[g.length - 1].close,
      volume: 0, // OHLC-endpoint van CoinGecko bevat geen volume
    }));
}

export function createCoinGecko({ http, apiKey = '' }) {
  const headers = apiKey ? { 'x-cg-demo-api-key': apiKey } : {};
  const get = (path, opts) => http.getJson(BASE + path, { source: 'coingecko', minIntervalMs: 2100, headers, ...opts });

  return {
    /** Marktdata voor een lijst CoinGecko-id's → Map(id → { price, marketCap, volume24h, change24hPct, change7dPct }). */
    async markets(ids, { signal } = {}) {
      if (!ids.length) return new Map();
      const q = new URLSearchParams({
        vs_currency: 'usd',
        ids: ids.join(','),
        per_page: '250',
        price_change_percentage: '24h,7d',
        sparkline: 'false',
      });
      const { data, stale } = await get(`/coins/markets?${q}`, { ttlMs: 5 * 60_000, staleOnErrorMs: 2 * 3_600_000, signal });
      if (!Array.isArray(data)) throw new Error('CoinGecko: onverwacht markets-antwoord');
      const out = new Map();
      for (const c of data) {
        const price = num(c.current_price);
        if (!c.id || price === null || price <= 0) continue;
        out.set(c.id, {
          price,
          marketCap: num(c.market_cap),
          volume24h: num(c.total_volume),
          change24hPct: num(c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h),
          change7dPct: num(c.price_change_percentage_7d_in_currency),
          lastUpdated: c.last_updated ? Date.parse(c.last_updated) || null : null,
          stale: !!stale,
        });
      }
      return out;
    },

    /** Globale marktdata → { btcDominance, ethDominance, totalMarketCap, marketCapChange24hPct }. */
    async global({ signal } = {}) {
      const { data, stale } = await get('/global', { ttlMs: 10 * 60_000, staleOnErrorMs: 3 * 3_600_000, signal });
      const d = data?.data;
      const btc = num(d?.market_cap_percentage?.btc);
      if (btc === null) throw new Error('CoinGecko: onverwacht global-antwoord');
      return {
        btcDominance: btc,
        ethDominance: num(d.market_cap_percentage.eth),
        totalMarketCap: num(d.total_market_cap?.usd),
        marketCapChange24hPct: num(d.market_cap_change_percentage_24h_usd),
        stale: !!stale,
      };
    },

    /**
     * Fallback-candles als Binance de munt niet heeft. CoinGecko geeft OHLC zonder volume:
     *   1h = 30-minuten-candles van 2 dagen, samengevoegd (±48 stuks)
     *   4h = 4-uurs-candles van 30 dagen (±180 stuks)
     *   1d = dezelfde 4-uurs-candles, samengevoegd tot dagen (±30 stuks)
     * Dat zijn minder candles dan Binance (EMA200 ontbreekt dan); Trendline meldt dat als waarschuwing.
     * Resultaat 1 uur gecached om de limiet te sparen.
     */
    async candles(id, tf, { signal } = {}) {
      if (!TIMEFRAME_MS[tf]) throw new Error(`Onbekend timeframe: ${tf}`);
      const days = tf === '1h' ? 2 : 30; // 1h → 30-min-candles, anders 4-uurs-candles
      const { data } = await get(`/coins/${encodeURIComponent(id)}/ohlc?vs_currency=usd&days=${days}`, {
        ttlMs: 3_600_000,
        staleOnErrorMs: 6 * 3_600_000,
        signal,
      });
      if (!Array.isArray(data)) throw new Error('CoinGecko: onverwacht OHLC-antwoord');
      const raw = data
        .map(([time, open, high, low, close]) => ({ time, open, high, low, close, volume: 0 }))
        .filter((c) => [c.time, c.open, c.high, c.low, c.close].every(Number.isFinite) && c.high >= c.low && c.close > 0);
      if (tf === '4h') return raw;
      return aggregateCandles(raw, TIMEFRAME_MS[tf], tf === '1h' ? 2 : 4);
    },
  };
}
