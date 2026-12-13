// Opslag voor de radar voor nieuwe munten en de gevolgde tokens (hype-modus).

const json = (s) => (s ? JSON.parse(s) : null);

export function createDiscoveryRepo(db) {
  const row = (r) =>
    r && {
      chain: r.chain,
      address: r.address,
      symbol: r.symbol,
      name: r.name,
      source: r.source,
      firstSeen: r.first_seen,
      bornAt: r.born_at,
      status: r.status,
      verdict: r.verdict,
      reason: r.reason,
      checkedAt: r.checked_at,
      priceUsd: r.price_usd,
      data: json(r.data_json),
      notifiedAt: r.notified_at,
    };
  const insert = db.prepare(`INSERT OR IGNORE INTO radar_tokens (chain, address, symbol, name, source, first_seen, born_at)
    VALUES (@chain, @address, @symbol, @name, @source, @firstSeen, @bornAt)`);

  return {
    /** @returns {number} aantal tokens dat echt nieuw was */
    addSeen(list) {
      return db.transaction(() => list.reduce((n, t) => n + insert.run({ symbol: null, name: null, ...t }).changes, 0))();
    },
    get: (chain, address) => row(db.prepare('SELECT * FROM radar_tokens WHERE chain = ? AND address = ?').get(chain, address)),
    waiting: (bornBefore, limit) => db.prepare("SELECT * FROM radar_tokens WHERE status = 'wacht' AND born_at <= ? ORDER BY born_at LIMIT ?").all(bornBefore, limit).map(row),
    candidates: (limit) => db.prepare("SELECT * FROM radar_tokens WHERE status = 'kandidaat' ORDER BY born_at DESC LIMIT ?").all(limit).map(row),
    update(t) {
      db.prepare(
        `UPDATE radar_tokens SET symbol = @symbol, name = @name, born_at = @bornAt, status = @status, verdict = @verdict,
         reason = @reason, checked_at = @checkedAt, price_usd = @priceUsd, data_json = @data WHERE chain = @chain AND address = @address`,
      ).run({ verdict: null, reason: null, checkedAt: null, priceUsd: null, ...t, data: t.data ? JSON.stringify(t.data) : null });
    },
    judged: (limit) => db.prepare("SELECT * FROM radar_tokens WHERE status = 'beoordeeld' ORDER BY checked_at DESC LIMIT ?").all(limit).map(row),
    rejected: (limit) => db.prepare("SELECT * FROM radar_tokens WHERE status = 'afgekeurd' ORDER BY checked_at DESC LIMIT ?").all(limit).map(row),
    counts: () => Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM radar_tokens GROUP BY status').all().map((r) => [r.status, r.n])),
    notifiedSince: (ts) => db.prepare('SELECT COUNT(*) FROM radar_tokens WHERE notified_at >= ?').pluck().get(ts),
    markNotified: (chain, address, ts) => db.prepare('UPDATE radar_tokens SET notified_at = ? WHERE chain = ? AND address = ?').run(ts, chain, address),
    /** 🟡-tokens waarvoor de meting na `days` dagen nu kan en nog niet bestaat. */
    dueOutcomes: (days, checkedBefore, limit = 30) =>
      db
        .prepare(
          `SELECT * FROM radar_tokens t WHERE verdict = 'interessant' AND price_usd > 0 AND checked_at <= ?
           AND NOT EXISTS (SELECT 1 FROM radar_outcomes o WHERE o.chain = t.chain AND o.address = t.address AND o.days = ?) LIMIT ?`,
        )
        .all(checkedBefore, days, limit)
        .map(row),
    saveOutcome: (chain, address, days, ts, changePct) => db.prepare('INSERT OR REPLACE INTO radar_outcomes VALUES (?, ?, ?, ?, ?)').run(chain, address, days, ts, changePct),
    outcomes: () => db.prepare('SELECT chain, address, days, change_pct AS changePct FROM radar_outcomes').all(),
    /** Afgekeurde en nooit beoordeelde tokens opruimen; beoordeelde blijven. */
    purge: (before) => db.prepare("DELETE FROM radar_tokens WHERE status != 'beoordeeld' AND first_seen < ?").run(before).changes,
  };
}

const COLUMNS = {
  official: 'official',
  hypeSince: 'hype_since',
  hypeUntil: 'hype_until',
  entryUsd: 'entry_usd',
  entryTs: 'entry_ts',
  trailPct: 'trail_pct',
  unlockDate: 'unlock_date',
  priceUsd: 'price_usd',
  priceTs: 'price_ts',
  highUsd: 'high_usd',
  symbol: 'symbol',
  name: 'name',
};

