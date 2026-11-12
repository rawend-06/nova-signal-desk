-- Fase 5 — uitkomsten van signalen (24u / 72u / 7d) en opgeslagen backtests.
-- Geen foreign key naar signals met cascade nodig: signalen worden niet opgeschoond.
-- Of een signaal "raak" was, slaan we bewust NIET op: dat wordt bij het tonen berekend uit
-- return_pct en de drempels in config/scoring.yaml (sectie accuracy), zodat een aangepaste
-- definitie ook voor oude uitkomsten geldt.

CREATE TABLE signal_outcomes (
  signal_id      INTEGER NOT NULL,
  horizon_h      INTEGER NOT NULL,
  target_ts      INTEGER NOT NULL,          -- tijdstip waarop de uitkomst gemeten wordt
  checked_ts     INTEGER NOT NULL,
  status         TEXT    NOT NULL CHECK (status IN ('ok', 'no_data')),
  price_start    REAL,                      -- slot van de laatst gesloten 1u-candle op het signaalmoment
  price_end      REAL,                      -- idem op target_ts
  return_pct     REAL,
  max_up_pct     REAL,                      -- hoogste koers in het venster t.o.v. start
  max_down_pct   REAL,                      -- laagste koers in het venster t.o.v. start (negatief)
  trade          TEXT CHECK (trade IN ('target', 'stop', 'none')),  -- enkel voor KOPEN OVERWEGEN met niveaus
  note           TEXT,
  PRIMARY KEY (signal_id, horizon_h)
) WITHOUT ROWID;
CREATE INDEX idx_outcomes_status ON signal_outcomes(status);

CREATE TABLE backtests (
  id          INTEGER PRIMARY KEY,
  ts          INTEGER NOT NULL,
  params_json TEXT    NOT NULL,
  result_json TEXT    NOT NULL
);
