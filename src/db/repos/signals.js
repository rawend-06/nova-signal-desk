// Signalen (advies per munt per ronde) en rapporten van Nova (fase 4).
const parse = (s, fallback) => {
  try {
    return s == null ? fallback : JSON.parse(s);
  } catch {
    return fallback;
  }
};

export function createSignalsRepo(db) {
  const insert = db.prepare(`INSERT OR REPLACE INTO signals
    (run_id, coin, ts, price, advice, score, base_score, confidence, risk, horizon, levels_json, pros_json, cons_json,
     warnings_json, why_json, contributors_json, model_version, features_json)
    VALUES (@runId, @coin, @ts, @price, @advice, @score, @baseScore, @confidence, @risk, @horizon, @levels, @pros, @cons,
     @warnings, @why, @contributors, @modelVersion, @features)`);
  const forRun = db.prepare('SELECT * FROM signals WHERE run_id = ? ORDER BY id');
  const latestRunId = db.prepare('SELECT run_id FROM signals ORDER BY ts DESC, id DESC LIMIT 1').pluck();
  const history = db.prepare('SELECT * FROM signals WHERE coin = ? ORDER BY ts DESC LIMIT ?');
  const previous = db.prepare('SELECT * FROM signals WHERE coin = ? AND run_id < ? ORDER BY run_id DESC LIMIT 1');

  const map = (r) =>
    r && {
      id: r.id,
      runId: r.run_id,
      coin: r.coin,
      ts: r.ts,
      price: r.price,
      advice: r.advice,
      score: r.score,
      baseScore: r.base_score,
      confidence: r.confidence,
      risk: r.risk,
      horizon: r.horizon,
      levels: parse(r.levels_json, null),
      pros: parse(r.pros_json, []),
      cons: parse(r.cons_json, []),
      warnings: parse(r.warnings_json, []),
      why: parse(r.why_json, []),
      contributors: parse(r.contributors_json, []),
      modelVersion: r.model_version,
    };

  return {
    saveRun(runId, ts, signals) {
      db.transaction((list) => {
        for (const s of list)
          insert.run({
            runId,
            ts,
            coin: s.coin,
            price: s.price ?? null,
            advice: s.advice,
            score: s.score,
            baseScore: s.baseScore,
            confidence: s.confidence,
            risk: s.risk ?? null,
            horizon: s.horizon ?? null,
            levels: s.levels ? JSON.stringify(s.levels) : null,
            pros: JSON.stringify(s.pros),
            cons: JSON.stringify(s.cons),
            warnings: JSON.stringify(s.warnings),
            why: JSON.stringify(s.why),
            contributors: JSON.stringify(s.contributors),
            modelVersion: s.modelVersion,
            features: s.features ? JSON.stringify(s.features) : null,
          });
      })(signals);
      return signals.length;
    },
    forRun: (runId) => forRun.all(runId).map(map),
    latestRunId: () => latestRunId.get() ?? null,
    history: (coin, limit = 30) => history.all(coin, limit).map(map),
    /** Het signaal van dezelfde munt in de ronde vóór `runId`. */
    previous: (coin, runId) => map(previous.get(coin, runId)),
  };
}

export function createReportsRepo(db) {
  const insert = db.prepare(`INSERT INTO reports (run_id, coin, ts, advice, score, source, model, text_json, duration_ms, note)
    VALUES (@runId, @coin, @ts, @advice, @score, @source, @model, @text, @durationMs, @note)`);
  const forRun = db.prepare('SELECT * FROM reports WHERE run_id = ? ORDER BY id');
  const latestForCoin = db.prepare('SELECT * FROM reports WHERE coin = ? AND run_id < ? ORDER BY run_id DESC, id DESC LIMIT 1');
  const latestOverview = db.prepare('SELECT * FROM reports WHERE coin IS NULL ORDER BY run_id DESC, id DESC LIMIT 1');
  const deleteRun = db.prepare('DELETE FROM reports WHERE run_id = ?');

  const map = (r) =>
    r && {
      id: r.id,
      runId: r.run_id,
      coin: r.coin,
      ts: r.ts,
      advice: r.advice,
      score: r.score,
      source: r.source,
      model: r.model,
      text: parse(r.text_json, {}),
      durationMs: r.duration_ms,
      note: r.note,
    };

  return {
    save(row) {
      insert.run({ coin: null, advice: null, score: null, model: null, durationMs: null, note: null, ...row, text: JSON.stringify(row.text) });
    },
    forRun: (runId) => forRun.all(runId).map(map),
    /** Laatste uitleg voor een munt uit een eerdere ronde (voor de cache). */
    latestForCoin: (coin, beforeRunId) => map(latestForCoin.get(coin, beforeRunId)),
    latestOverview: () => map(latestOverview.get()),
    clearRun: (runId) => deleteRun.run(runId).changes,
    purgeOlderThan: (ts) => db.prepare('DELETE FROM reports WHERE ts < ?').run(ts).changes,
  };
}
