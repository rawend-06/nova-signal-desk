-- Fase 1 — marktdata. Tijdstippen in epoch-milliseconden.

-- Momentopname per munt (elke Radar-run). Bron: coingecko of binance (fallback zonder marktkapitalisatie).
CREATE TABLE market_snapshots (
  coin        TEXT    NOT NULL,
  ts          INTEGER NOT NULL,
  price_usd   REAL    NOT NULL,
  market_cap  REAL,
  volume_24h  REAL,
  change_24h  REAL,                -- procent
  change_7d   REAL,                -- procent
  source      TEXT    NOT NULL,
  PRIMARY KEY (coin, ts)
) WITHOUT ROWID;
CREATE INDEX idx_market_snapshots_ts ON market_snapshots(ts);

-- Globale cijfers: BTC-dominantie, Fear & Greed, EUR/USD. Ontbrekende bron = NULL.
CREATE TABLE global_metrics (
  ts                 INTEGER PRIMARY KEY,
  btc_dominance      REAL,
  total_market_cap   REAL,
  market_cap_change  REAL,         -- procent, 24u
  fear_greed         INTEGER,
  fear_greed_label   TEXT,
  eur_per_usd        REAL
);
