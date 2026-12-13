export function createUsersRepo(db) {
  const byName = db.prepare('SELECT * FROM users WHERE username = ?');
  const byId = db.prepare('SELECT * FROM users WHERE id = ?');
  const count = db.prepare('SELECT COUNT(*) FROM users').pluck();
  const insert = db.prepare(
    'INSERT INTO users (username, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?)',
  );
  const updatePw = db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?');
  const secrets = db.prepare('SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL');
  const setSecret = db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?');
  const setPending = db.prepare('UPDATE users SET totp_pending_secret = ?, totp_pending_at = ? WHERE id = ?');
  const enable = db.prepare(`UPDATE users SET totp_secret = ?, totp_last_step = ?, totp_enabled_at = ?,
    totp_pending_secret = NULL, totp_pending_at = NULL, updated_at = ? WHERE id = ?`);
  const disable = db.prepare(`UPDATE users SET totp_secret = NULL, totp_last_step = NULL, totp_enabled_at = NULL,
    totp_pending_secret = NULL, totp_pending_at = NULL, updated_at = ? WHERE id = ?`);
  const useStep = db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ? AND COALESCE(totp_last_step, 0) < ?');
  const deleteCodes = db.prepare('DELETE FROM recovery_codes WHERE user_id = ?');
  const insertCode = db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)');
  const useCode = db.prepare('UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL');
  const codesLeft = db.prepare('SELECT COUNT(*) FROM recovery_codes WHERE user_id = ? AND used_at IS NULL').pluck();

  return {
    findByUsername: (username) => byName.get(username) ?? null,
    findById: (id) => byId.get(id) ?? null,
    count: () => count.get(),
    create(username, passwordHash) {
      const now = Date.now();
      return insert.run(username, passwordHash, now, now).lastInsertRowid;
    },
    setPassword: (id, passwordHash) => updatePw.run(passwordHash, Date.now(), id),

    // ── Tweestapsverificatie ──
    totpSecrets: () => secrets.all(),
    setTotpSecret: (id, stored) => setSecret.run(stored, id),
    setPendingTotp: (id, secret, at) => setPending.run(secret, at, id),
    enableTotp: (id, secret, step, at) => enable.run(secret, step, at, at, id),
    disableTotp: db.transaction((id) => {
      disable.run(Date.now(), id);
      deleteCodes.run(id);
    }),
    /** Markeert een tijdstap als gebruikt; false als die (of een latere) al gebruikt is. */
    useTotpStep: (id, step) => useStep.run(step, id, step).changes === 1,
    replaceRecoveryCodes: db.transaction((id, hashes) => {
      deleteCodes.run(id);
      for (const h of hashes) insertCode.run(id, h);
    }),
    useRecoveryCode: (id, hash, at) => useCode.run(at, id, hash).changes === 1,
    recoveryCodesLeft: (id) => codesLeft.get(id),
  };
}
