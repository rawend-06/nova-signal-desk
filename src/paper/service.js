// Nepgeld-modus (fase 14, punt 1). Twee virtuele rekeningen:
//  - 'auto'  volgt de signalen: koopt bij KOPEN OVERWEGEN, verkoopt bij de stop-loss, bij een dagslot onder het
//            invalidatieniveau of bij VERMIJDEN
//  - 'oefen' is voor je eigen nep-trades
// Elke order rekent met kosten en slippage, en het resultaat staat naast "gewoon BTC kopen en houden".
import { currentPrice } from '../portfolio/price.js';
import { ADVICE } from '../scoring/engine.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const ACCOUNTS = ['auto', 'oefen'];
const MODE_KEY = 'app_mode';
const START_KEY = 'paper_start';

export class PaperError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Open posities uit de lijst van nep-trades (gemiddelde kostprijs). */
export function openPositions(trades) {
  const positions = new Map();
  for (const t of trades) {
    if (t.type === 'buy') {
      const p = positions.get(t.coin) ?? { coin: t.coin, quantity: 0, costEur: 0, openedAt: t.ts, stopUsd: null, signalId: null };
      p.quantity += t.quantity;
      p.costEur += t.valueEur;
      p.stopUsd = t.stopUsd ?? p.stopUsd;
      p.signalId = t.signalId ?? p.signalId;
      positions.set(t.coin, p);
    } else {
      const p = positions.get(t.coin);
      if (!p) continue;
      const share = Math.min(1, t.quantity / p.quantity);
      p.costEur *= 1 - share;
      p.quantity -= t.quantity;
      if (p.quantity <= t.quantity * 1e-9) positions.delete(t.coin);
    }
  }
  return positions;
}

/** Grootste daling vanaf een eerdere top, in %. */
export function maxDrawdownPct(values) {
  let top = 0;
  let worst = 0;
  for (const v of values) {
    top = Math.max(top, v);
    if (top > 0) worst = Math.max(worst, ((top - v) / top) * 100);
  }
  return worst;
}

