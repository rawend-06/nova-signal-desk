-- Fase 10 — Mijn crypto: handmatig ingevoerde aankopen en verkopen, eigen stop/doel per positie en de
-- bewakingsstatus. Alleen lokaal; geen wallet- of exchange-koppeling. Transacties worden nooit automatisch opgeschoond.

CREATE TABLE transactions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  coin         TEXT    NOT NULL,
  type         TEXT    NOT NULL CHECK (type IN ('buy', 'sell')),
  quantity     REAL    NOT NULL CHECK (quantity > 0),
  price        REAL    NOT NULL CHECK (price >= 0),       -- prijs per stuk, in `currency`
  currency     TEXT    NOT NULL CHECK (currency IN ('EUR', 'USD')),
  fee          REAL    NOT NULL DEFAULT 0 CHECK (fee >= 0), -- kosten, in `currency`
  eur_per_usd  REAL,                                      -- wisselkoers van de transactiedag
  fx_estimated INTEGER NOT NULL DEFAULT 0,                -- 1 = koers van die dag was niet op te halen
  traded_on    TEXT    NOT NULL,                          -- JJJJ-MM-DD
  note         TEXT,
  source       TEXT    NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'chat')),
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_transactions_coin ON transactions(coin, traded_on);

-- Eigen stop-loss en doelprijs per positie (optioneel). hit_at = al gemeld.
CREATE TABLE position_settings (
  coin           TEXT PRIMARY KEY,
  stop_price     REAL,
  target_price   REAL,
  currency       TEXT NOT NULL CHECK (currency IN ('EUR', 'USD')),
  stop_set_at    INTEGER,
  target_set_at  INTEGER,
  stop_hit_at    INTEGER,
  target_hit_at  INTEGER
);

-- Huidige bewakingsstatus per positie. Verbeteren pas na bevestiging (pending_*), verslechteren meteen.
CREATE TABLE position_status (
  coin            TEXT PRIMARY KEY,
  status          TEXT    NOT NULL CHECK (status IN ('groen', 'oranje', 'rood', 'onbekend')),
  since           INTEGER NOT NULL,
  checked_at      INTEGER NOT NULL,
  reasons_json    TEXT    NOT NULL,
  pending_status  TEXT,
  pending_since   INTEGER,
  notified_status TEXT                                    -- laatste status waarvoor een melding is verwerkt
);

CREATE TABLE position_status_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  coin         TEXT    NOT NULL,
  ts           INTEGER NOT NULL,
  from_status  TEXT,
  to_status    TEXT    NOT NULL,
  reasons_json TEXT    NOT NULL,
  price_usd    REAL
);
CREATE INDEX idx_position_log_coin ON position_status_log(coin, ts);
