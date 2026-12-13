export function createSessionsRepo(db) {
  const insert = db.prepare(`INSERT INTO sessions
    (id_hash, user_id, csrf_token, created_at, expires_at, last_seen_at, ip, user_agent)
    VALUES (@idHash, @userId, @csrfToken, @now, @expiresAt, @now, @ip, @userAgent)`);
  const get = db.prepare('SELECT * FROM sessions WHERE id_hash = ?');
  const touch = db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id_hash = ?');
  const del = db.prepare('DELETE FROM sessions WHERE id_hash = ?');
  const delUser = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const purge = db.prepare('DELETE FROM sessions WHERE expires_at < ?');
  const forUser = db.prepare('SELECT * FROM sessions WHERE user_id = ? AND expires_at >= ? ORDER BY last_seen_at DESC');
  const delOthers = db.prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash != ?');

  return {
    create: (row) => insert.run({ now: Date.now(), ...row }),
    get: (idHash) => get.get(idHash) ?? null,
    touch: (idHash, expiresAt) => touch.run(Date.now(), expiresAt, idHash),
    delete: (idHash) => del.run(idHash),
    deleteForUser: (userId) => delUser.run(userId),
    listForUser: (userId) => forUser.all(userId, Date.now()),
    /** Overal uitloggen behalve de sessie `keepHash`. Geeft het aantal beëindigde sessies. */
    deleteOthers: (userId, keepHash) => delOthers.run(userId, keepHash).changes,
    purgeExpired: () => purge.run(Date.now()).changes,
  };
}
