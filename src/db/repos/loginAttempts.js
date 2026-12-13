export function createLoginAttemptsRepo(db) {
  const insert = db.prepare('INSERT INTO login_attempts (ip, username, ts, ok) VALUES (?, ?, ?, ?)');
  const failsByIp = db.prepare(
    'SELECT COUNT(*) AS n, MIN(ts) AS first FROM login_attempts WHERE ip = ? AND ok = 0 AND ts >= ?',
  );
  const failsByUser = db.prepare(
    'SELECT COUNT(*) AS n, MIN(ts) AS first FROM login_attempts WHERE username = ? AND ok = 0 AND ts >= ?',
  );
  const failsByPair = db.prepare(
    'SELECT COUNT(*) AS n, MIN(ts) AS first FROM login_attempts WHERE ip = ? AND username = ? AND ok = 0 AND ts >= ?',
  );
  const clearPair = db.prepare('DELETE FROM login_attempts WHERE ip = ? AND username = ? AND ok = 0');
  const remove = db.prepare('DELETE FROM login_attempts WHERE id = ?');
  const purge = db.prepare('DELETE FROM login_attempts WHERE ts < ?');

  return {
    record: (ip, username, ok) => Number(insert.run(ip, username, Date.now(), ok ? 1 : 0).lastInsertRowid),
    remove: (id) => remove.run(id),
    failuresByPair: (ip, username, since) => failsByPair.get(ip, username, since),
    failuresByIp: (ip, since) => failsByIp.get(ip, since),
    failuresByUser: (username, since) => failsByUser.get(username, since),
    clearFailures: (ip, username) => clearPair.run(ip, username),
    purgeOlderThan: (ts) => purge.run(ts).changes,
  };
}
