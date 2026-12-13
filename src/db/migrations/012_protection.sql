-- Fase 14 — nepgeld-modus, verlieslimiet en pushmeldingen.
-- De instellingen (modus, limieten) staan in de tabel `settings`.

-- 'auto' volgt de signalen, 'oefen' is voor je eigen nep-trades.
CREATE TABLE paper_accounts (
  id            TEXT PRIMARY KEY CHECK (id IN ('auto', 'oefen')),
  start_eur     REAL    NOT NULL CHECK (start_eur > 0),
  cash_eur      REAL    NOT NULL,
  started_at    INTEGER NOT NULL,
  btc_start_eur REAL                                -- BTC-koers bij de start, voor "kopen en houden"
);

CREATE TABLE paper_trades (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account     TEXT    NOT NULL,
  coin        TEXT    NOT NULL,
  type        TEXT    NOT NULL CHECK (type IN ('buy', 'sell')),
  quantity    REAL    NOT NULL CHECK (quantity > 0),
  price_usd   REAL    NOT NULL,                     -- uitvoeringsprijs, inclusief slippage
  eur_per_usd REAL    NOT NULL,
  value_eur   REAL    NOT NULL,                     -- aankoop: betaald incl. kosten; verkoop: ontvangen na kosten
  fee_eur     REAL    NOT NULL,
  pnl_eur     REAL,                                 -- alleen bij een verkoop
  reason      TEXT    NOT NULL,                     -- signaal | stop | invalidatie | vermijden | zelf
  signal_id   INTEGER,
  stop_usd    REAL,                                 -- stop-loss van het instapsignaal
  ts          INTEGER NOT NULL
);
CREATE INDEX idx_paper_trades_account ON paper_trades(account, ts);

-- Waarde per dag (voor de grootste daling).
CREATE TABLE paper_equity (
  account      TEXT NOT NULL,
  day          TEXT NOT NULL,
  value_eur    REAL NOT NULL,
  btc_hold_eur REAL,
  PRIMARY KEY (account, day)
);

-- Een bereikte verlieslimiet: de pauze geldt tot het einde van die week of maand.
CREATE TABLE loss_pauses (
  period       TEXT    NOT NULL CHECK (period IN ('week', 'month')),
  period_start TEXT    NOT NULL,                    -- JJJJ-MM-DD
  since        INTEGER NOT NULL,
  loss_eur     REAL    NOT NULL,
  loss_pct     REAL,
  limit_value  REAL    NOT NULL,
  limit_unit   TEXT    NOT NULL CHECK (limit_unit IN ('eur', 'pct')),
  PRIMARY KEY (period, period_start)
);

-- Toestellen met pushmeldingen (Web Push).
CREATE TABLE push_subscriptions (
  endpoint     TEXT PRIMARY KEY,
  p256dh       TEXT    NOT NULL,
  auth         TEXT    NOT NULL,
  label        TEXT,
  session_hash TEXT,
  created_at   INTEGER NOT NULL,
  last_ok_at   INTEGER
);
