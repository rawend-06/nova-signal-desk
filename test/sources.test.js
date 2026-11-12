import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBinance, parseKline } from '../src/sources/binance.js';
import { createCoinGecko, aggregateCandles } from '../src/sources/coingecko.js';
import { createFearGreed, createFx } from '../src/sources/macro.js';

/** Nep-http-client: geeft per URL-fragment een antwoord terug en onthoudt de aanroepen. */
function fakeHttp(routes) {
  const calls = [];
  return {
    calls,
    async getJson(url, opts) {
      calls.push({ url, opts });
      const key = Object.keys(routes).find((k) => url.includes(k));
      if (!key) throw new Error(`onverwachte url ${url}`);
      const r = routes[key];
      if (r instanceof Error) throw r;
      return { data: typeof r === 'function' ? r(url) : r, fromCache: false, stale: false };
    },
  };
}

test('parseKline: zet strings om en weigert rommel', () => {
  const ok = parseKline([1700000000000, '100.5', '110', '99', '105', '1234.5', 1700003599999]);
  assert.deepEqual(ok, { time: 1700000000000, open: 100.5, high: 110, low: 99, close: 105, volume: 1234.5 });
  assert.equal(parseKline([1, 'x', '1', '1', '1', '1']), null);
  assert.equal(parseKline([1, '1', '1', '2', '1', '1']), null); // high < low
  assert.equal(parseKline([1, '0', '1', '0.5', '1', '1']), null); // open ≤ 0
  assert.equal(parseKline('nee'), null);
});

test('binance.klines: bouwt de URL, parseert en slaat rommelrijen over', async () => {
  const http = fakeHttp({ '/klines': [[1, '1', '2', '1', '2', '10'], ['kapot'], [2, '2', '3', '2', '3', '20']] });
  const b = createBinance({ http });
  const rows = await b.klines('BTCUSDT', '4h', { limit: 5000, startTime: 123 });
  assert.equal(rows.length, 2);
  const url = http.calls[0].url;
  assert.match(url, /symbol=BTCUSDT/);
  assert.match(url, /interval=4h/);
  assert.match(url, /limit=1000/); // begrensd
  assert.match(url, /startTime=123/);
  await assert.rejects(b.klines('btc;drop', '1h'), /Ongeldig handelspaar/);
  await assert.rejects(b.klines('BTCUSDT', '5m'), /Onbekend timeframe/);
});

test('binance: valt terug op de tweede host, behalve bij een 400', async () => {
  let n = 0;
  const http = {
    async getJson(url) {
      n++;
      if (url.startsWith('https://api.binance.com')) throw Object.assign(new Error('weg'), { status: 503 });
      return { data: [[1, '1', '2', '1', '2', '10']] };
    },
  };
  const rows = await createBinance({ http }).klines('ETHUSDT', '1h');
  assert.equal(rows.length, 1);
  assert.equal(n, 2);

  let m = 0;
  const bad = { getJson: async () => (m++, Promise.reject(Object.assign(new Error('Invalid symbol'), { status: 400 }))) };
  await assert.rejects(createBinance({ http: bad }).klines('NOPEUSDT', '1h'), /Invalid symbol/);
  assert.equal(m, 1);
});

test('binance.listPairs en tickers', async () => {
  const http = fakeHttp({
    '/ticker/price': [{ symbol: 'BTCUSDT', price: '1' }, { symbol: 'ETHUSDT', price: '2' }],
    '/ticker/24hr': [{ symbol: 'BTCUSDT', lastPrice: '110', openPrice: '100', quoteVolume: '5000' }, { symbol: 'XXX', lastPrice: 'nan', openPrice: '1' }],
  });
  const b = createBinance({ http });
  const pairs = await b.listPairs();
  assert.ok(pairs.has('BTCUSDT') && !pairs.has('DOGEUSDT'));
  const t = await b.tickers(['BTCUSDT', 'XXX']);
  assert.equal(t.size, 1);
  assert.equal(t.get('BTCUSDT').change24hPct, 10);
  assert.equal((await b.tickers([])).size, 0);
});

