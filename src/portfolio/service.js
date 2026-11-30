// Mijn crypto (fase 10): transacties beheren, posities waarderen in euro, bewaken en melden.
// Alles blijft in de eigen database. De app koppelt nergens aan en voert nooit zelf iets uit.
import { buildPositions } from './ledger.js';
import { assessPosition, STATUS } from './status.js';
import { positionOptions } from './options.js';
import { createTickerMatcher } from '../sentiment/tickers.js';
import { confidenceLevel } from '../scoring/engine.js';
import { money } from '../explain/why.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FIRST_DAY = '2009-01-03'; // eerste Bitcoin-blok
const FOOTER = 'Geen financieel advies. Jij beslist.';

export class PortfolioError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const nlNum = (v, d = 2) => Number(v).toLocaleString('nl-BE', { maximumFractionDigits: d });
export const eur = (v) => (v == null ? '€ —' : `€ ${Number(v).toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const signedEur = (v) => (v == null ? '€ —' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${eur(Math.abs(v))}`);
const signedPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${nlNum(v, 1)}%`);
export const qty = (v) => Number(v).toLocaleString('nl-BE', { maximumFractionDigits: 8 });

export function createPortfolio({ repo, candlesRepo, marketRepo, signalsRepo, runsRepo, pulseRepo, sources, config, notifier, log, timezone = 'Europe/Brussels' }) {
  const cfg = config.scoring.portfolio;
  const coins = config.coins.coins;
  const bySymbol = new Map(coins.map((c) => [c.symbol, c]));
  const matcher = createTickerMatcher(coins);
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = (now = Date.now()) => dayFmt.format(now);

  // ── Koersen ──
  function priceOf(coin, snapshots, now) {
    const maxAge = cfg.priceMaxAgeHours * HOUR;
    const snap = snapshots.find((s) => s.coin === coin);
    if (snap?.price > 0 && now - snap.ts <= maxAge) return { usd: snap.price, ts: snap.ts, stale: false };
    const candle = candlesRepo.get(coin, '1h', 1)[0];
    if (candle && now - candle.time <= maxAge) return { usd: candle.close, ts: candle.time, stale: false };
    // Oude koers wel tonen (met waarschuwing), maar niet gebruiken om te bewaken.
    return snap?.price > 0 ? { usd: snap.price, ts: snap.ts, stale: true } : { usd: null, ts: null, stale: true };
  }

  /** Stop en doel van de gebruiker, omgerekend naar USD (de koersen zijn in USD). */
  function limitsUsd(settings, rate) {
    if (!settings) return null;
    const conv = (v) => (v == null ? null : settings.currency === 'USD' ? v : rate > 0 ? v / rate : null);
    return { stop: conv(settings.stop), target: conv(settings.target) };
  }

  const openPositions = () => [...buildPositions(repo.transactions()).positions.values()].filter((p) => p.quantity > 0);

  // ── Bewaking ──
  function assess(coin, now) {
    const snapshots = marketRepo.latestSnapshots();
    const price = priceOf(coin, snapshots, now);
    const rate = marketRepo.latestEurRate()?.eurPerUsd ?? null;
    const settings = repo.settings(coin);
    const pulse = runsRepo.latestCoinResults('pulse').find((r) => r.coin === coin) ?? null;
    const pulseRun = runsRepo.lastAgentRun('pulse');
    const candles1h = candlesRepo.range(coin, '1h', now - 14 * DAY, now);
    const result = assessPosition({
      coin,
      price: price.stale ? null : price.usd,
      candles1d: candlesRepo.get(coin, '1d', 300),
      candles1h,
      signals: signalsRepo.history(coin, 300),
      pulse: pulse && { score: pulse.score, ts: pulseRun?.finishedAt ?? pulseRun?.startedAt ?? null },
      pumpFlag: runsRepo.recentResults('pulse', coin, now - 3 * DAY).some((r) => r.factors?.pump_dump === 1),
      posts: pulseRepo.recentPosts({ coin, limit: 100, since: now - cfg.newsHours * HOUR }),
      mentionsCoin: (title, symbol) => matcher(title).includes(symbol),
      events: pulseRepo.upcomingEvents({ now }),
      limits: limitsUsd(settings, rate),
      cfg,
      now,
    });
    return { result, price, rate, settings, candles1h };
  }

  function statusMessage(coin, p, from, status, reasons, suggestedStop, hasStop) {
    const s = STATUS[status];
    const lines = [
      `${s.icon} ${coin}: ${s.label}${from && from !== status ? ` (was ${STATUS[from].icon} ${STATUS[from].label.split(' (')[0]})` : ''}`,
      `Jouw positie: ${qty(p.quantity)} ${coin}${p.valueEur != null ? ` · waarde ${eur(p.valueEur)} · ${signedPct(p.pnlPct)}` : ''}`,
      '',
      'Waarom:',
      ...reasons.filter((r) => r.level !== 'info').slice(0, 5).map((r) => `• ${r.text}`),
      '',
      'Wat je kunt doen (jij kiest):',
      ...positionOptions({ pnlPct: p.pnlPct, suggestedStop, hasStop }).map((o) => `• ${o.title}\n   + ${o.pro}\n   − ${o.con}`),
      '',
      FOOTER,
    ];
    return lines.join('\n');
  }

  /** Waarde en winst/verlies van één positie bij een koers. */
  function valued(position, price, rate) {
    const priceEur = price.usd != null && rate > 0 ? price.usd * rate : null;
    const valueEur = priceEur == null ? null : position.quantity * priceEur;
    const pnlEur = valueEur == null || position.costEur == null ? null : valueEur - position.costEur;
    return {
      ...position,
      priceUsd: price.usd,
      priceEur,
      priceTs: price.ts,
      priceStale: price.stale,
      valueEur,
      pnlEur,
      pnlPct: pnlEur == null || !(position.costEur > 0) ? null : (pnlEur / position.costEur) * 100,
    };
  }

  async function checkLimits(coin, p, settings, price, rate, candles1h, now) {
    const limits = limitsUsd(settings, rate);
    if (!limits || price.stale) return { stopNow: false };
    // Ook uitschieters tussen twee controles tellen (laagste/hoogste van de uurcandles sinds het instellen).
    const since = (setAt) => candles1h.filter((c) => c.time >= (setAt ?? now));
    const hits = [
      { key: 'stop', level: limits.stop, hitAt: settings.stopHitAt, extreme: Math.min(price.usd, ...since(settings.stopSetAt).map((c) => c.low)), hit: (v, l) => v <= l },
      { key: 'target', level: limits.target, hitAt: settings.targetHitAt, extreme: Math.max(price.usd, ...since(settings.targetSetAt).map((c) => c.high)), hit: (v, l) => v >= l },
    ];
    let stopNow = false;
    for (const h of hits) {
      if (h.level == null || h.hitAt || !h.hit(h.extreme, h.level)) continue;
      const stop = h.key === 'stop';
      const own = stop ? settings.stop : settings.target;
      const text = [
        stop ? `🛑 ${coin}: je stop-loss is bereikt` : `🎯 ${coin}: je doelprijs is bereikt`,
        `Ingesteld: ${money(own)} ${settings.currency}. ${stop ? 'Laagste' : 'Hoogste'} koers sinds het instellen: ${money(h.extreme)} USD, nu ${money(price.usd)} USD.`,
        `Jouw positie: ${qty(p.quantity)} ${coin}${p.valueEur != null ? ` · waarde ${eur(p.valueEur)} · ${signedPct(p.pnlPct)}` : ''}`,
        '',
        'Deze app verkoopt niets: wat je doet, beslis je zelf.',
        FOOTER,
      ].join('\n');
      const r = await notifier.notify({ kind: `position_${h.key}`, key: `position:${coin}:${h.key}:${own}`, text });
      if (r === 'failed') continue; // volgende controle opnieuw proberen
      const current = repo.settings(coin);
      if (current) repo.saveSettings({ ...current, [stop ? 'stopHitAt' : 'targetHitAt']: now });
      if (stop && price.usd <= h.level) stopNow = true;
    }
    return { stopNow };
  }

  async function checkOne(position, now) {
    const coin = position.coin;
    const { result, price, rate, settings, candles1h } = assess(coin, now);
    const p = valued(position, price, rate);
    const { stopNow } = await checkLimits(coin, p, settings, price, rate, candles1h, now);

    const prev = repo.status(coin);
    const next = result.status;
    let status = next;
    let reasons = result.reasons;
    let pendingStatus = null;
    let pendingSince = null;
    const improving = prev && prev.status !== 'onbekend' && next !== 'onbekend' && STATUS[next].rank < STATUS[prev.status].rank;
    if (improving) {
      // Pas verbeteren als het een tijdje aanhoudt, anders springt de status (en je meldingen) heen en weer.
      const start = prev.pendingStatus ? prev.pendingSince : now;
      if (now - start < cfg.improveAfterHours * HOUR) {
        status = prev.status;
        reasons = prev.reasons;
        pendingStatus = next;
        pendingSince = start;
      }
    }
    const changed = !prev || prev.status !== status;
    if (changed) repo.logStatus({ coin, ts: now, from: prev?.status ?? null, to: status, reasons, priceUsd: price.usd });

    let notified = prev?.notifiedStatus ?? null;
    let sent = false;
    if (status === 'groen') notified = 'groen';
    else if ((status === 'rood' || status === 'oranje') && status !== notified) {
      // De stop-melding hierboven zegt al dat het misgaat: niet twee berichten tegelijk.
      if (stopNow && status === 'rood') notified = status;
      else {
        const text = statusMessage(coin, p, prev?.status, status, reasons, result.suggestedStop, settings?.stop != null);
        const r = await notifier.notify({ kind: 'position_status', key: `position:${coin}:${status}`, text });
        if (r !== 'failed') {
          notified = status;
          sent = true;
        }
      }
    }
    // Is de positie intussen verwijderd, dan niets meer bewaren.
    if (!openPositions().some((x) => x.coin === coin)) return { sent };
    repo.saveStatus({ coin, status, since: changed ? now : prev.since, checkedAt: now, reasons, pendingStatus, pendingSince, notifiedStatus: notified });
    return { sent };
  }

  /** Ruimt stop/doel en status op van munten die je niet meer bezit. */
  function cleanup() {
    const open = new Set(openPositions().map((p) => p.coin));
    for (const coin of coins.map((c) => c.symbol).concat(repo.statusCoins())) {
      if (open.has(coin)) continue;
      repo.deleteStatus(coin);
      repo.deleteSettings(coin);
    }
  }

  // Nooit twee controles door elkaar (planner, na een ronde en na een wijziging): anders dubbele meldingen.
  let chain = Promise.resolve();
  function check({ now = Date.now(), coins: only = null } = {}) {
    const run = async () => {
      cleanup();
      const out = { checked: 0, notified: 0, failed: 0 };
      for (const position of openPositions()) {
        if (only && !only.includes(position.coin)) continue;
        try {
          const r = await checkOne(position, now);
          out.checked++;
          if (r.sent) out.notified++;
        } catch (err) {
          out.failed++;
          log?.error('Bewaking van een positie mislukt', { coin: position.coin, err });
        }
      }
      if (out.failed && !out.checked) throw new Error('Geen enkele positie kon gecontroleerd worden.');
      return out;
    };
    const result = chain.then(run);
    chain = result.catch(() => {});
    return result;
  }
  const recheck = (coin) => check({ coins: [coin] }).catch((err) => log?.warn('Bewaking na wijziging mislukt', { coin, err: err.message }));

  // ── Wijzigingen ──
  async function exchangeRate(date) {
    try {
      const r = await sources.fx.eurUsdOn(date);
      return { eurPerUsd: r.eurPerUsd, estimated: false };
    } catch (err) {
      log?.warn('Wisselkoers van de transactiedag niet beschikbaar', { date, err: err.message });
      const latest = marketRepo.latestEurRate();
      return latest ? { eurPerUsd: latest.eurPerUsd, estimated: true } : null;
    }
  }

  function validate(input, now) {
    if (!bySymbol.has(input.coin)) throw new PortfolioError(`Onbekende munt ${input.coin}: voeg ze eerst toe in config/coins.yaml.`);
    if (!(input.quantity > 0) || !(input.price >= 0) || !(input.fee >= 0)) throw new PortfolioError('Aantal moet groter dan 0 zijn; prijs en kosten niet negatief.');
    const d = new Date(`${input.date}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== input.date) throw new PortfolioError('Ongeldige datum.');
    if (input.date > today(now)) throw new PortfolioError('De datum ligt in de toekomst.');
    if (input.date < FIRST_DAY) throw new PortfolioError('De datum ligt vóór het bestaan van crypto.');
  }

  function ledgerError(list, coin) {
    return buildPositions(list).errors.find((e) => e.coin === coin)?.message ?? null;
  }

  async function addTransaction(raw, now = Date.now()) {
    const input = { fee: 0, note: null, source: 'app', ...raw };
    validate(input, now);
    const fx = await exchangeRate(input.date);
    if (!fx && input.currency === 'USD') throw new PortfolioError('Er is nu geen wisselkoers beschikbaar. Voer de prijs in euro in of probeer later opnieuw.', 503);
    // Controleren en opslaan zonder tussenstap, zodat twee gelijktijdige verkopen niet allebei slagen.
    const error = ledgerError([...repo.transactions(), { ...input, id: Number.MAX_SAFE_INTEGER, eurPerUsd: fx?.eurPerUsd ?? null }], input.coin);
    if (error) throw new PortfolioError(error);
    const id = repo.addTransaction({ ...input, eurPerUsd: fx?.eurPerUsd ?? null, fxEstimated: fx?.estimated ?? true });
    await recheck(input.coin);
    return repo.transaction(id);
  }

  async function removeTransaction(id) {
    const tx = repo.transaction(id);
    if (!tx) throw new PortfolioError('Onbekende transactie.', 404);
    const error = ledgerError(repo.transactions().filter((t) => t.id !== id), tx.coin);
    if (error) throw new PortfolioError(`Verwijderen kan niet: daarna klopt een verkoop niet meer. ${error}`, 409);
    repo.deleteTransaction(id);
    await recheck(tx.coin);
    return tx;
  }

  async function setLimits(coin, { stop = null, target = null, currency }, now = Date.now()) {
    if (!openPositions().some((p) => p.coin === coin)) throw new PortfolioError('Je hebt deze munt niet (meer).', 404);
    if (stop != null && target != null && stop >= target) throw new PortfolioError('De stop-loss moet lager zijn dan de doelprijs.');
    const rate = marketRepo.latestEurRate()?.eurPerUsd ?? null;
    if (currency === 'EUR' && !(rate > 0) && (stop != null || target != null))
      throw new PortfolioError('Er is nog geen wisselkoers: stel de prijzen in dollar in of probeer later opnieuw.', 503);
    const price = priceOf(coin, marketRepo.latestSnapshots(), now);
    const old = repo.settings(coin);
    const same = (key, value) => old && old.currency === currency && old[key] === value;
    if (!price.stale) {
      const current = currency === 'USD' ? price.usd : price.usd * rate;
      // Een nieuwe waarde die meteen al "bereikt" is, is bijna zeker een vergissing.
      if (stop != null && !same('stop', stop) && stop >= current) throw new PortfolioError(`De stop-loss moet onder de huidige koers liggen (${money(current)} ${currency}).`);
      if (target != null && !same('target', target) && target <= current) throw new PortfolioError(`De doelprijs moet boven de huidige koers liggen (${money(current)} ${currency}).`);
    }
    if (stop == null && target == null) repo.deleteSettings(coin);
    else
      repo.saveSettings({
        coin,
        stop,
        target,
        currency,
        stopSetAt: same('stop', stop) ? old.stopSetAt : now,
        targetSetAt: same('target', target) ? old.targetSetAt : now,
        stopHitAt: same('stop', stop) ? old.stopHitAt : null,
        targetHitAt: same('target', target) ? old.targetHitAt : null,
      });
    await recheck(coin);
    return repo.settings(coin);
  }

  // ── Weergave ──
  function positionView(position, snapshots, rate, now) {
    const coin = position.coin;
    const meta = bySymbol.get(coin);
    const p = valued(position, priceOf(coin, snapshots, now), rate);
    const s = signalsRepo.history(coin, 1)[0] ?? null;
    const status = repo.status(coin);
    const settings = repo.settings(coin);
    let suggestedStop = null;
    let missing = [];
    if (meta) {
      const r = assess(coin, now).result;
      suggestedStop = r.suggestedStop;
      missing = r.missing;
    }
    const attention = status && (status.status === 'rood' || status.status === 'oranje');
    return {
      ...p,
      name: meta?.name ?? coin,
      meme: !!meta?.meme,
      tracked: !!meta,
      signal: s && { advice: s.advice, score: s.score, confidence: s.confidence, confidenceLevel: confidenceLevel(s.confidence, config.scoring.confidenceLevels), ts: s.ts },
      status: status && { status: status.status, since: status.since, checkedAt: status.checkedAt, reasons: status.reasons, pendingStatus: status.pendingStatus },
      missing,
      options: attention ? positionOptions({ pnlPct: p.pnlPct, suggestedStop, hasStop: settings?.stop != null }) : [],
      settings,
      suggestedStop,
    };
  }

  function overview(now = Date.now()) {
    const { positions } = buildPositions(repo.transactions());
    const snapshots = marketRepo.latestSnapshots();
    const fx = marketRepo.latestEurRate();
    const rate = fx?.eurPerUsd ?? null;
    const open = [...positions.values()].filter((p) => p.quantity > 0).map((p) => ({ ...positionView(p, snapshots, rate, now), history: repo.statusLog(p.coin, 8) }));
    open.sort((a, b) => (STATUS[b.status?.status]?.rank ?? -1) - (STATUS[a.status?.status]?.rank ?? -1) || (b.valueEur ?? 0) - (a.valueEur ?? 0));
    // Totalen enkel over posities die we kunnen waarderen; de rest wordt genoemd.
    const priced = open.filter((p) => p.valueEur != null && p.costEur != null);
    const sum = (list, key) => list.reduce((s, p) => s + p[key], 0);
    const costEur = sum(priced, 'costEur');
    const realized = [...positions.values()].filter((p) => p.realizedEur != null).reduce((s, p) => s + p.realizedEur, 0);
    return {
      positions: open,
      totals: {
        valueEur: priced.length ? sum(priced, 'valueEur') : open.length ? null : 0,
        costEur: priced.length ? costEur : open.length ? null : 0,
        pnlEur: priced.length ? sum(priced, 'pnlEur') : open.length ? null : 0,
        pnlPct: priced.length && costEur > 0 ? (sum(priced, 'pnlEur') / costEur) * 100 : null,
        realizedEur: realized,
        unpriced: open.filter((p) => !priced.includes(p)).map((p) => p.coin),
      },
      closed: [...positions.values()].filter((p) => p.quantity === 0).map((p) => ({ coin: p.coin, realizedEur: p.realizedEur })),
      transactions: repo.transactions().sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
      coins: coins.map((c) => ({ symbol: c.symbol, name: c.name })),
      fx: fx && { eurPerUsd: fx.eurPerUsd, ts: fx.ts },
      today: today(now),
    };
  }

  /** Eén open positie (muntpagina), of null. */
  function position(coin, now = Date.now()) {
    const p = openPositions().find((x) => x.coin === coin);
    return p ? positionView(p, marketRepo.latestSnapshots(), marketRepo.latestEurRate()?.eurPerUsd ?? null, now) : null;
  }

  /** Regels voor de dagelijkse samenvatting (leeg zonder posities). */
  function summaryLines(now = Date.now()) {
    const o = overview(now);
    if (!o.positions.length) return [];
    const t = o.totals;
    const lines = [`💼 Mijn crypto: ${t.valueEur == null ? 'waarde onbekend' : `waarde ${eur(t.valueEur)}, winst/verlies ${signedEur(t.pnlEur)} (${signedPct(t.pnlPct)})`}`];
    for (const p of o.positions) {
      const st = STATUS[p.status?.status ?? 'onbekend'];
      lines.push(`${st.icon} ${p.coin}: ${p.valueEur == null ? 'geen koers' : `${eur(p.valueEur)} (${signedPct(p.pnlPct)})`}`);
      const why = p.status?.reasons.find((r) => r.level !== 'info');
      if (why && p.status.status !== 'groen') lines.push(`   ${why.text}`);
    }
    if (t.unpriced.length) lines.push(`Zonder actuele koers (niet in het totaal): ${t.unpriced.join(', ')}.`);
    return lines;
  }

  /** Compacte gegevens voor de chat. */
  function chatData(now = Date.now()) {
    const o = overview(now);
    if (!o.positions.length) return { opmerking: 'Er staan geen posities in "Mijn crypto".' };
    const r = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
    return {
      totaal: { waardeEur: r(o.totals.valueEur), winstVerliesEur: r(o.totals.pnlEur), winstVerliesPct: r(o.totals.pnlPct, 1), gerealiseerdEur: r(o.totals.realizedEur) },
      posities: o.positions.map((p) => ({
        munt: p.coin,
        aantal: p.quantity,
        gemiddeldeAankoopprijsEur: r(p.avgPriceEur, 6),
        waardeEur: r(p.valueEur),
        winstVerliesEur: r(p.pnlEur),
        winstVerliesPct: r(p.pnlPct, 1),
        status: p.status ? STATUS[p.status.status].label : 'nog niet gecontroleerd',
        redenen: (p.status?.reasons ?? []).filter((x) => x.code !== 'nieuws').slice(0, 4).map((x) => x.text), // nieuwskoppen niet naar het model
        advies: p.signal?.advice ?? 'geen signaal',
      })),
    };
  }

  return { check, addTransaction, removeTransaction, setLimits, overview, position, summaryLines, chatData, today };
}
