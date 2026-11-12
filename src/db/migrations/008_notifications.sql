-- Fase 7 + hartslag-bewaking (fase 14, punt 3).
--
-- notifications: elke melding die de app wil sturen (Telegram). `key` + `cooldown` voorkomt dubbele meldingen.
--   status: sent (verstuurd) | failed (Telegram weigerde of was onbereikbaar) | skipped (Telegram niet ingesteld)
-- monitor_state: per bewaakt ding (taak, bron, Ollama, schijf, database) of het in storing is en of dat al gemeld is.
--   Zo komt er hooguit één melding per probleem (en één "opgelost"), ook na een herstart van de app.

CREATE TABLE notifications (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     INTEGER NOT NULL,
  kind   TEXT    NOT NULL,
  key    TEXT    NOT NULL,
  status TEXT    NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  text   TEXT    NOT NULL,
  error  TEXT
);
CREATE INDEX idx_notifications_key ON notifications(key, ts);
CREATE INDEX idx_notifications_ts ON notifications(ts);

CREATE TABLE monitor_state (
  key         TEXT PRIMARY KEY,
  bad_since   INTEGER,          -- sinds wanneer het probleem bestaat (NULL = in orde)
  alerted_at  INTEGER,          -- wanneer het probleem gemeld is (NULL = nog niet)
  attempt_at  INTEGER,          -- laatste poging om te melden (voor een pauze bij een mislukte verzending)
  detail      TEXT
);
