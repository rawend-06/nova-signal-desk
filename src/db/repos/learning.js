// Fase 8: modelversies, leerlogboek, feedback en de gegevens waarop de leer-job leert.
import { parseJson } from '../index.js';

const PAUSE_KEY = 'learning.paused';

export function createLearningRepo(db) {
  const active = db.prepare('SELECT * FROM model_versions WHERE active = 1');
  const byId = db.prepare('SELECT * FROM model_versions WHERE id = ?');
  const list = db.prepare('SELECT * FROM model_versions ORDER BY id DESC LIMIT ?');
  const deactivate = db.prepare('UPDATE model_versions SET active = 0 WHERE active = 1');
  const insertVersion = db.prepare(`INSERT INTO model_versions (created_at, source, parent_id, active, params_json, metrics_json, changes_json, summary)
    VALUES (@createdAt, @source, @parentId, 1, @params, @metrics, @changes, @summary)`);
  const insertLog = db.prepare(`INSERT INTO learning_log (ts, status, model_id, message, summary, details_json)
    VALUES (@ts, @status, @modelId, @message, @summary, @details)`);
  const listLog = db.prepare('SELECT id, ts, status, model_id, message, summary FROM learning_log ORDER BY id DESC LIMIT ?');
  const lastLog = db.prepare('SELECT * FROM learning_log ORDER BY id DESC LIMIT 1');
  const lastDetails = db.prepare("SELECT * FROM learning_log WHERE details_json IS NOT NULL AND status != 'fout' ORDER BY id DESC LIMIT 1");
  const purgeLog = db.prepare('DELETE FROM learning_log WHERE ts < ?');
  const getSetting = db.prepare('SELECT value_json FROM settings WHERE key = ?').pluck();
  const setSetting = db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`);

  const upsertFeedback = db.prepare(`INSERT INTO feedback (signal_id, vote, comment, created_at, updated_at)
    VALUES (@signalId, @vote, @comment, @now, @now)
    ON CONFLICT(signal_id) DO UPDATE SET vote = @vote, comment = @comment, updated_at = @now`);
  const deleteFeedback = db.prepare('DELETE FROM feedback WHERE signal_id = ?');
  const feedbackFor = db.prepare('SELECT * FROM feedback WHERE signal_id = ?');
  const signalExists = db.prepare('SELECT id, coin, ts, advice FROM signals WHERE id = ?');
  const feedbackStats = db.prepare('SELECT SUM(vote = 1) AS up, SUM(vote = -1) AS down, COUNT(*) AS total FROM feedback');
  const recentFeedback = db.prepare(`SELECT f.*, s.coin, s.advice, s.ts AS signal_ts FROM feedback f JOIN signals s ON s.id = f.signal_id
    ORDER BY f.updated_at DESC LIMIT ?`);
  const feedbackForLearning = db.prepare(`SELECT f.signal_id, f.vote, s.ts, s.advice, s.coin, s.features_json
    FROM feedback f JOIN signals s ON s.id = f.signal_id WHERE s.features_json IS NOT NULL`);

  // Uitkomsten zonder de (grote) kenmerken: eerst uitdunnen, dan pas kenmerken inlezen.
  const outcomeRows = db.prepare(`SELECT s.id, s.coin, s.ts, s.advice, o.return_pct, o.max_down_pct
    FROM signal_outcomes o JOIN signals s ON s.id = o.signal_id
    WHERE o.horizon_h = ? AND o.status = 'ok' AND s.features_json IS NOT NULL ORDER BY s.ts`);
  const featuresOf = db.prepare('SELECT features_json FROM signals WHERE id = ?').pluck();
  const withoutFeatures = db.prepare(`SELECT COUNT(*) FROM signal_outcomes o JOIN signals s ON s.id = o.signal_id
    WHERE o.horizon_h = ? AND o.status = 'ok' AND s.features_json IS NULL`).pluck();

  const mapVersion = (r) =>
    r && {
      id: r.id,
      createdAt: r.created_at,
      source: r.source,
      parentId: r.parent_id,
      active: !!r.active,
      params: parseJson(r.params_json, { multipliers: {} }),
      metrics: parseJson(r.metrics_json, null),
      changes: parseJson(r.changes_json, []),
      summary: r.summary,
    };
  const mapLog = (r) =>
    r && { id: r.id, ts: r.ts, status: r.status, modelId: r.model_id, message: r.message, summary: r.summary, details: r.details_json ? parseJson(r.details_json, null) : undefined };

  return {
    active: () => mapVersion(active.get()),
    get: (id) => mapVersion(byId.get(id)),
    listVersions: (limit = 50) => list.all(limit).map(mapVersion),
    /** Nieuwe versie maken en meteen actief zetten (in één transactie). */
    activateNew: db.transaction(({ source, parentId = null, params, metrics = null, changes = [], summary, ts = Date.now() }) => {
      deactivate.run();
      const id = Number(
        insertVersion.run({
          createdAt: ts,
          source,
          parentId,
          params: JSON.stringify(params),
          metrics: metrics ? JSON.stringify(metrics) : null,
          changes: JSON.stringify(changes),
          summary,
        }).lastInsertRowid,
      );
      return id;
    }),

    log: ({ ts = Date.now(), status, modelId = null, message, summary = null, details = null }) =>
      Number(insertLog.run({ ts, status, modelId, message, summary, details: details ? JSON.stringify(details) : null }).lastInsertRowid),
    listLog: (limit = 30) => listLog.all(limit).map(mapLog),
    lastLog: () => mapLog(lastLog.get()),
    /** De laatste run met metingen (voor de factortabel). */
    lastDetails: () => mapLog(lastDetails.get()),
    purgeLogOlderThan: (ts) => purgeLog.run(ts).changes,

    // ── Feedback ──
    signal: (id) => signalExists.get(id) ?? null,
    saveFeedback: ({ signalId, vote, comment = null, now = Date.now() }) => upsertFeedback.run({ signalId, vote, comment, now }),
    deleteFeedback: (signalId) => deleteFeedback.run(signalId).changes,
    feedbackFor: (signalId) => {
      const r = feedbackFor.get(signalId);
      return r ? { vote: r.vote, comment: r.comment, updatedAt: r.updated_at } : null;
    },
    feedbackMap(signalIds) {
      const out = {};
      for (const id of signalIds) {
        const r = feedbackFor.get(id);
        if (r) out[id] = { vote: r.vote, comment: r.comment };
      }
      return out;
    },
    feedbackStats: () => {
      const r = feedbackStats.get();
      return { up: r.up ?? 0, down: r.down ?? 0, total: r.total ?? 0 };
    },
    recentFeedback: (limit = 10) =>
      recentFeedback.all(limit).map((r) => ({ signalId: r.signal_id, coin: r.coin, advice: r.advice, signalTs: r.signal_ts, vote: r.vote, comment: r.comment, updatedAt: r.updated_at })),
    feedbackForLearning: () =>
      feedbackForLearning
        .all()
        .map((r) => ({ signalId: r.signal_id, vote: r.vote, ts: r.ts, advice: r.advice, coin: r.coin, features: parseJson(r.features_json, null) }))
        .filter((r) => r.features),

    // ── Leer-gegevens ──
    /** Gemeten uitkomsten op een horizon, met kenmerken (enkel voor de rijen die `keep` doorlaat). */
    samples(horizonH, keep = (rows) => rows) {
      const rows = keep(
        outcomeRows.all(horizonH).map((r) => ({ signalId: r.id, coin: r.coin, ts: r.ts, advice: r.advice, returnPct: r.return_pct, maxDownPct: r.max_down_pct })),
      );
      return rows.map((r) => ({ ...r, features: parseJson(featuresOf.get(r.signalId), null) })).filter((r) => r.features);
    },
    withoutFeatures: (horizonH) => withoutFeatures.get(horizonH),

    // ── Instelling: leren pauzeren ──
    isPaused: () => parseJson(getSetting.get(PAUSE_KEY), false) === true,
    setPaused: (paused) => setSetting.run(PAUSE_KEY, JSON.stringify(!!paused), Date.now()),
  };
}
