-- Fase 12 (radar voor nieuwe munten) en fase 13 (hype-modus).

CREATE TABLE radar_tokens (
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  symbol TEXT,
  name TEXT,
  source TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  born_at INTEGER NOT NULL,               -- aanmaak van het handelspaar (anders eerst gezien)
  status TEXT NOT NULL DEFAULT 'wacht',   -- wacht | kandidaat | afgekeurd | beoordeeld
  verdict TEXT,                           -- oplichting | hoog_risico | interessant
  reason TEXT,
  checked_at INTEGER,
  price_usd REAL,                         -- koers bij de beoordeling
  data_json TEXT,
  notified_at INTEGER,
  PRIMARY KEY (chain, address)
);
CREATE INDEX idx_radar_status ON radar_tokens (status, born_at);

CREATE TABLE radar_outcomes (
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  days INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  change_pct REAL NOT NULL,
  PRIMARY KEY (chain, address, days)
);

-- Tokens die de gebruiker volgt (buiten coins.yaml), al dan niet in hype-modus.
CREATE TABLE tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  symbol TEXT,
  name TEXT,
  source TEXT NOT NULL,                   -- radar | hype | zelf
  official TEXT NOT NULL DEFAULT 'onbekend', -- officieel | bevestigd | onbekend
  added_at INTEGER NOT NULL,
  hype_since INTEGER,
  hype_until INTEGER,
  entry_usd REAL,
  entry_ts INTEGER,
  trail_pct REAL NOT NULL,
  unlock_date TEXT,
  price_usd REAL,
  price_ts INTEGER,
  high_usd REAL,
  UNIQUE (chain, address)
);

CREATE TABLE token_samples (
  token_id INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  price_usd REAL NOT NULL,
  volume_h1 REAL,
  buys_h1 INTEGER,
  sells_h1 INTEGER,
  liquidity_usd REAL,
  creator_pct REAL,
  top10_pct REAL,
  mentions INTEGER
);
CREATE INDEX idx_token_samples ON token_samples (token_id, ts);

CREATE TABLE token_alerts (
  token_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  ts INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX idx_token_alerts ON token_alerts (token_id, ts);

CREATE TABLE hype_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  ts INTEGER NOT NULL,
  data_json TEXT NOT NULL
);

-- Hoe een lancering verliep, om de trailing stop te leren instellen.
CREATE TABLE hype_history (
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  symbol TEXT,
  started INTEGER NOT NULL,
  ended INTEGER NOT NULL,
  peak_after_h REAL,
  max_drawdown_pct REAL NOT NULL,
  PRIMARY KEY (chain, address, started)
);
