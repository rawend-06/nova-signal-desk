// Opslag voor Pulse (fase 3): posts, vermeldingen per dag en events.
export function createPulseRepo(db) {
  const insertPost = db.prepare(`INSERT OR IGNORE INTO posts
    (id, kind, source, author, title, text, url, ts, fetched_at, weight, sentiment, strength, coins_json, noise)
    VALUES (@id, @kind, @source, @author, @title, @text, @url, @ts, @fetchedAt, @weight, @sentiment, @strength, @coinsJson, @noise)`);
  const insertEvent = db.prepare(`INSERT OR IGNORE INTO events (id, kind, coin, title, url, source, ts, event_at)
    VALUES (@id, @kind, @coin, @title, @url, @source, @ts, @eventAt)`);
  const postsSince = db.prepare('SELECT * FROM posts WHERE ts >= ? ORDER BY ts DESC');
  const knownIds = db.prepare('SELECT 1 FROM posts WHERE id = ?').pluck();
  const upsertDay = db.prepare(`INSERT INTO mentions_daily (coin, day, mentions, weighted, news) VALUES (@coin, @day, @mentions, @weighted, @news)
    ON CONFLICT(coin, day) DO UPDATE SET mentions = @mentions, weighted = @weighted, news = @news`);
  const daysBefore = db.prepare('SELECT mentions FROM mentions_daily WHERE coin = ? AND day < ? AND day >= ? ORDER BY day');

  const rowToPost = (r) => ({
    id: r.id,
    kind: r.kind,
    source: r.source,
    author: r.author,
    title: r.title,
    text: r.text,
    url: r.url,
    ts: r.ts,
    weight: r.weight,
    sentiment: r.sentiment,
    strength: r.strength,
    coins: JSON.parse(r.coins_json),
    noise: r.noise,
  });

  return {
    has: (id) => knownIds.get(id) !== undefined,
    /** @returns {number} aantal echt nieuwe posts */
    savePosts(posts, fetchedAt) {
      let added = 0;
      db.transaction((list) => {
        for (const p of list) {
          added += insertPost.run({ title: null, author: null, url: null, ...p, fetchedAt, coinsJson: JSON.stringify(p.coins) }).changes;
        }
      })(posts);
      return added;
    },
    saveEvents(events) {
      let added = 0;
      db.transaction((list) => {
        for (const e of list) added += insertEvent.run({ url: null, source: null, eventAt: null, ...e }).changes;
      })(events);
      return added;
    },
    postsSince(ts) {
      return postsSince.all(ts).map(rowToPost);
    },
    /** Vermeldingen per munt en dag (zonder ruis) herberekenen uit de posts vanaf `fromTs`. */
    rebuildMentions(fromTs) {
      const byKey = new Map();
      for (const p of postsSince.all(fromTs)) {
        if (p.noise) continue;
        const day = new Date(p.ts).toISOString().slice(0, 10);
        for (const coin of JSON.parse(p.coins_json)) {
          const k = `${coin}|${day}`;
          const row = byKey.get(k) ?? { coin, day, mentions: 0, weighted: 0, news: 0 };
          row.mentions += 1;
          row.weighted += p.weight;
          if (p.kind === 'rss' || p.kind === 'cryptopanic') row.news += 1;
          byKey.set(k, row);
        }
      }
      db.transaction((rows) => {
        for (const r of rows) upsertDay.run({ ...r, weighted: Math.round(r.weighted * 100) / 100 });
      })([...byKey.values()]);
      return byKey.size;
    },
    /** Dagelijkse aantallen vóór `day` (YYYY-MM-DD) tot `fromDay`, oud → nieuw. */
    previousDays(coin, day, fromDay) {
      return daysBefore.all(coin, day, fromDay).map((r) => r.mentions);
    },
    /** Events vanaf `since` (publicatie) die nog niet voorbij zijn, of zonder datum. */
    upcomingEvents({ now, sinceMs = 14 * 864e5, limit = 100 } = {}) {
      return db
        .prepare(
          `SELECT * FROM events WHERE ts >= ? AND (event_at IS NULL OR event_at >= ?) ORDER BY COALESCE(event_at, ts + 99999999999) , ts DESC LIMIT ?`,
        )
        .all(now - sinceMs, now - 864e5, limit)
        .map((e) => ({ id: e.id, kind: e.kind, coin: e.coin, title: e.title, url: e.url, source: e.source, ts: e.ts, eventAt: e.event_at }));
    },
    recentPosts({ coin = null, limit = 30, includeNoise = false, since = 0 } = {}) {
      const rows = db
        .prepare(`SELECT * FROM posts WHERE ts >= ? ${includeNoise ? '' : 'AND noise IS NULL'} ORDER BY ts DESC LIMIT 500`)
        .all(since)
        .map(rowToPost);
      return (coin ? rows.filter((p) => p.coins.includes(coin)) : rows).slice(0, limit);
    },
    purgeOlderThan(ts) {
      const dayLimit = new Date(ts - 76 * 864e5).toISOString().slice(0, 10); // dagcijfers 90 dagen i.p.v. 14
      return (
        db.prepare('DELETE FROM posts WHERE ts < ?').run(ts).changes +
        db.prepare('DELETE FROM events WHERE ts < ?').run(ts - 60 * 864e5).changes +
        db.prepare('DELETE FROM mentions_daily WHERE day < ?').run(dayLimit).changes
      );
    },
  };
}
