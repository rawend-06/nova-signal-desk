-- Fase 0 — basis: gebruikers, sessies, instellingen, agents en hartslag.
-- Alle tijdstippen zijn epoch-milliseconden (INTEGER).

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  totp_secret   TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- Sessie-ID wordt enkel als SHA-256-hash bewaard: een gelekte database geeft geen geldige cookies.
CREATE TABLE sessions (
  id_hash      TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token   TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE login_attempts (
  id       INTEGER PRIMARY KEY,
  ip       TEXT    NOT NULL,
  username TEXT,
  ts       INTEGER NOT NULL,
  ok       INTEGER NOT NULL
);
CREATE INDEX idx_login_attempts_ip_ts   ON login_attempts(ip, ts);
CREATE INDEX idx_login_attempts_user_ts ON login_attempts(username, ts);

CREATE TABLE settings (
  key        TEXT    PRIMARY KEY,
  value_json TEXT    NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Aan/uit en gewicht per agent (overschrijft de standaard uit het agent-bestand).
CREATE TABLE agent_settings (
  name       TEXT    PRIMARY KEY,
  enabled    INTEGER NOT NULL DEFAULT 1,
  weight     REAL    NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Eén analyse-ronde van Nova.
CREATE TABLE runs (
  id           INTEGER PRIMARY KEY,
  trigger      TEXT    NOT NULL,
  agents_json  TEXT    NOT NULL,
  started_at   INTEGER NOT NULL,
  finished_at  INTEGER,
  status       TEXT    NOT NULL,          -- running | ok | partial | failed
  missing_json TEXT,
  summary_json TEXT
);
CREATE INDEX idx_runs_started ON runs(started_at);

-- Uitvoering van één agent binnen een ronde.
CREATE TABLE agent_runs (
  id          INTEGER PRIMARY KEY,
  run_id      INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  agent       TEXT    NOT NULL,
  status      TEXT    NOT NULL,           -- ok | error | timeout | skipped | disabled | invalid
  started_at  INTEGER,
  finished_at INTEGER,
  duration_ms INTEGER,
  error       TEXT,
  meta_json   TEXT
);
CREATE INDEX idx_agent_runs_agent ON agent_runs(agent, started_at);
CREATE INDEX idx_agent_runs_run   ON agent_runs(run_id);

-- Gestandaardiseerd resultaat per agent per munt.
CREATE TABLE agent_results (
  run_id        INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  agent         TEXT    NOT NULL,
  coin          TEXT    NOT NULL,
  score         REAL    NOT NULL,         -- -100 … +100
  confidence    REAL    NOT NULL,         -- 0 … 1
  pros_json     TEXT    NOT NULL,
  cons_json     TEXT    NOT NULL,
  warnings_json TEXT    NOT NULL,
  factors_json  TEXT    NOT NULL,
  PRIMARY KEY (run_id, agent, coin)
);
CREATE INDEX idx_agent_results_coin ON agent_results(coin, agent);

-- "Laatst gelukt" per achtergrondtaak / bron (hartslag-bewaking).
CREATE TABLE heartbeats (
  task             TEXT    PRIMARY KEY,
  last_ok_at       INTEGER,
  last_error_at    INTEGER,
  last_error       TEXT,
  fail_count       INTEGER NOT NULL DEFAULT 0,
  last_duration_ms INTEGER
);
