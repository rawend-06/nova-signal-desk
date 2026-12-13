// Fase 11: scam-checks, watchlist en alarmen, terugblikken in het dagboek en weekrapporten.
import { parseJson } from '../index.js';

export function createScamRepo(db) {
  const get = db.prepare('SELECT * FROM scam_checks WHERE chain = ? AND address = ?');
  const save = db.prepare('INSERT OR REPLACE INTO scam_checks (chain, address, ts, result_json) VALUES (?, ?, ?, ?)');
  const recent = db.prepare('SELECT * FROM scam_checks ORDER BY ts DESC LIMIT ?');
  const map = (r) => r && { ...parseJson(r.result_json, {}), ts: r.ts };
  return {
    get: (chain, address) => map(get.get(chain, address)),
    save: (chain, address, ts, result) => save.run(chain, address, ts, JSON.stringify(result)),
    recent: (limit = 10) => recent.all(limit).map(map),
  };
}

export function createWatchRepo(db) {
  const list = db.prepare('SELECT * FROM watchlist ORDER BY added_at');
  const add = db.prepare('INSERT OR IGNORE INTO watchlist (coin, added_at, last_advice) VALUES (?, ?, ?)');
  const remove = db.prepare('DELETE FROM watchlist WHERE coin = ?');
  const setAdvice = db.prepare('UPDATE watchlist SET last_advice = ? WHERE coin = ?');
  const alerts = db.prepare('SELECT * FROM price_alerts ORDER BY coin, id');
  const insert = db.prepare(`INSERT INTO price_alerts (coin, type, value, currency, base_usd, created_at, source)
    VALUES (@coin, @type, @value, @currency, @baseUsd, @createdAt, @source)`);
  const del = db.prepare('DELETE FROM price_alerts WHERE id = ?');
  const delCoin = db.prepare('DELETE FROM price_alerts WHERE coin = ?');
  const trigger = db.prepare('UPDATE price_alerts SET triggered_at = ? WHERE id = ?');
  const rearm = db.prepare('UPDATE price_alerts SET triggered_at = NULL, base_usd = ?, created_at = ? WHERE id = ?');

  const mapAlert = (r) => ({
    id: r.id,
    coin: r.coin,
    type: r.type,
    value: r.value,
    currency: r.currency,
    baseUsd: r.base_usd,
    createdAt: r.created_at,
    triggeredAt: r.triggered_at,
    source: r.source,
  });

  return {
    list: () => list.all().map((r) => ({ coin: r.coin, addedAt: r.added_at, lastAdvice: r.last_advice })),
    add: (coin, lastAdvice = null, now = Date.now()) => add.run(coin, now, lastAdvice).changes,
    remove(coin) {
      delCoin.run(coin);
      return remove.run(coin).changes;
    },
    setAdvice: (coin, advice) => setAdvice.run(advice, coin),
    alerts: () => alerts.all().map(mapAlert),
    addAlert: (a) => Number(insert.run({ value: null, currency: null, baseUsd: null, source: 'app', createdAt: Date.now(), ...a }).lastInsertRowid),
    deleteAlert: (id) => del.run(id).changes,
    trigger: (id, ts) => trigger.run(ts, id),
    rearm: (id, baseUsd, now) => rearm.run(baseUsd, now, id).changes,
  };
}

export function createJournalRepo(db) {
  const all = db.prepare('SELECT * FROM journal_reviews ORDER BY tx_id, days');
  const save = db.prepare('INSERT OR REPLACE INTO journal_reviews (tx_id, days, ts, change_pct, data_json) VALUES (?, ?, ?, ?, ?)');
  const orphans = db.prepare('DELETE FROM journal_reviews WHERE tx_id NOT IN (SELECT id FROM transactions)');
  const note = db.prepare('UPDATE transactions SET note = ? WHERE id = ?');
  return {
    reviews: () => all.all().map((r) => ({ txId: r.tx_id, days: r.days, ts: r.ts, changePct: r.change_pct, ...parseJson(r.data_json, {}) })),
    save: (txId, days, ts, changePct, data) => save.run(txId, days, ts, changePct, JSON.stringify(data)),
    purgeOrphans: () => orphans.run().changes,
    setNote: (txId, text) => note.run(text, txId).changes,
  };
}

export function createWeeklyRepo(db) {
  const save = db.prepare('INSERT OR REPLACE INTO weekly_reports (week_start, ts, data_json) VALUES (?, ?, ?)');
  const latest = db.prepare('SELECT * FROM weekly_reports ORDER BY week_start DESC LIMIT ?');
  return {
    save: (weekStart, ts, data) => save.run(weekStart, ts, JSON.stringify(data)),
    latest: (limit = 8) => latest.all(limit).map((r) => ({ weekStart: r.week_start, ts: r.ts, ...parseJson(r.data_json, {}) })),
  };
}
