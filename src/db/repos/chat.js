// Gesprek met Nova (fase 6).
const PENDING_MAX_AGE_MS = 15 * 60_000; // een 'pending' bericht ouder dan dit is blijven hangen

const parse = (s) => {
  try {
    return s == null ? null : JSON.parse(s);
  } catch {
    return null;
  }
};
const map = (r) => ({ id: r.id, ts: r.ts, role: r.role, status: r.status, content: r.content, meta: parse(r.meta_json) });

export function createChatRepo(db) {
  const insert = db.prepare('INSERT INTO chat_messages (ts, role, status, content, meta_json) VALUES (?, ?, ?, ?, ?)');
  const finish = db.prepare('UPDATE chat_messages SET status = ?, content = ?, meta_json = ? WHERE id = ?');
  const after = db.prepare('SELECT * FROM chat_messages WHERE id > ? ORDER BY id LIMIT ?');
  const latest = db.prepare('SELECT * FROM (SELECT * FROM chat_messages ORDER BY id DESC LIMIT ?) ORDER BY id');
  const history = db.prepare(`SELECT role, content FROM (
      SELECT id, role, content FROM chat_messages WHERE status = 'done' AND id < ? AND content != '' ORDER BY id DESC LIMIT ?
    ) ORDER BY id`);
  const byId = db.prepare('SELECT * FROM chat_messages WHERE id = ?');
  const previousMeta = db
    .prepare("SELECT meta_json FROM chat_messages WHERE role = 'assistant' AND status = 'done' AND id < ? ORDER BY id DESC LIMIT 1")
    .pluck();
  const pending = db.prepare("SELECT 1 FROM chat_messages WHERE status = 'pending' AND ts > ?").pluck();
  const failPending = db.prepare("UPDATE chat_messages SET status = 'failed', content = ? WHERE status = 'pending'");

  return {
    add({ role, content = '', status = 'done', meta = null }) {
      return Number(insert.run(Date.now(), role, status, content, meta ? JSON.stringify(meta) : null).lastInsertRowid);
    },
    finish(id, { status = 'done', content, meta = null }) {
      finish.run(status, content, meta ? JSON.stringify(meta) : null, id);
    },
    get: (id) => {
      const r = byId.get(id);
      return r ? map(r) : null;
    },
    /** Berichten met een id groter dan `id` (oud → nieuw). */
    after: (id, limit = 100) => after.all(id, limit).map(map),
    /** De laatste `limit` berichten (oud → nieuw). */
    latest: (limit = 50) => latest.all(limit).map(map),
    /** De laatste `limit` afgeronde berichten vóór `beforeId`, als invoer voor het model. */
    history: (beforeId, limit = 8) => history.all(beforeId, limit),
    /** De munten waar het laatste antwoord vóór `beforeId` over ging (voor doorvragen). */
    previousCoins: (beforeId) => parse(previousMeta.get(beforeId))?.coins ?? [],
    hasPending: () => pending.get(Date.now() - PENDING_MAX_AGE_MS) === 1,
    failPending: (reason) => failPending.run(reason).changes,
    clear: () => db.prepare('DELETE FROM chat_messages').run().changes,
    purgeOlderThan: (ts) => db.prepare('DELETE FROM chat_messages WHERE ts < ?').run(ts).changes,
  };
}
