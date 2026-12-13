// Fase 14: bereikte verlieslimieten.
export function createLimitsRepo(db) {
  const get = db.prepare('SELECT * FROM loss_pauses WHERE period = ? AND period_start = ?');
  const insert = db.prepare(`INSERT OR IGNORE INTO loss_pauses (period, period_start, since, loss_eur, loss_pct, limit_value, limit_unit)
    VALUES (@period, @periodStart, @since, @lossEur, @lossPct, @limitValue, @limitUnit)`);
  const remove = db.prepare('DELETE FROM loss_pauses WHERE period = ? AND period_start = ?');
  return {
    pause(period, periodStart) {
      const r = get.get(period, periodStart);
      return r ? { period, periodStart, since: r.since, lossEur: r.loss_eur, lossPct: r.loss_pct, limitValue: r.limit_value, limitUnit: r.limit_unit } : null;
    },
    addPause: (row) => insert.run(row),
    removePause: (period, periodStart) => remove.run(period, periodStart),
  };
}
