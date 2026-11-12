// Candles (OHLCV) lezen en schrijven. Radar schrijft (fase 1), Trendline leest (fase 2).
export function createCandlesRepo(db) {
  const upsert = db.prepare(`INSERT INTO candles (coin, tf, open_time, open, high, low, close, volume, source)
    VALUES (@coin, @tf, @time, @open, @high, @low, @close, @volume, @source)
    ON CONFLICT(coin, tf, open_time) DO UPDATE SET
      open = @open, high = @high, low = @low, close = @close, volume = @volume, source = @source`);
  // Nieuwste `limit` candles, daarna omgekeerd zodat het resultaat oud → nieuw is.
  const latest = db.prepare(`SELECT open_time AS time, open, high, low, close, volume
    FROM candles WHERE coin = ? AND tf = ? ORDER BY open_time DESC LIMIT ?`);
  const range = db.prepare(`SELECT open_time AS time, open, high, low, close, volume
    FROM candles WHERE coin = ? AND tf = ? AND open_time >= ? AND open_time <= ? ORDER BY open_time`);
  const purge = db.prepare('DELETE FROM candles WHERE tf = ? AND open_time < ?');
  const newest = db.prepare('SELECT MAX(open_time) FROM candles WHERE coin = ? AND tf = ?').pluck();

  return {
    /** @param {{time:number, open:number, high:number, low:number, close:number, volume?:number}[]} rows */
    saveMany(coin, tf, rows, source = null) {
      const tx = db.transaction((list) => {
        for (const c of list) upsert.run({ coin, tf, source, volume: 0, ...c });
      });
      tx(rows);
      return rows.length;
    },
    /** Laatste `limit` candles, oud → nieuw. */
    get(coin, tf, limit = 300) {
      return latest.all(coin, tf, limit).reverse();
    },
    /** Candles met open-tijd tussen `from` en `to` (ms, inclusief), oud → nieuw. */
    range(coin, tf, from, to) {
      return range.all(coin, tf, from, to);
    },
    /** Verwijdert candles van dit timeframe die vóór `time` (ms) openden. */
    purgeBefore(tf, time) {
      return purge.run(tf, time).changes;
    },
    /** Open-tijd van de nieuwste candle (ms) of null. */
    newestTime(coin, tf) {
      return newest.get(coin, tf) ?? null;
    },
  };
}