export function createTokenRepo(db) {
  const row = (r) =>
    r && {
      id: r.id,
      chain: r.chain,
      address: r.address,
      source: r.source,
      addedAt: r.added_at,
      ...Object.fromEntries(Object.entries(COLUMNS).map(([key, column]) => [key, r[column]])),
    };

  return {
    list: () => db.prepare('SELECT * FROM tokens ORDER BY added_at DESC').all().map(row),
    get: (id) => row(db.prepare('SELECT * FROM tokens WHERE id = ?').get(id)),
    find: (chain, address) => row(db.prepare('SELECT * FROM tokens WHERE chain = ? AND address = ?').get(chain, address)),
    add(t) {
      return Number(
        db
          .prepare('INSERT INTO tokens (chain, address, symbol, name, source, official, added_at, trail_pct) VALUES (@chain, @address, @symbol, @name, @source, @official, @addedAt, @trailPct)')
          .run(t).lastInsertRowid,
      );
    },
    update(id, fields) {
      const keys = Object.keys(fields).filter((k) => COLUMNS[k]);
      if (!keys.length) return;
      db.prepare(`UPDATE tokens SET ${keys.map((k) => `${COLUMNS[k]} = @${k}`).join(', ')} WHERE id = @id`).run({ ...fields, id });
    },
    remove(id) {
      return db.transaction(() => {
        db.prepare('DELETE FROM token_samples WHERE token_id = ?').run(id);
        db.prepare('DELETE FROM token_alerts WHERE token_id = ?').run(id);
        return db.prepare('DELETE FROM tokens WHERE id = ?').run(id).changes > 0;
      })();
    },
    addSample(tokenId, s) {
      db.prepare(
        `INSERT INTO token_samples VALUES (@tokenId, @ts, @priceUsd, @volumeH1, @buysH1, @sellsH1, @liquidityUsd, @creatorPct, @top10Pct, @mentions)`,
      ).run({ volumeH1: null, buysH1: null, sellsH1: null, liquidityUsd: null, creatorPct: null, top10Pct: null, mentions: null, ...s, tokenId });
    },
    samples: (tokenId, since = 0) =>
      db
        .prepare(
          `SELECT ts, price_usd AS priceUsd, volume_h1 AS volumeH1, buys_h1 AS buysH1, sells_h1 AS sellsH1, liquidity_usd AS liquidityUsd,
           creator_pct AS creatorPct, top10_pct AS top10Pct, mentions FROM token_samples WHERE token_id = ? AND ts >= ? ORDER BY ts`,
        )
        .all(tokenId, since),
    purgeSamples: (before) => db.prepare('DELETE FROM token_samples WHERE ts < ?').run(before).changes,
    addAlert: (tokenId, kind, ts, text) => db.prepare('INSERT INTO token_alerts VALUES (?, ?, ?, ?)').run(tokenId, kind, ts, text),
    alerts: (tokenId, limit = 10) => db.prepare('SELECT kind, ts, text FROM token_alerts WHERE token_id = ? ORDER BY ts DESC LIMIT ?').all(tokenId, limit),
    alertedSince: (tokenId, kind, since) => !!db.prepare('SELECT 1 FROM token_alerts WHERE token_id = ? AND kind = ? AND ts > ?').get(tokenId, kind, since),

    saveAnnouncement: (name, ts, data) => db.prepare('INSERT INTO hype_announcements (name, ts, data_json) VALUES (?, ?, ?)').run(name, ts, JSON.stringify(data)),
    announcedSince: (name, since) => !!db.prepare('SELECT 1 FROM hype_announcements WHERE name = ? AND ts > ?').get(name, since),
    announcements: (limit = 10) => db.prepare('SELECT name, ts, data_json FROM hype_announcements ORDER BY ts DESC LIMIT ?').all(limit).map((r) => ({ name: r.name, ts: r.ts, ...JSON.parse(r.data_json) })),

    saveHistory: (h) => db.prepare('INSERT OR REPLACE INTO hype_history VALUES (@chain, @address, @symbol, @started, @ended, @peakAfterH, @maxDrawdownPct)').run(h),
    history: () => db.prepare('SELECT symbol, started, ended, peak_after_h AS peakAfterH, max_drawdown_pct AS maxDrawdownPct FROM hype_history ORDER BY ended DESC').all(),
  };
}
