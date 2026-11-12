-- Fase 4 — signalen en rapporten.
-- Bewust GEEN foreign key met cascade naar runs: rondes worden na RUN_RETENTION_DAYS opgeschoond,
-- maar signalen blijven bewaard voor de track record (fase 5).

CREATE TABLE signals (
  id                INTEGER PRIMARY KEY,
  run_id            INTEGER NOT NULL,
  coin              TEXT    NOT NULL,
  ts                INTEGER NOT NULL,
  price             REAL,
  advice            TEXT    NOT NULL CHECK (advice IN ('KOPEN OVERWEGEN', 'WACHTEN', 'VERMIJDEN')),
  score             REAL    NOT NULL,
  base_score        REAL    NOT NULL,
  confidence        REAL    NOT NULL,
  risk              REAL,
  horizon           TEXT,
  levels_json       TEXT,
  pros_json         TEXT    NOT NULL,
  cons_json         TEXT    NOT NULL,
  warnings_json     TEXT    NOT NULL,
  why_json          TEXT    NOT NULL,
  contributors_json TEXT    NOT NULL,
  model_version     TEXT    NOT NULL,
  UNIQUE (run_id, coin)
);
CREATE INDEX idx_signals_coin_ts ON signals(coin, ts);
CREATE INDEX idx_signals_ts ON signals(ts);

-- Rapport van Nova: één overzicht per ronde (coin = NULL) en een korte uitleg per munt.
CREATE TABLE reports (
  id          INTEGER PRIMARY KEY,
  run_id      INTEGER NOT NULL,
  coin        TEXT,
  ts          INTEGER NOT NULL,
  advice      TEXT,
  score       REAL,
  source      TEXT    NOT NULL CHECK (source IN ('ai', 'template', 'cache')),
  model       TEXT,
  text_json   TEXT    NOT NULL,            -- { samenvatting, ... } of { uitleg }
  duration_ms INTEGER,
  note        TEXT                         -- bv. waarom de AI niet gebruikt werd
);
CREATE INDEX idx_reports_run ON reports(run_id);
CREATE INDEX idx_reports_coin_ts ON reports(coin, ts);
