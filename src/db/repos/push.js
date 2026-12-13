// Fase 14: toestellen met pushmeldingen.
export function createPushRepo(db) {
  const all = db.prepare('SELECT * FROM push_subscriptions ORDER BY created_at DESC, rowid DESC');
  const count = db.prepare('SELECT COUNT(*) FROM push_subscriptions').pluck();
  const save = db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, label, session_hash, created_at)
    VALUES (@endpoint, @p256dh, @auth, @label, @sessionHash, @createdAt)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
      label = COALESCE(excluded.label, label), session_hash = excluded.session_hash`);
  const remove = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
  const removeSession = db.prepare('DELETE FROM push_subscriptions WHERE session_hash = ?');
  const removeOthers = db.prepare('DELETE FROM push_subscriptions WHERE session_hash IS NOT ?');
  const markOk = db.prepare('UPDATE push_subscriptions SET last_ok_at = ? WHERE endpoint = ?');
  return {
    all: () =>
      all.all().map((r) => ({ endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, label: r.label, sessionHash: r.session_hash, createdAt: r.created_at, lastOkAt: r.last_ok_at })),
    count: () => count.get(),
    save: (s) => save.run(s),
    remove: (endpoint) => remove.run(endpoint),
    removeSession: (hash) => removeSession.run(hash),
    removeOthers: (hash) => removeOthers.run(hash),
    markOk: (endpoint, ts) => markOk.run(ts, endpoint),
  };
}
