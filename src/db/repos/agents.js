// Instellingen per agent (aan/uit, gewicht) en de geschiedenis van agent-runs.
import { parseJson } from '../index.js';

export function createAgentSettingsRepo(db) {
  const all = db.prepare('SELECT * FROM agent_settings');
  const get = db.prepare('SELECT * FROM agent_settings WHERE name = ?');
  const upsert = db.prepare(`INSERT INTO agent_settings (name, enabled, weight, updated_at)
    VALUES (@name, @enabled, @weight, @now)
    ON CONFLICT(name) DO UPDATE SET enabled = @enabled, weight = @weight, updated_at = @now`);

  return {
    all: () => all.all(),
    get: (name) => get.get(name) ?? null,
    save: ({ name, enabled, weight }) => upsert.run({ name, enabled: enabled ? 1 : 0, weight, now: Date.now() }),
  };
}

export function createRunsRepo(db) {
  const insertRun = db.prepare(
    "INSERT INTO runs (trigger, agents_json, started_at, status) VALUES (?, ?, ?, 'running')",
  );
  const finishRun = db.prepare(
    'UPDATE runs SET finished_at = ?, status = ?, missing_json = ?, summary_json = ? WHERE id = ?',
  );
  const insertAgentRun = db.prepare(`INSERT INTO agent_runs
    (run_id, agent, status, started_at, finished_at, duration_ms, error, meta_json)
    VALUES (@runId, @agent, @status, @startedAt, @finishedAt, @durationMs, @error, @meta)`);
  const insertResult = db.prepare(`INSERT INTO agent_results
    (run_id, agent, coin, score, confidence, pros_json, cons_json, warnings_json, factors_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const getRun = db.prepare('SELECT * FROM runs WHERE id = ?');
  const listRuns = db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT ?');
  const agentRunsFor = db.prepare('SELECT * FROM agent_runs WHERE run_id = ? ORDER BY id');
  const resultsFor = db.prepare('SELECT * FROM agent_results WHERE run_id = ? ORDER BY coin, agent');
  const lastAgentRun = db.prepare(`SELECT * FROM agent_runs
    WHERE agent = ? AND status NOT IN ('disabled') ORDER BY id DESC LIMIT 1`);
  const lastErrorRun = db.prepare(`SELECT * FROM agent_runs
    WHERE agent = ? AND status IN ('error', 'timeout', 'invalid') ORDER BY id DESC LIMIT 1`);
  const recentStats = db.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN status IN ('error','timeout','invalid') THEN 1 ELSE 0 END) AS failed,
      AVG(CASE WHEN status = 'ok' THEN duration_ms END) AS avg_ms
    FROM (SELECT status, duration_ms FROM agent_runs WHERE agent = ? AND status != 'disabled'
          ORDER BY id DESC LIMIT 20)`);
  const latestOkResults = db.prepare(`SELECT * FROM agent_results WHERE agent = @agent AND run_id =
    (SELECT run_id FROM agent_runs WHERE agent = @agent AND status = 'ok' ORDER BY id DESC LIMIT 1) ORDER BY coin`);
  const recentResults = db.prepare(`SELECT a.started_at, r.factors_json FROM agent_results r
    JOIN agent_runs a ON a.run_id = r.run_id AND a.agent = r.agent
    WHERE r.agent = ? AND r.coin = ? AND a.started_at >= ?`);
  const markStale = db.prepare(
    "UPDATE runs SET status = 'failed', finished_at = ?, missing_json = '[]' WHERE status = 'running'",
  );
  const purge = db.prepare('DELETE FROM runs WHERE started_at < ?');

  const mapRun = (r) =>
    r && {
      id: r.id,
      trigger: r.trigger,
      agents: parseJson(r.agents_json, []),
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      status: r.status,
      missing: parseJson(r.missing_json, []),
      summary: parseJson(r.summary_json, null),
    };
  const mapAgentRun = (r) =>
    r && {
      agent: r.agent,
      status: r.status,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      durationMs: r.duration_ms,
      error: r.error,
      meta: parseJson(r.meta_json, null),
    };

  return {
    startRun: (trigger, agentNames) =>
      Number(insertRun.run(trigger, JSON.stringify(agentNames), Date.now()).lastInsertRowid),
    finishRun: (id, { status, missing, summary }) =>
      finishRun.run(Date.now(), status, JSON.stringify(missing), JSON.stringify(summary), id),
    recordAgentRun: (row) =>
      insertAgentRun.run({
        error: null,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
        ...row,
        meta: row.meta ? JSON.stringify(row.meta) : null,
      }),
    saveResults: db.transaction((runId, agent, coins) => {
      for (const [coin, r] of Object.entries(coins)) {
        insertResult.run(
          runId,
          agent,
          coin,
          r.score,
          r.confidence,
          JSON.stringify(r.pros),
          JSON.stringify(r.cons),
          JSON.stringify(r.warnings),
          JSON.stringify(r.factors),
        );
      }
    }),
    getRun: (id) => mapRun(getRun.get(id)),
    listRuns: (limit = 20) => listRuns.all(limit).map(mapRun),
    /** Per-munt-resultaten van de laatste geslaagde run van een agent. */
    latestCoinResults: (agent) =>
      latestOkResults.all({ agent }).map((r) => ({
        coin: r.coin,
        score: r.score,
        confidence: r.confidence,
        pros: parseJson(r.pros_json, []),
        cons: parseJson(r.cons_json, []),
        warnings: parseJson(r.warnings_json, []),
        factors: parseJson(r.factors_json, {}),
      })),
    agentRunsFor: (runId) => agentRunsFor.all(runId).map(mapAgentRun),
    resultsFor: (runId) =>
      resultsFor.all(runId).map((r) => ({
        agent: r.agent,
        coin: r.coin,
        score: r.score,
        confidence: r.confidence,
        pros: parseJson(r.pros_json, []),
        cons: parseJson(r.cons_json, []),
        warnings: parseJson(r.warnings_json, []),
        factors: parseJson(r.factors_json, {}),
      })),
    /** Resultaten van een agent voor één munt sinds `since` (enkel tijdstip en factoren). */
    recentResults: (agent, coin, since) => recentResults.all(agent, coin, since).map((r) => ({ ts: r.started_at, factors: parseJson(r.factors_json, {}) })),
    lastAgentRun: (agent) => mapAgentRun(lastAgentRun.get(agent)),
    lastAgentError: (agent) => mapAgentRun(lastErrorRun.get(agent)),
    recentStats: (agent) => recentStats.get(agent),
    /** Rondes die nog op 'running' staan na een herstart zijn onderbroken. */
    markStaleRunsFailed: () => markStale.run(Date.now()).changes,
    purgeOlderThan: (ts) => purge.run(ts).changes,
  };
}
