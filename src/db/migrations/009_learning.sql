-- Fase 8 — zelflerend systeem: kenmerken per signaal, modelversies, leerlogboek en jouw feedback.

-- Momentopname van alles wat de eindscore bepaalde (deelscores, gewichten, Trendline-factoren per timeframe,
-- risicofactoren, munttype en marktfase). Zo kan de leer-job een oud signaal narekenen met andere gewichten,
-- ook als de ruwe agent-resultaten al opgeschoond zijn. Oudere signalen hebben NULL en tellen niet mee.
ALTER TABLE signals ADD COLUMN features_json TEXT;

-- Elke versie van het geleerde model wordt bewaard (terugkeren = een oude versie opnieuw actief maken).
-- params_json = { multipliers: { "<segment>": { "<knop>": getal } }, dataUntil }
CREATE TABLE model_versions (
  id           INTEGER PRIMARY KEY,         -- signalen krijgen model_version "v<id>"
  created_at   INTEGER NOT NULL,
  source       TEXT    NOT NULL CHECK (source IN ('start', 'leren', 'terugzetten')),
  parent_id    INTEGER,
  active       INTEGER NOT NULL DEFAULT 0,
  params_json  TEXT    NOT NULL,
  metrics_json TEXT,
  changes_json TEXT    NOT NULL DEFAULT '[]',
  summary      TEXT    NOT NULL              -- uitleg in gewone taal
);
CREATE UNIQUE INDEX idx_model_versions_active ON model_versions(active) WHERE active = 1;

-- Startmodel (versie 1 = alles zoals in config/scoring.yaml). Oudere signalen dragen al "v1".
INSERT INTO model_versions (id, created_at, source, active, params_json, summary)
VALUES (1, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 'start', 1, '{"multipliers":{}}',
        'Startmodel: alle gewichten zoals ingesteld in config/scoring.yaml en op de Agents-pagina.');

-- Elke leer-run (ook als er niets veranderde of het voorstel werd afgewezen).
CREATE TABLE learning_log (
  id           INTEGER PRIMARY KEY,
  ts           INTEGER NOT NULL,
  status       TEXT    NOT NULL,             -- te_weinig_data | wachten | geen_wijziging | overgenomen | afgewezen | gepauzeerd | fout
  model_id     INTEGER,                      -- nieuwe versie bij "overgenomen"
  message      TEXT    NOT NULL,
  summary      TEXT,
  details_json TEXT                          -- metingen, voorgestelde wijzigingen, inzichten per segment
);
CREATE INDEX idx_learning_log_ts ON learning_log(ts);

-- Duimpje omhoog/omlaag per signaal, met optioneel een korte opmerking.
CREATE TABLE feedback (
  signal_id  INTEGER PRIMARY KEY,
  vote       INTEGER NOT NULL CHECK (vote IN (-1, 1)),
  comment    TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