export function createPaper({ repo, settings, candlesRepo, marketRepo, signalsRepo, config, log, timezone = 'Europe/Brussels' }) {
  const cfg = config.scoring.paper;
  const maxAgeHours = config.scoring.portfolio.priceMaxAgeHours;
  const coins = config.coins.coins;
  const known = new Set(coins.map((c) => c.symbol));
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const slip = cfg.slippagePct / 100;
  const fee = cfg.feePct / 100;

  const market = () => ({ snapshots: marketRepo.latestSnapshots(), rate: marketRepo.latestEurRate()?.eurPerUsd ?? null });
  const priceOf = (coin, m, now) => currentPrice({ coin, snapshots: m.snapshots, candlesRepo, maxAgeHours, now });

  function btcEur(m, now) {
    const p = priceOf('BTC', m, now);
    return !p.stale && m.rate > 0 ? p.usd * m.rate : null;
  }

  function account(id, m, now) {
    let a = repo.account(id);
    if (!a) {
      repo.createAccount({ id, startEur: settings.get(START_KEY, cfg.startEur), startedAt: now, btcStartEur: btcEur(m, now) });
      a = repo.account(id);
    } else if (a.btcStartEur == null && !repo.trades(id).length) {
      const btc = btcEur(m, now);
      if (btc != null) {
        repo.setBtcStart(id, btc);
        a = repo.account(id);
      }
    }
    return a;
  }

  /** Waarde van een rekening; een munt zonder koers telt mee aan haar kostprijs en wordt genoemd. */
  function value(id, m, now) {
    const a = account(id, m, now);
    const unpriced = [];
    const positions = [...openPositions(repo.trades(id)).values()].map((p) => {
      const price = priceOf(p.coin, m, now);
      const valueEur = price.usd != null && m.rate > 0 ? p.quantity * price.usd * m.rate : null;
      if (valueEur == null) unpriced.push(p.coin);
      const pnlEur = valueEur == null ? null : valueEur - p.costEur;
      return { ...p, priceUsd: price.usd, priceStale: price.stale, valueEur, pnlEur, pnlPct: pnlEur == null ? null : (pnlEur / p.costEur) * 100 };
    });
    const total = a.cashEur + positions.reduce((s, p) => s + (p.valueEur ?? p.costEur), 0);
    return { account: a, positions, total, unpriced };
  }

  const btcHold = (a, m, now) => {
    const btc = btcEur(m, now);
    return a.btcStartEur > 0 && btc != null ? ((a.startEur * (1 - fee)) / (1 + slip) / a.btcStartEur) * btc : null;
  };

  // ── Orders ──
  function buy(a, { coin, budgetEur, priceUsd, rate, reason, signalId = null, stopUsd = null, now }) {
    const feeEur = budgetEur * fee;
    const fill = priceUsd * (1 + slip);
    const quantity = (budgetEur - feeEur) / (fill * rate);
    repo.addTrade({ account: a.id, coin, type: 'buy', quantity, priceUsd: fill, eurPerUsd: rate, valueEur: budgetEur, feeEur, reason, signalId, stopUsd, ts: now }, a.cashEur - budgetEur);
  }

  function sell(a, position, { share = 1, priceUsd, rate, reason, now }) {
    const quantity = position.quantity * share;
    const fill = priceUsd * (1 - slip);
    const gross = quantity * fill * rate;
    const feeEur = gross * fee;
    const proceeds = gross - feeEur;
    repo.addTrade(
      { account: a.id, coin: position.coin, type: 'sell', quantity, priceUsd: fill, eurPerUsd: rate, valueEur: proceeds, feeEur, pnlEur: proceeds - position.costEur * share, reason, ts: now },
      a.cashEur + proceeds,
    );
  }

  // ── De signalen volgen ──
  function exitOf(position, m, now) {
    const coin = position.coin;
    const price = priceOf(coin, m, now);
    if (position.stopUsd != null) {
      // Ook een uitschieter tussen twee controles telt; bij een gat onder de stop is de openingskoers de prijs.
      // Enkel candles die ná de aankoop begonnen: eerdere koersen heeft de positie niet meegemaakt.
      const hit = candlesRepo.range(coin, '1h', position.openedAt, now).find((c) => c.time >= position.openedAt && c.low <= position.stopUsd);
      if (hit) return { priceUsd: Math.min(position.stopUsd, hit.open), reason: 'stop' };
      if (!price.stale && price.usd <= position.stopUsd) return { priceUsd: price.usd, reason: 'stop' };
    }
    if (price.stale) return null;
    const history = signalsRepo.history(coin, 300); // nieuw → oud
    const latest = history[0];
    if (latest && latest.ts > position.openedAt && latest.advice === ADVICE.AVOID) return { priceUsd: price.usd, reason: 'vermijden' };
    const closed = candlesRepo.get(coin, '1d', 30).filter((c) => c.time + DAY > position.openedAt && c.time + DAY <= now);
    for (const c of closed) {
      // Het niveau van het laatste koopsignaal dat vóór dat slot gegeven was.
      const level = history.find((s) => s.ts < c.time + DAY && s.advice === ADVICE.BUY)?.levels?.invalidationBelow;
      if (level != null && c.close < level) return { priceUsd: price.usd, reason: 'invalidatie' };
    }
    return null;
  }

  /** Na een verkoop pas opnieuw kopen als het advies intussen iets anders was dan KOPEN OVERWEGEN. */
  function mayRebuy(coin, trades) {
    const last = trades.findLast((t) => t.coin === coin && t.type === 'sell');
    return !last || signalsRepo.history(coin, 300).some((s) => s.ts > last.ts && s.advice !== ADVICE.BUY);
  }

  /** Eén controle van de automatische rekening: eerst verkopen, dan kopen. */
  function run({ now = Date.now() } = {}) {
    const m = market();
    const out = { bought: 0, sold: 0 };
    account('auto', m, now);
    if (!(m.rate > 0)) return out;

    for (const position of openPositions(repo.trades('auto')).values()) {
      const exit = exitOf(position, m, now);
      if (!exit) continue;
      sell(repo.account('auto'), position, { ...exit, rate: m.rate, now });
      out.sold++;
    }

    const runId = signalsRepo.latestRunId();
    const signals = runId == null ? [] : signalsRepo.forRun(runId);
    const fresh = signals.filter((s) => s.advice === ADVICE.BUY && known.has(s.coin) && now - s.ts <= maxAgeHours * HOUR).sort((x, y) => y.score - x.score);
    for (const s of fresh) {
      const state = value('auto', m, now);
      if (state.positions.length >= cfg.maxPositions) break;
      if (state.positions.some((p) => p.coin === s.coin) || !mayRebuy(s.coin, repo.trades('auto'))) continue;
      const price = priceOf(s.coin, m, now);
      if (price.stale) continue;
      const stopUsd = s.levels?.stop ?? null;
      if (stopUsd != null && price.usd <= stopUsd) continue; // al onder de stop: niet kopen
      const budgetEur = Math.min(state.account.cashEur, state.total * (cfg.positionPct / 100));
      if (budgetEur < cfg.minTradeEur) break;
      buy(state.account, { coin: s.coin, budgetEur, priceUsd: price.usd, rate: m.rate, reason: 'signaal', signalId: s.id, stopUsd, now });
      out.bought++;
    }

    for (const id of ACCOUNTS) {
      if (!repo.account(id)) continue;
      const state = value(id, m, now);
      repo.saveEquity(id, dayFmt.format(now), state.total, btcHold(state.account, m, now));
    }
    if (out.bought || out.sold) log?.info('Nepgeld: orders uitgevoerd', out);
    return out;
  }

  // ── Zelf oefenen ──
  function manualTrade({ coin, type, amountEur = null, sharePct = 100 }, now = Date.now()) {
    if (!known.has(coin)) throw new PaperError(`Onbekende munt ${coin}.`);
    const m = market();
    const price = priceOf(coin, m, now);
    if (price.stale || !(m.rate > 0)) throw new PaperError('Er is nu geen actuele koers voor deze munt: probeer het na de volgende Radar-ronde.', 503);
    const a = account('oefen', m, now);
    if (type === 'buy') {
      if (!(amountEur >= cfg.minTradeEur)) throw new PaperError(`Koop minstens voor € ${cfg.minTradeEur}.`);
      if (amountEur > a.cashEur + 0.005) throw new PaperError(`Je hebt nog € ${a.cashEur.toFixed(2).replace('.', ',')} nepgeld in kas.`);
      buy(a, { coin, budgetEur: Math.min(amountEur, a.cashEur), priceUsd: price.usd, rate: m.rate, reason: 'zelf', now });
    } else {
      const position = openPositions(repo.trades('oefen')).get(coin);
      if (!position) throw new PaperError(`Je hebt geen ${coin} op je oefenrekening.`);
      if (!(sharePct > 0 && sharePct <= 100)) throw new PaperError('Kies een percentage tussen 1 en 100.');
      sell(a, position, { share: sharePct / 100, priceUsd: price.usd, rate: m.rate, reason: 'zelf', now });
    }
  }

  function reset(id, startEur = null, now = Date.now()) {
    if (!ACCOUNTS.includes(id)) throw new PaperError('Onbekende rekening.', 404);
    if (startEur != null) settings.set(START_KEY, startEur);
    repo.reset(id);
    account(id, market(), now);
  }

  // ── Weergave ──
  function verdict({ days, closed, returnPct, btcReturnPct }) {
    const need = [];
    if (days < cfg.goodAfterDays) need.push(`nog ${Math.ceil(cfg.goodAfterDays - days)} dagen`);
    if (closed < cfg.minTrades) need.push(`nog ${cfg.minTrades - closed} afgesloten trades`);
    if (need.length) return { ready: false, text: `Nog te vroeg om te oordelen (${need.join(' en ')}). Begin nog niet met echt geld.` };
    if (returnPct <= 0) return { ready: false, text: 'Het nepgeld-portfolio staat niet op winst. Begin niet met echt geld.' };
    if (btcReturnPct == null) return { ready: false, text: 'De vergelijking met BTC ontbreekt nog, dus er is geen oordeel.' };
    if (returnPct <= btcReturnPct) return { ready: false, text: 'Gewoon BTC kopen en houden deed het beter. Wacht nog met echt geld.' };
    return { ready: true, text: `Over ${Math.floor(days)} dagen deed het nepgeld-portfolio het beter dan BTC houden. Dat is geen garantie voor de toekomst.` };
  }

  function summary(id, m, now) {
    const { account: a, positions, total, unpriced } = value(id, m, now);
    const trades = repo.trades(id);
    const sells = trades.filter((t) => t.type === 'sell');
    const hold = btcHold(a, m, now);
    const days = (now - a.startedAt) / DAY;
    const returnPct = (total / a.startEur - 1) * 100;
    const btcReturnPct = hold == null ? null : (hold / a.startEur - 1) * 100;
    return {
      id,
      startEur: a.startEur,
      cashEur: a.cashEur,
      startedAt: a.startedAt,
      days,
      totalEur: total,
      returnPct,
      btcHoldEur: hold,
      btcReturnPct,
      maxDrawdownPct: maxDrawdownPct([a.startEur, ...repo.equity(id).map((e) => e.valueEur), total]),
      closedTrades: sells.length,
      wins: sells.filter((t) => t.pnlEur > 0).length,
      feesEur: trades.reduce((s, t) => s + t.feeEur, 0),
      positions,
      unpriced,
      trades: trades.slice(-30).reverse(),
      ...(id === 'auto' ? { verdict: verdict({ days, closed: sells.length, returnPct, btcReturnPct }) } : {}),
    };
  }

  const mode = () => settings.get(MODE_KEY, { mode: 'nepgeld' }).mode;
  const setMode = (value) => settings.set(MODE_KEY, { mode: value, changedAt: Date.now() });

  function overview(now = Date.now()) {
    const m = market();
    return {
      mode: mode(),
      auto: summary('auto', m, now),
      oefen: summary('oefen', m, now),
      coins: coins.map((c) => ({ symbol: c.symbol, name: c.name })),
      costs: { feePct: cfg.feePct, slippagePct: cfg.slippagePct },
      rules: { positionPct: cfg.positionPct, maxPositions: cfg.maxPositions, goodAfterDays: cfg.goodAfterDays, minTrades: cfg.minTrades, minTradeEur: cfg.minTradeEur },
    };
  }

  /** Eén regel voor de dagelijkse samenvatting. */
  function summaryLine(now = Date.now()) {
    if (mode() !== 'nepgeld') return null;
    const s = summary('auto', market(), now);
    const pct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%`);
    return `🧪 Nepgeld: € ${s.totalEur.toLocaleString('nl-BE', { maximumFractionDigits: 2 })} (${pct(s.returnPct)}; BTC houden ${pct(s.btcReturnPct)}).`;
  }

  return { run, manualTrade, reset, overview, summaryLine, mode, setMode };
}
