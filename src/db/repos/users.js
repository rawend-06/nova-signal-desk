export function createUsersRepo(db) {
  const byName = db.prepare('SELECT * FROM users WHERE username = ?');
  const byId = db.prepare('SELECT * FROM users WHERE id = ?');
  const count = db.prepare('SELECT COUNT(*) FROM users').pluck();
  const insert = db.prepare(
    'INSERT INTO users (username, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?)',
  );
  const updatePw = db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?');

  return {
    findByUsername: (username) => byName.get(username) ?? null,
    findById: (id) => byId.get(id) ?? null,
    count: () => count.get(),
    create(username, passwordHash) {
      const now = Date.now();
      return insert.run(username, passwordHash, now, now).lastInsertRowid;
    },
    setPassword: (id, passwordHash) => updatePw.run(passwordHash, Date.now(), id),
  };
}
