// Uitkomst van één signaal berekenen uit 1u-candles (pure functie, geen database).
//
// Alle koersen komen uit dezelfde bron (de 1u-candles in `candles`), zodat begin- en eindkoers
// vergelijkbaar zijn: we nemen het slot van de laatst *gesloten* candle op het signaalmoment
// en op het meetmoment. Dat is ook wat op het moment zelf al bekend was (geen vooruitkijken).
export const HOUR = 3_600_000;
const MAX_GAP = 2 * HOUR; // de gebruikte candle mag max. 2 u vóór het gevraagde moment gesloten zijn
const MIN_COVERAGE = 0.5; // minstens de helft van de verwachte candles in het venster

const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/** De laatste candle die op `t` al gesloten was (en niet te lang geleden), of null. */
function lastClosedAt(candles, t) {
  let found = null;
  for (const c of candles) {
    if (c.time + HOUR <= t) found = c;
    else break; // candles zijn oud → nieuw
  }
  return found && t - (found.time + HOUR) <= MAX_GAP ? found : null;
}

/**
 * @param {object} p
 * @param {{time:number, high:number, low:number, close:number}[]} p.candles  1u-candles, oud → nieuw
 * @param {number} p.ts         moment van het signaal (ms)
 * @param {number} p.horizonH   uren tot het meetmoment
 * @param {string} p.advice
 * @param {{stop?:number, targets?:number[]}|null} p.levels
 * @returns {{status:'ok'|'no_data', note?:string, priceStart?:number, priceEnd?:number, returnPct?:number,
 *            maxUpPct?:number, maxDownPct?:number, trade?:'target'|'stop'|'none'|null}}
 */
export function computeOutcome({ candles, ts, horizonH, advice, levels }) {
  const targetTs = ts + horizonH * HOUR;
  const start = lastClosedAt(candles, ts);
  if (!start) return { status: 'no_data', note: 'Geen candle rond het signaalmoment.' };
  const end = lastClosedAt(candles, targetTs);
  if (!end || end.time <= start.time) return { status: 'no_data', note: 'Geen candle rond het meetmoment.' };

  const window = candles.filter((c) => c.time > start.time && c.time + HOUR <= targetTs);
  const expected = Math.max(1, Math.round((end.time - start.time) / HOUR));
  if (window.length < expected * MIN_COVERAGE)
    return { status: 'no_data', note: `Te veel ontbrekende candles (${window.length}/${expected}).` };

  const p0 = start.close;
  const maxHigh = Math.max(...window.map((c) => c.high));
  const minLow = Math.min(...window.map((c) => c.low));

  // Stop of eerste doel eerst geraakt? Bij beide in dezelfde candle nemen we voorzichtig de stop.
  let trade = null;
  if (advice === 'KOPEN OVERWEGEN' && levels?.stop > 0 && levels?.targets?.[0] > 0) {
    trade = 'none';
    for (const c of window) {
      if (c.low <= levels.stop) {
        trade = 'stop';
        break;
      }
      if (c.high >= levels.targets[0]) {
        trade = 'target';
        break;
      }
    }
  }

  return {
    status: 'ok',
    priceStart: p0,
    priceEnd: end.close,
    returnPct: round(((end.close - p0) / p0) * 100),
    maxUpPct: round(((maxHigh - p0) / p0) * 100),
    maxDownPct: round(((minLow - p0) / p0) * 100),
    trade,
  };
}
