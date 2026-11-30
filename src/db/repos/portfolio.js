// Fase 10: transacties, stop/doel per positie en de bewakingsstatus.
import { parseJson } from '../index.js';

export function createPortfolioRepo(db) {
  const insertTx = db.prepare(`INSERT INTO transactions
    (coin, type, quantity, price, currency, fee, eur_per_usd, fx_estimated, traded_on, note, source, created_at)
    VALUES (@coin, @type, @quantity, @price, @currency, @fee, @eurPerUsd, @fxEstimated, @date, @note, @source, @createdAt)`);
  const allTx = db.prepare('SELECT * FROM transactions ORDER BY traded_on, id');
  const getTx = db.prepare('SELECT * FROM transactions WHERE id = ?');
  const deleteTx = db.prepare('DELETE FROM transactions WHERE id = ?');

  const getSettings = db.prepare('SELECT * FROM position_settings WHERE coin = ?');
  const saveSettings = db.prepare(`INSERT OR REPLACE INTO position_settings
    (coin, stop_price, target_price, currency, stop_set_at, target_set_at, stop_hit_at, target_hit_at)
    VALUES (@coin, @stop, @target, @currency, @stopSetAt, @targetSetAt, @stopHitAt, @targetHitAt)`);
  const deleteSettings = db.prepare('DELETE FROM position_settings WHERE coin = ?');

  const getStatus = db.prepare('SELECT * FROM position_status WHERE coin = ?');
  const statusCoins = db.prepare('SELECT coin FROM position_status').pluck();
  const saveStatus = db.prepare(`INSERT OR REPLACE INTO position_status
    (coin, status, since, checked_at, reasons_json, pending_status, pending_since, notified_status)
    VALUES (@coin, @status, @since, @checkedAt, @reasons, @pendingStatus, @pendingSince, @notifiedStatus)`);
  const deleteStatus = db.prepare('DELETE FROM position_status WHERE coin = ?');
  const insertLog = db.prepare(`INSERT INTO position_status_log (coin, ts, from_status, to_status, reasons_json, price_usd)
    VALUES (@coin, @ts, @from, @to, @reasons, @priceUsd)`);
  const logFor = db.prepare('SELECT * FROM position_status_log WHERE coin = ? ORDER BY id DESC LIMIT ?');
  const purgeLog = db.prepare('DELETE FROM position_status_log WHERE ts < ?');

  const mapTx = (r) =>
    r && {
      id: r.id,
      coin: r.coin,
      type: r.type,
      quantity: r.quantity,
      price: r.price,
      currency: r.currency,
      fee: r.fee,
      eurPerUsd: r.eur_per_usd,
      fxEstimated: !!r.fx_estimated,
      date: r.traded_on,
      note: r.note,
      source: r.source,
      createdAt: r.created_at,
    };

  return {
    transactions: () => allTx.all().map(mapTx),
    transaction: (id) => mapTx(getTx.get(id)),
    addTransaction: (t) =>
      Number(
        insertTx.run({ fee: 0, eurPerUsd: null, note: null, source: 'app', createdAt: Date.now(), ...t, fxEstimated: t.fxEstimated ? 1 : 0 }).lastInsertRowid,
      ),
    deleteTransaction: (id) => deleteTx.run(id).changes,

    settings(coin) {
      const r = getSettings.get(coin);
      return r
        ? { coin, stop: r.stop_price, target: r.target_price, currency: r.currency, stopSetAt: r.stop_set_at, targetSetAt: r.target_set_at, stopHitAt: r.stop_hit_at, targetHitAt: r.target_hit_at }
        : null;
    },
    saveSettings: (s) =>
      saveSettings.run({ stop: null, target: null, stopSetAt: null, targetSetAt: null, stopHitAt: null, targetHitAt: null, ...s }),
    deleteSettings: (coin) => deleteSettings.run(coin),

    status(coin) {
      const r = getStatus.get(coin);
      return r
        ? { coin, status: r.status, since: r.since, checkedAt: r.checked_at, reasons: parseJson(r.reasons_json, []), pendingStatus: r.pending_status, pendingSince: r.pending_since, notifiedStatus: r.notified_status }
        : null;
    },
    saveStatus: (s) => saveStatus.run({ pendingStatus: null, pendingSince: null, notifiedStatus: null, ...s, reasons: JSON.stringify(s.reasons) }),
    statusCoins: () => statusCoins.all(),
    deleteStatus: (coin) => deleteStatus.run(coin),
    logStatus: (row) => insertLog.run({ from: null, priceUsd: null, ...row, reasons: JSON.stringify(row.reasons) }),
    statusLog: (coin, limit = 10) =>
      logFor.all(coin, limit).map((r) => ({ ts: r.ts, from: r.from_status, to: r.to_status, reasons: parseJson(r.reasons_json, []), priceUsd: r.price_usd })),
    purgeLogOlderThan: (ts) => purgeLog.run(ts).changes,
  };
}
