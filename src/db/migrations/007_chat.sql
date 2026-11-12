-- Fase 6 — chat met Nova.
-- Afbeeldingen worden niet bewaard (privacy en schijfruimte): alleen "had een afbeelding" in meta_json.
-- Het antwoord wordt op de achtergrond geschreven (status 'pending'), zodat een trage CPU-AI geen
-- openstaand HTTP-verzoek nodig heeft en de pagina na herladen verder kan.

CREATE TABLE chat_messages (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER NOT NULL,
  role      TEXT    NOT NULL CHECK (role IN ('user', 'assistant')),
  status    TEXT    NOT NULL DEFAULT 'done' CHECK (status IN ('pending', 'done', 'failed')),
  content   TEXT    NOT NULL DEFAULT '',
  meta_json TEXT
);
CREATE INDEX idx_chat_ts ON chat_messages(ts);
