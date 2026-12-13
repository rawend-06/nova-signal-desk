// Watchlist met prijsalarmen (fase 11, punt 3): munten volgen die je niet hebt.
// Prijsalarmen gaan één keer af (daarna opnieuw aan te zetten); een signaalalarm bij elke wissel van advies.
import { currentPrice } from '../portfolio/price.js';
import { money } from '../explain/why.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_ALERTS = 100;
const FOOTER = 'Geen financieel advies. Jij beslist.';
const nl = (v) => v.toLocaleString('nl-BE', { maximumFractionDigits: 2 });
const sym = (c) => (c === 'EUR' ? '€' : '$');

export class WatchError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function describeAlert(a) {
  if (a.type === 'signal') return `${a.coin}: het advies verandert`;
  if (a.type === 'change') return `${a.coin}: ${nl(a.value)}% hoger of lager dan bij het instellen`;
  return `${a.coin}: koers ${a.type === 'above' ? 'boven' : 'onder'} ${sym(a.currency)} ${money(a.value)}`;
}

export function createWatch({ repo, coins, signalsRepo, candlesRepo, marketRepo, config, currency, notifier, limits = null, log }) {
  const bySymbol = new Map(coins.map((c) => [c.symbol, c]));
  const maxAgeHours = config.scoring.portfolio.priceMaxAgeHours;
  const priceOf = (coin, now) => currentPrice({ coin, snapshots: marketRepo.latestSnapshots(), candlesRepo, maxAgeHours, now });
  const rate = () => marketRepo.latestEurRate()?.eurPerUsd ?? null;
  const toUsd = (value, cur) => (cur === 'USD' ? value : rate() > 0 ? value / rate() : null);
  const latestSignal = (coin) => signalsRepo.history(coin, 1)[0] ?? null;

  function known(coin) {
    if (!bySymbol.has(coin)) throw new WatchError(`Onbekende munt ${coin}: voeg ze eerst toe in config/coins.yaml.`);
  }

  function add(coin, now = Date.now()) {
    known(coin);
    repo.add(coin, latestSignal(coin)?.advice ?? null, now);
  }

  const remove = (coin) => {
    if (!repo.remove(coin)) throw new WatchError('Deze munt staat niet op je watchlist.', 404);
  };

  /** Controleert of het alarm zinvol is en geeft de regel die opgeslagen zou worden. */
  function prepare({ coin, type, value = null, currency: cur = null }, now = Date.now()) {
    known(coin);
    if (type === 'signal') return { coin, type, value: null, currency: null, baseUsd: null };
    if (!(value > 0)) throw new WatchError('Vul een getal groter dan 0 in.');
    const price = priceOf(coin, now);
    if (type === 'change') {
      if (price.stale) throw new WatchError('Er is nu geen actuele koers om vanaf te meten. Probeer later opnieuw.', 503);
      return { coin, type, value, currency: null, baseUsd: price.usd };
    }
    if (cur === 'EUR' && !(rate() > 0)) throw new WatchError('Er is nog geen wisselkoers: stel de prijs in dollar in.', 503);
    if (!price.stale) {
      const current = cur === 'EUR' ? price.usd * rate() : price.usd;
      // Een alarm dat meteen al afgaat, is bijna zeker een vergissing.
      if (type === 'above' && value <= current) throw new WatchError(`De koers is al hoger (nu ${sym(cur)} ${money(current)}). Kies een hogere prijs.`);
      if (type === 'below' && value >= current) throw new WatchError(`De koers is al lager (nu ${sym(cur)} ${money(current)}). Kies een lagere prijs.`);
    }
    return { coin, type, value, currency: cur, baseUsd: null };
  }

  function addAlert(input, { source = 'app', now = Date.now() } = {}) {
    const alert = prepare(input, now);
    if (repo.alerts().length >= MAX_ALERTS) throw new WatchError(`Maximaal ${MAX_ALERTS} alarmen. Verwijder er eerst enkele.`);
    add(alert.coin, now);
    return repo.addAlert({ ...alert, source, createdAt: now });
  }

  const removeAlert = (id) => {
    if (!repo.deleteAlert(id)) throw new WatchError('Onbekend alarm.', 404);
  };

  function rearm(id, now = Date.now()) {
    const a = repo.alerts().find((x) => x.id === id);
    if (!a) throw new WatchError('Onbekend alarm.', 404);
    const fresh = prepare(a, now);
    repo.rearm(id, fresh.baseUsd, now);
  }

  /** Is dit prijsalarm geraakt? Ook korte uitschieters (uurcandles) sinds het instellen tellen. */
  function hit(a, price, now) {
    if (price.stale) return null;
    const candles = candlesRepo.range(a.coin, '1h', Math.max(a.createdAt, now - 14 * DAY), now).filter((c) => c.time >= a.createdAt);
    const high = Math.max(price.usd, ...candles.map((c) => c.high));
    const low = Math.min(price.usd, ...candles.map((c) => c.low));
    if (a.type === 'change') {
      if (!(a.baseUsd > 0)) return null;
      const up = ((high - a.baseUsd) / a.baseUsd) * 100;
      const down = ((a.baseUsd - low) / a.baseUsd) * 100;
      return up >= a.value ? { moved: up } : down >= a.value ? { moved: -down } : null;
    }
    const level = toUsd(a.value, a.currency);
    if (level == null) return null;
    return (a.type === 'above' ? high >= level : low <= level) ? {} : null;
  }

  async function run(now = Date.now()) {
    const out = { checked: 0, notified: 0 };
    const view = currency.view();
    const listed = new Map(repo.list().map((w) => [w.coin, w]));
    for (const a of repo.alerts()) {
      if (a.type === 'signal' || a.triggeredAt) continue;
      out.checked++;
      const price = priceOf(a.coin, now);
      const h = hit(a, price, now);
      if (!h) continue;
      const moved = h.moved == null ? '' : ` (${h.moved > 0 ? '+' : ''}${nl(h.moved)}%)`;
      const r = await notifier.notify({
        kind: 'watch_price',
        key: `alert:${a.id}:${a.createdAt}`,
        text: `🔔 ${describeAlert(a)}${moved}\nDe koers is nu ${view.price(price.usd)}.\nDit alarm gaat niet opnieuw af; je kunt het op de watchlist weer aanzetten.\n\n${FOOTER}`,
      });
      if (r === 'failed') continue; // volgende keer opnieuw
      repo.trigger(a.id, now);
      out.notified++;
    }

    // Signaalwissels: vergelijken met het advies van de vorige controle.
    const paused = !!limits?.active(now);
    for (const w of listed.values()) {
      const s = latestSignal(w.coin);
      if (!s || s.advice === w.lastAdvice) continue;
      const wanted = w.lastAdvice != null && repo.alerts().some((a) => a.coin === w.coin && a.type === 'signal');
      // Tijdens een verlieslimiet-pauze geen koopsignalen melden.
      if (wanted && !(paused && s.advice === 'KOPEN OVERWEGEN')) {
        const r = await notifier.notify({
          kind: 'watch_signal',
          key: `watch:${w.coin}:${s.ts}`,
          text: `🔔 ${w.coin}: het advies ging van ${w.lastAdvice} naar ${s.advice}\n${(s.why ?? []).slice(0, 2).join(' ')}\n\n${FOOTER}`,
        });
        if (r === 'failed') continue;
        out.notified++;
      }
      repo.setAdvice(w.coin, s.advice);
    }
    return out;
  }

  function overview(now = Date.now()) {
    const alerts = repo.alerts();
    const snapshots = new Map(marketRepo.latestSnapshots().map((m) => [m.coin, m]));
    const pause = limits?.active(now);
    return {
      items: repo.list().map((w) => {
        const price = priceOf(w.coin, now);
        const s = latestSignal(w.coin);
        const shown = s && pause ? limits.mask(s, pause) : s;
        return {
          coin: w.coin,
          name: bySymbol.get(w.coin)?.name ?? w.coin,
          meme: !!bySymbol.get(w.coin)?.meme,
          addedAt: w.addedAt,
          priceUsd: price.usd,
          priceStale: price.stale,
          change24hPct: snapshots.get(w.coin)?.change24hPct ?? null,
          advice: shown?.advice ?? null,
          alerts: alerts.filter((a) => a.coin === w.coin).map((a) => ({ ...a, text: describeAlert(a) })),
        };
      }),
      coins: coins.map((c) => ({ symbol: c.symbol, name: c.name })),
    };
  }

  const safeRun = (now) =>
    run(now).catch((err) => {
      log?.error('Watchlist controleren mislukt', { err });
      throw err;
    });

  return { add, remove, prepare, addAlert, removeAlert, rearm, run: safeRun, overview };
}
