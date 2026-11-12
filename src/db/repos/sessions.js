export function createSessionsRepo(db) {
  const insert = db.prepare(`INSERT INTO sessions
    (id_hash, user_id, csrf_token, created_at, expires_at, last_seen_at, ip, user_agent)
    VALUES (@idHash, @userId, @csrfToken, @now, @expiresAt, @now, @ip, @userAgent)`);
  const get = db.prepare('SELECT * FROM sessions WHERE id_hash = ?');
  const touch = db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id_hash = ?');
  const del = db.prepare('DELETE FROM sessions WHERE id_hash = ?');
  const delUser = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const purge = db.prepare('DELETE FROM sessions WHERE expires_at < ?');

  return {
    create: (row) => insert.run({ now: Date.now(), ...row }),
    get: (idHash) => get.get(idHash) ?? null,
    touch: (idHash, expiresAt) => touch.run(Date.now(), expiresAt, idHash),
    delete: (idHash) => del.run(idHash),
    deleteForUser: (userId) => delUser.run(userId),
    purgeExpired: () => purge.run(Date.now()).changes,
  };
}
