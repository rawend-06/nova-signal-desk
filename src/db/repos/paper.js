// Fase 14: het nepgeld-portfolio.
export function createPaperRepo(db) {
  const getAccount = db.prepare('SELECT * FROM paper_accounts WHERE id = ?');
  const insertAccount = db.prepare('INSERT INTO paper_accounts (id, start_eur, cash_eur, started_at, btc_start_eur) VALUES (?, ?, ?, ?, ?)');
  const setCash = db.prepare('UPDATE paper_accounts SET cash_eur = ? WHERE id = ?');
  const setBtc = db.prepare('UPDATE paper_accounts SET btc_start_eur = ? WHERE id = ?');
  const trades = db.prepare('SELECT * FROM paper_trades WHERE account = ? ORDER BY id');
  const insertTrade = db.prepare(`INSERT INTO paper_trades
    (account, coin, type, quantity, price_usd, eur_per_usd, value_eur, fee_eur, pnl_eur, reason, signal_id, stop_usd, ts)
    VALUES (@account, @coin, @type, @quantity, @priceUsd, @eurPerUsd, @valueEur, @feeEur, @pnlEur, @reason, @signalId, @stopUsd, @ts)`);
  const saveEquity = db.prepare('INSERT OR REPLACE INTO paper_equity (account, day, value_eur, btc_hold_eur) VALUES (?, ?, ?, ?)');
  const equity = db.prepare('SELECT day, value_eur AS valueEur, btc_hold_eur AS btcHoldEur FROM paper_equity WHERE account = ? ORDER BY day');

  const mapAccount = (r) => r && { id: r.id, startEur: r.start_eur, cashEur: r.cash_eur, startedAt: r.started_at, btcStartEur: r.btc_start_eur };
  const mapTrade = (r) => ({
    id: r.id,
    account: r.account,
    coin: r.coin,
    type: r.type,
    quantity: r.quantity,
    priceUsd: r.price_usd,
    eurPerUsd: r.eur_per_usd,
    valueEur: r.value_eur,
    feeEur: r.fee_eur,
    pnlEur: r.pnl_eur,
    reason: r.reason,
    signalId: r.signal_id,
    stopUsd: r.stop_usd,
    ts: r.ts,
  });

  // Transactie en kassaldo samen, zodat ze nooit uit elkaar lopen.
  const addTrade = db.transaction((trade, cashEur) => {
    insertTrade.run({ pnlEur: null, signalId: null, stopUsd: null, ...trade });
    setCash.run(cashEur, trade.account);
  });
  const reset = db.transaction((id) => {
    db.prepare('DELETE FROM paper_trades WHERE account = ?').run(id);
    db.prepare('DELETE FROM paper_equity WHERE account = ?').run(id);
    db.prepare('DELETE FROM paper_accounts WHERE id = ?').run(id);
  });

  return {
    account: (id) => mapAccount(getAccount.get(id)),
    createAccount: (a) => insertAccount.run(a.id, a.startEur, a.startEur, a.startedAt, a.btcStartEur ?? null),
    setBtcStart: (id, value) => setBtc.run(value, id),
    trades: (account) => trades.all(account).map(mapTrade),
    addTrade,
    saveEquity: (account, day, valueEur, btcHoldEur) => saveEquity.run(account, day, valueEur, btcHoldEur),
    equity: (account) => equity.all(account),
    reset,
  };
}
