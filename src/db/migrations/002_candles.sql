-- Fase 2 — candles (OHLCV). Radar (fase 1) vult deze tabel; Trendline leest ze.
-- open_time = begin van de candle in epoch-milliseconden. Prijzen in de quote-valuta (USDT).
CREATE TABLE candles (
  coin       TEXT    NOT NULL,
  tf         TEXT    NOT NULL CHECK (tf IN ('1h', '4h', '1d')),
  open_time  INTEGER NOT NULL,
  open       REAL    NOT NULL,
  high       REAL    NOT NULL,
  low        REAL    NOT NULL,
  close      REAL    NOT NULL,
  volume     REAL    NOT NULL DEFAULT 0,
  source     TEXT,
  PRIMARY KEY (coin, tf, open_time)
) WITHOUT ROWID;
