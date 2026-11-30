// Uitkomsten van signalen en opgeslagen backtests (fase 5).
const HOUR = 3_600_000;

export function createOutcomesRepo(db) {
  const due = db.prepare(`SELECT s.id, s.coin, s.ts, s.advice, s.levels_json
    FROM signals s
    WHERE s.ts + @h * ${HOUR} <= @before
      AND NOT EXISTS (SELECT 1 FROM signal_outcomes o WHERE o.signal_id = s.id AND o.horizon_h = @h)
    ORDER BY s.ts LIMIT @limit`);
  const insert = db.prepare(`INSERT OR REPLACE INTO signal_outcomes
    (signal_id, horizon_h, target_ts, checked_ts, status, price_start, price_end, return_pct, max_up_pct, max_down_pct, trade, note)
    VALUES (@signalId, @horizonH, @targetTs, @checkedTs, @status, @priceStart, @priceEnd, @returnPct, @maxUpPct, @maxDownPct, @trade, @note)`);
  const okRows = db.prepare(`SELECT o.signal_id, o.horizon_h, o.return_pct, o.trade,
      s.coin, s.advice, s.confidence, s.ts
    FROM signal_outcomes o JOIN signals s ON s.id = o.signal_id
    WHERE o.status = 'ok' AND s.ts >= @since ORDER BY s.ts`);
  const noData = db.prepare("SELECT horizon_h, COUNT(*) AS n FROM signal_outcomes WHERE status = 'no_data' GROUP BY horizon_h");
  const totalSignals = db.prepare('SELECT COUNT(*) FROM signals').pluck();
  const okCount = db.prepare("SELECT COUNT(*) FROM signal_outcomes WHERE status = 'ok'").pluck();
  const firstSignal = db.prepare('SELECT MIN(ts) FROM signals').pluck();
  const recent = db.prepare(`SELECT o.signal_id, o.horizon_h, o.return_pct, o.trade, s.coin, s.advice, s.ts, s.confidence
    FROM signal_outcomes o JOIN signals s ON s.id = o.signal_id
    WHERE o.status = 'ok' ORDER BY o.checked_ts DESC, o.signal_id DESC LIMIT ?`);
  const insertBacktest = db.prepare('INSERT INTO backtests (ts, params_json, result_json) VALUES (?, ?, ?)');
  const latestBacktest = db.prepare('SELECT * FROM backtests ORDER BY id DESC LIMIT 1');

  return {
    /** Signalen waarvan het meetmoment (horizon) voorbij is en die nog geen uitkomst hebben. */
    due: (horizonH, before, limit = 500) => due.all({ h: horizonH, before, limit }),
    save(row) {
      insert.run({
        priceStart: null, priceEnd: null, returnPct: null, maxUpPct: null, maxDownPct: null, trade: null, note: null,
        ...row,
      });
    },
    /** Alle geslaagde uitkomsten (optioneel vanaf `since`). */
    okRows: (since = 0) => okRows.all({ since }),
    okCount: () => okCount.get(),
    noDataCounts: () => Object.fromEntries(noData.all().map((r) => [r.horizon_h, r.n])),
    totalSignals: () => totalSignals.get(),
    firstSignalTs: () => firstSignal.get() ?? null,
    recent: (limit = 20) => recent.all(limit),
    saveBacktest: (params, result) => Number(insertBacktest.run(Date.now(), JSON.stringify(params), JSON.stringify(result)).lastInsertRowid),
    latestBacktest() {
      const r = latestBacktest.get();
      return r ? { id: r.id, ts: r.ts, params: JSON.parse(r.params_json), result: JSON.parse(r.result_json) } : null;
    },
  };
}
