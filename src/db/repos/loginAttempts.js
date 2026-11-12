export function createLoginAttemptsRepo(db) {
  const insert = db.prepare('INSERT INTO login_attempts (ip, username, ts, ok) VALUES (?, ?, ?, ?)');
  const failsByIp = db.prepare(
    'SELECT COUNT(*) AS n, MIN(ts) AS first FROM login_attempts WHERE ip = ? AND ok = 0 AND ts >= ?',
  );
  const failsByUser = db.prepare(
    'SELECT COUNT(*) AS n, MIN(ts) AS first FROM login_attempts WHERE username = ? AND ok = 0 AND ts >= ?',
  );
  const clearUser = db.prepare('DELETE FROM login_attempts WHERE (username = ? OR ip = ?) AND ok = 0');
  const purge = db.prepare('DELETE FROM login_attempts WHERE ts < ?');

  return {
    record: (ip, username, ok) => insert.run(ip, username, Date.now(), ok ? 1 : 0),
    failuresByIp: (ip, since) => failsByIp.get(ip, since),
    failuresByUser: (username, since) => failsByUser.get(username, since),
    clearFailures: (username, ip) => clearUser.run(username, ip),
    purgeOlderThan: (ts) => purge.run(ts).changes,
  };
}
