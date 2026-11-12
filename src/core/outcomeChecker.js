// Controleert na 24 u, 72 u en 7 dagen wat de koers deed na elk signaal (fase 5).
// Draait elk half uur via de planner; idempotent (een uitkomst wordt maar één keer opgeslagen).
import { computeOutcome, HOUR } from '../accuracy/outcomes.js';

const SETTLE_MS = 30 * 60_000; // wacht tot Radar de candles rond het meetmoment kan hebben opgehaald

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export function createOutcomeChecker({ outcomesRepo, candlesRepo, config, log }) {
  const acc = config.scoring.accuracy;
  let last = null;

  function check(now = Date.now()) {
    const stats = { saved: 0, noData: 0, waiting: 0 };
    for (const hz of acc.horizons) {
      for (const sig of outcomesRepo.due(hz.hours, now - SETTLE_MS)) {
        const targetTs = sig.ts + hz.hours * HOUR;
        const candles = candlesRepo.range(sig.coin, '1h', sig.ts - 4 * HOUR, targetTs);
        const levels = sig.levels_json ? safeJson(sig.levels_json) : null;
        const o = computeOutcome({ candles, ts: sig.ts, horizonH: hz.hours, advice: sig.advice, levels });
        if (o.status === 'no_data' && now < targetTs + acc.graceHours * HOUR) {
          stats.waiting++; // misschien komen de candles nog; later opnieuw proberen
          continue;
        }
        outcomesRepo.save({
          signalId: sig.id,
          horizonH: hz.hours,
          targetTs,
          checkedTs: now,
          status: o.status,
          priceStart: o.priceStart,
          priceEnd: o.priceEnd,
          returnPct: o.returnPct,
          maxUpPct: o.maxUpPct,
          maxDownPct: o.maxDownPct,
          trade: o.trade ?? null,
          note: o.note ?? null,
        });
        if (o.status === 'ok') stats.saved++;
        else stats.noData++;
      }
    }
    last = { at: now, ...stats };
    if (stats.saved || stats.noData) log.info('Uitkomsten gecontroleerd', stats);
    return stats;
  }

  return { check, status: () => last };
}
