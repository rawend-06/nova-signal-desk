-- Fase 3 — nieuws en sentiment (Pulse). Tijdstippen in epoch-milliseconden.

-- Elke verwerkte post/artikel (bewaard 14 dagen). id = bron + stabiel ID, zodat dubbele ophalingen niets kosten.
CREATE TABLE posts (
  id          TEXT    PRIMARY KEY,
  kind        TEXT    NOT NULL CHECK (kind IN ('rss', 'reddit', 'bluesky', 'telegram', 'cryptopanic')),
  source      TEXT    NOT NULL,           -- bv. 'CoinDesk', 'r/Bitcoin', 'naam.bsky.social'
  author      TEXT,
  title       TEXT,
  text        TEXT    NOT NULL,           -- ingekort
  url         TEXT,
  ts          INTEGER NOT NULL,           -- publicatietijd
  fetched_at  INTEGER NOT NULL,
  weight      REAL    NOT NULL,           -- bronweging (0–5)
  sentiment   REAL    NOT NULL,           -- -1 … +1 (lexicon)
  strength    REAL    NOT NULL,           -- 0 … 1: hoe uitgesproken
  coins_json  TEXT    NOT NULL,           -- ["BTC","ETH"]
  noise       TEXT                        -- NULL = ok, anders reden (spam, bot, duplicaat, …)
);
CREATE INDEX idx_posts_ts ON posts(ts);

-- Aantal vermeldingen per munt per dag (UTC). Basis voor mention-spikes; bewaard 90 dagen.
CREATE TABLE mentions_daily (
  coin       TEXT    NOT NULL,
  day        TEXT    NOT NULL,            -- YYYY-MM-DD
  mentions   INTEGER NOT NULL,            -- posts zonder ruis
  weighted   REAL    NOT NULL,
  news       INTEGER NOT NULL DEFAULT 0,  -- waarvan uit nieuwsbronnen (rss/cryptopanic)
  PRIMARY KEY (coin, day)
) WITHOUT ROWID;

-- Events uit nieuws: unlocks, conferenties, macro-data. event_at = datum uit de tekst (kan ontbreken).
CREATE TABLE events (
  id        TEXT    PRIMARY KEY,
  kind      TEXT    NOT NULL,             -- unlock | conference | macro | listing | upgrade
  coin      TEXT,                         -- NULL = algemeen
  title     TEXT    NOT NULL,
  url       TEXT,
  source    TEXT,
  ts        INTEGER NOT NULL,             -- wanneer het bericht verscheen
  event_at  INTEGER                       -- wanneer het event plaatsvindt (indien afleidbaar)
);
CREATE INDEX idx_events_ts ON events(ts);
