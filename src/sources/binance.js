// Binance publieke market-data (geen key nodig): candles, 24u-ticker en bestaande handelsparen.
// Twee gelijkwaardige hosts: api.binance.com en data-api.binance.vision (enkel publieke data);
// faalt de eerste, dan probeert hij de tweede.

const HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
export const TIMEFRAME_MS = { '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };
const MAX_LIMIT = 1000;

const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

/** Zet één klines-rij om naar onze candle; null bij onbruikbare rij. */
export function parseKline(row) {
  if (!Array.isArray(row) || row.length < 6) return null;
  const [time, open, high, low, close, volume] = [row[0], num(row[1]), num(row[2]), num(row[3]), num(row[4]), num(row[5])];
  if (![time, open, high, low, close, volume].every(Number.isFinite)) return null;
  if (high < low || open <= 0 || close <= 0) return null;
  return { time, open, high, low, close, volume };
}

export function createBinance({ http }) {
  async function get(path, opts) {
    let lastErr;
    for (const host of HOSTS) {
      try {
        return await http.getJson(host + path, { source: 'binance', minIntervalMs: 100, ...opts });
      } catch (err) {
        lastErr = err;
        if (opts?.signal?.aborted) throw err;
        if (err.status === 400 || err.status === 404) throw err; // ongeldig verzoek: de andere host helpt niet
      }
    }
    throw lastErr;
  }

  return {
    /**
     * Candles oud → nieuw. Zonder `startTime` de laatste `limit` stuks.
     * De laatste candle kan nog lopen (niet gesloten); aanroepers overschrijven hem bij de volgende ronde.
     */
    async klines(symbol, tf, { limit = 300, startTime, signal } = {}) {
      if (!TIMEFRAME_MS[tf]) throw new Error(`Onbekend timeframe: ${tf}`);
      if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error(`Ongeldig handelspaar: ${symbol}`);
      const q = new URLSearchParams({ symbol, interval: tf, limit: String(Math.min(MAX_LIMIT, Math.max(1, limit))) });
      if (startTime) q.set('startTime', String(startTime));
      const { data } = await get(`/api/v3/klines?${q}`, { signal });
      if (!Array.isArray(data)) throw new Error('Binance: onverwacht klines-antwoord');
      return data.map(parseKline).filter(Boolean);
    },

    /** Verzameling van alle bestaande paren (één call, 1 uur gecached). */
    async listPairs({ signal } = {}) {
      const { data } = await get('/api/v3/ticker/price', { ttlMs: 3_600_000, staleOnErrorMs: 24 * 3_600_000, signal });
      if (!Array.isArray(data)) throw new Error('Binance: onverwacht ticker-antwoord');
      return new Set(data.map((t) => t?.symbol).filter((s) => typeof s === 'string'));
    },

    /** 24u-ticker voor een lijst paren → Map(paar → { price, change24hPct, quoteVolume }). */
    async tickers(pairs, { signal } = {}) {
      if (!pairs.length) return new Map();
      const symbols = encodeURIComponent(JSON.stringify(pairs));
      const { data } = await get(`/api/v3/ticker/24hr?symbols=${symbols}&type=MINI`, { ttlMs: 60_000, signal });
      if (!Array.isArray(data)) throw new Error('Binance: onverwacht 24u-antwoord');
      const out = new Map();
      for (const t of data) {
        const price = num(t.lastPrice);
        const open = num(t.openPrice);
        if (!Number.isFinite(price) || !Number.isFinite(open) || open <= 0) continue;
        out.set(t.symbol, { price, change24hPct: ((price - open) / open) * 100, quoteVolume: num(t.quoteVolume) });
      }
      return out;
    },
  };
}
