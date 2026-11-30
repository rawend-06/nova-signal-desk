// Momentopnames per munt en globale marktcijfers (fase 1).
export function createMarketRepo(db) {
  const insertSnap = db.prepare(`INSERT OR REPLACE INTO market_snapshots
    (coin, ts, price_usd, market_cap, volume_24h, change_24h, change_7d, source)
    VALUES (@coin, @ts, @price, @marketCap, @volume24h, @change24hPct, @change7dPct, @source)`);
  const latestSnaps = db.prepare(`SELECT s.* FROM market_snapshots s
    JOIN (SELECT coin, MAX(ts) AS ts FROM market_snapshots GROUP BY coin) m ON m.coin = s.coin AND m.ts = s.ts
    ORDER BY s.coin`);
  const insertGlobal = db.prepare(`INSERT OR REPLACE INTO global_metrics
    (ts, btc_dominance, total_market_cap, market_cap_change, fear_greed, fear_greed_label, eur_per_usd)
    VALUES (@ts, @btcDominance, @totalMarketCap, @marketCapChange, @fearGreed, @fearGreedLabel, @eurPerUsd)`);
  const latestGlobal = db.prepare('SELECT * FROM global_metrics ORDER BY ts DESC LIMIT 1');
  const latestFx = db.prepare('SELECT eur_per_usd, ts FROM global_metrics WHERE eur_per_usd > 0 ORDER BY ts DESC LIMIT 1');

  return {
    saveSnapshots(ts, rows) {
      db.transaction((list) => {
        for (const r of list) insertSnap.run({ ts, marketCap: null, volume24h: null, change24hPct: null, change7dPct: null, ...r });
      })(rows);
      return rows.length;
    },
    latestSnapshots() {
      return latestSnaps.all().map((r) => ({
        coin: r.coin,
        ts: r.ts,
        price: r.price_usd,
        marketCap: r.market_cap,
        volume24h: r.volume_24h,
        change24hPct: r.change_24h,
        change7dPct: r.change_7d,
        source: r.source,
      }));
    },
    saveGlobal(row) {
      insertGlobal.run({ ts: Date.now(), btcDominance: null, totalMarketCap: null, marketCapChange: null, fearGreed: null, fearGreedLabel: null, eurPerUsd: null, ...row });
    },
    latestGlobal() {
      const r = latestGlobal.get();
      if (!r) return null;
      return {
        ts: r.ts,
        btcDominance: r.btc_dominance,
        totalMarketCap: r.total_market_cap,
        marketCapChange24hPct: r.market_cap_change,
        fearGreed: r.fear_greed,
        fearGreedLabel: r.fear_greed_label,
        eurPerUsd: r.eur_per_usd,
      };
    },
    /** Laatst bekende wisselkoers (ook als de nieuwste ronde die niet kon ophalen). */
    latestEurRate() {
      const r = latestFx.get();
      return r ? { eurPerUsd: r.eur_per_usd, ts: r.ts } : null;
    },
    purgeOlderThan(ts) {
      return db.prepare('DELETE FROM market_snapshots WHERE ts < ?').run(ts).changes + db.prepare('DELETE FROM global_metrics WHERE ts < ?').run(ts).changes;
    },
  };
}
