export function createHeartbeatsRepo(db) {
  const ok = db.prepare(`INSERT INTO heartbeats (task, last_ok_at, fail_count, last_duration_ms)
    VALUES (@task, @now, 0, @durationMs)
    ON CONFLICT(task) DO UPDATE SET last_ok_at = @now, fail_count = 0, last_duration_ms = @durationMs`);
  const fail = db.prepare(`INSERT INTO heartbeats (task, last_error_at, last_error, fail_count)
    VALUES (@task, @now, @error, 1)
    ON CONFLICT(task) DO UPDATE SET last_error_at = @now, last_error = @error, fail_count = fail_count + 1`);
  const all = db.prepare('SELECT * FROM heartbeats ORDER BY task');

  return {
    ok: (task, durationMs = null) => ok.run({ task, now: Date.now(), durationMs }),
    fail: (task, error) => fail.run({ task, now: Date.now(), error: String(error).slice(0, 500) }),
    all: () =>
      all.all().map((r) => ({
        task: r.task,
        lastOkAt: r.last_ok_at,
        lastErrorAt: r.last_error_at,
        lastError: r.last_error,
        failCount: r.fail_count,
        lastDurationMs: r.last_duration_ms,
      })),
  };
}
