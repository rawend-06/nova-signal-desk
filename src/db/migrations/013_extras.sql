-- Fase 11 — Extra functies: scam-check, watchlist met alarmen, trading-dagboek en weekrapport.

-- Laatste uitslag per contract (ook als cache, zodat de gratis API's niet te vaak bevraagd worden).
CREATE TABLE scam_checks (
  chain       TEXT    NOT NULL,
  address     TEXT    NOT NULL,
  ts          INTEGER NOT NULL,
  result_json TEXT    NOT NULL,
  PRIMARY KEY (chain, address)
);

-- Munten die je volgt zonder ze te bezitten.
CREATE TABLE watchlist (
  coin        TEXT PRIMARY KEY,
  added_at    INTEGER NOT NULL,
  last_advice TEXT                                   -- voor alarmen op een signaalwissel
);

CREATE TABLE price_alerts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  coin         TEXT    NOT NULL,
  type         TEXT    NOT NULL CHECK (type IN ('above', 'below', 'change', 'signal')),
  value        REAL,                                  -- prijs (above/below) of percentage (change)
  currency     TEXT    CHECK (currency IN ('EUR', 'USD')),
  base_usd     REAL,                                  -- koers bij het instellen (voor 'change')
  created_at   INTEGER NOT NULL,
  triggered_at INTEGER,                               -- prijsalarmen gaan één keer af
  source       TEXT    NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'chat'))
);
CREATE INDEX idx_price_alerts_coin ON price_alerts(coin);

-- Terugblik op een aankoop of verkoop, 7 en 30 dagen later.
CREATE TABLE journal_reviews (
  tx_id      INTEGER NOT NULL,
  days       INTEGER NOT NULL,
  ts         INTEGER NOT NULL,
  change_pct REAL,                                    -- NULL = geen koersgegevens
  data_json  TEXT    NOT NULL,
  PRIMARY KEY (tx_id, days)
);

CREATE TABLE weekly_reports (
  week_start TEXT PRIMARY KEY,                        -- maandag, JJJJ-MM-DD
  ts         INTEGER NOT NULL,
  data_json  TEXT    NOT NULL
);