test('coingecko.markets: zet om, slaat onbruikbare rijen over, stuurt de key mee', async () => {
  const http = fakeHttp({
    '/coins/markets': [
      { id: 'bitcoin', current_price: 100000, market_cap: 2e12, total_volume: 5e10, price_change_percentage_24h_in_currency: 1.5, price_change_percentage_7d_in_currency: -3 },
      { id: 'kapot', current_price: null },
      { id: 'zero', current_price: 0 },
    ],
  });
  const cg = createCoinGecko({ http, apiKey: 'geheim' });
  const m = await cg.markets(['bitcoin', 'kapot', 'zero']);
  assert.deepEqual([...m.keys()], ['bitcoin']);
  assert.equal(m.get('bitcoin').change7dPct, -3);
  assert.equal(http.calls[0].opts.headers['x-cg-demo-api-key'], 'geheim');
  assert.equal((await createCoinGecko({ http: fakeHttp({}) }).markets([])).size, 0);
});

test('coingecko.global: BTC-dominantie, en een fout bij een onverwacht antwoord', async () => {
  const cg = createCoinGecko({ http: fakeHttp({ '/global': { data: { market_cap_percentage: { btc: 58.2, eth: 12 }, total_market_cap: { usd: 3e12 }, market_cap_change_percentage_24h_usd: -1.2 } } }) });
  const g = await cg.global();
  assert.equal(g.btcDominance, 58.2);
  assert.equal(g.marketCapChange24hPct, -1.2);
  await assert.rejects(createCoinGecko({ http: fakeHttp({ '/global': { nope: 1 } }) }).global(), /onverwacht/);
});

test('aggregateCandles: voegt samen en laat onvolledige groepen weg', () => {
  const H = 3_600_000;
  const half = H / 2;
  const rows = [
    { time: 0, open: 1, high: 3, low: 1, close: 2, volume: 0 },
    { time: half, open: 2, high: 4, low: 2, close: 3, volume: 0 },
    { time: H, open: 3, high: 5, low: 3, close: 4, volume: 0 }, // alleen deze in het volgende uur → weg
  ];
  const out = aggregateCandles(rows, H, 2);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { time: 0, open: 1, high: 4, low: 1, close: 3, volume: 0 });
});

test('coingecko.candles: 4h direct, 1h samengevoegd uit 30-minuten-candles', async () => {
  const H = 3_600_000;
  const ohlc = Array.from({ length: 8 }, (_, i) => [i * (H / 2), 10 + i, 12 + i, 9 + i, 11 + i]);
  const http = fakeHttp({ '/ohlc': ohlc });
  const cg = createCoinGecko({ http });
  assert.equal((await cg.candles('x', '4h')).length, 8);
  assert.equal((await cg.candles('x', '1h')).length, 4);
  assert.match(http.calls[0].url, /days=30/);
  assert.match(http.calls[1].url, /days=2/);
});

test('fear & greed en EUR/USD', async () => {
  const fg = createFearGreed({ http: fakeHttp({ 'fng': { data: [{ value: '25', value_classification: 'Extreme Fear', timestamp: '1700000000' }, { value: '30' }] } }) });
  const r = await fg.current();
  assert.deepEqual([r.value, r.label, r.previous], [25, 'Extreme Fear', 30]);
  await assert.rejects(createFearGreed({ http: fakeHttp({ 'fng': { data: [{ value: '400' }] } }) }).current(), /onverwacht/);

  const fx = createFx({ http: fakeHttp({ frankfurter: { date: '2026-11-12', rates: { EUR: 0.8 } } }) });
  const e = await fx.eurUsd();
  assert.equal(e.eurPerUsd, 0.8);
  assert.equal(e.usdPerEur, 1.25);
  await assert.rejects(createFx({ http: fakeHttp({ frankfurter: { rates: {} } }) }).eurUsd(), /onverwacht/);
});
