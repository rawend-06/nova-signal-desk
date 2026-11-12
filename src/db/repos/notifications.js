// Verzonden meldingen (dedup) en de toestand van de bewaking (fase 7 / hartslag).
export function createNotificationsRepo(db) {
  const insert = db.prepare('INSERT INTO notifications (ts, kind, key, status, text, error) VALUES (@ts, @kind, @key, @status, @text, @error)');
  const recentSent = db.prepare("SELECT 1 FROM notifications WHERE key = ? AND status IN ('sent', 'skipped') AND ts > ? LIMIT 1").pluck();
  const list = db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?');

  const stateAll = db.prepare('SELECT * FROM monitor_state');
  const stateGet = db.prepare('SELECT * FROM monitor_state WHERE key = ?');
  const stateSet = db.prepare(`INSERT INTO monitor_state (key, bad_since, alerted_at, attempt_at, detail)
    VALUES (@key, @badSince, @alertedAt, @attemptAt, @detail)
    ON CONFLICT(key) DO UPDATE SET bad_since = @badSince, alerted_at = @alertedAt, attempt_at = @attemptAt, detail = @detail`);
  const stateDelete = db.prepare('DELETE FROM monitor_state WHERE key = ?');

  const mapState = (r) =>
    r && { key: r.key, badSince: r.bad_since, alertedAt: r.alerted_at, attemptAt: r.attempt_at, detail: r.detail };

  return {
    add: ({ kind, key, status, text, error = null }) => insert.run({ ts: Date.now(), kind, key, status, text, error }),
    /** Is er voor deze sleutel binnen de cooldown al een melding verstuurd (of bewust overgeslagen)? */
    wasSentSince: (key, since) => !!recentSent.get(key, since),
    recent: (limit = 20) =>
      list.all(limit).map((r) => ({ id: r.id, ts: r.ts, kind: r.kind, key: r.key, status: r.status, text: r.text, error: r.error })),
    purgeOlderThan: (ts) => db.prepare('DELETE FROM notifications WHERE ts < ?').run(ts).changes,

    states: () => stateAll.all().map(mapState),
    state: (key) => mapState(stateGet.get(key)) ?? null,
    saveState: ({ key, badSince = null, alertedAt = null, attemptAt = null, detail = null }) =>
      stateSet.run({ key, badSince, alertedAt, attemptAt, detail }),
    deleteState: (key) => stateDelete.run(key),
  };
}
