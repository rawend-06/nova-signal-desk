// Alarmen uit de chat (fase 11): "Stuur me een bericht als ETH onder 2200 zakt".
// Vaste regels in code (geen AI); wat herkend wordt, wordt eerst ter bevestiging getoond.
import { createTickerMatcher, AMBIGUOUS_TICKERS } from '../sentiment/tickers.js';
import { parseNumber } from '../../public/js/numbers.js';

const NUM = String.raw`\d+(?:[.,]\d+)*`;
const CUR = String.raw`(?:€|\$|euro|eur|usd|dollars?)`;
const ASK = /\b(stuur\w*|verwittig\w*|waarschuw\w*|meld\w*|laat (?:me )?(?:iets )?weten|seintje|alarm|bericht)\b/i;
const CONDITION = /\b(als|wanneer|zodra|bij|op)\b/i;
const BELOW = /\b(onder|beneden|lager dan)\b/i;
const ABOVE = /\b(boven|hoger dan|over de)\b/i;
const CHANGE = /\b(stij\w*|daal\w*|dalen|daalt|zak\w*|beweeg\w*|beweegt|verander\w*)\b/i;
const SIGNAL = /\b(signaal|advies)\b/i;

const currencyOf = (s) => (s == null ? null : /€|eur/i.test(s) ? 'EUR' : 'USD');

/**
 * @returns {null | { error: string, coin?: string } | { alert: {coin:string, type:'above'|'below'|'change'|'signal', value:number|null, currency:'EUR'|'USD'|null} }}
 *          null = dit bericht vraagt niet om een alarm
 */
export function parseAlert(text, coins) {
  const s = String(text ?? '').trim();
  if (!ASK.test(s) || !CONDITION.test(s)) return null;
  const match = createTickerMatcher(coins);
  const symbols = new Set(match(s));
  for (const c of coins) {
    if (!AMBIGUOUS_TICKERS.has(c.symbol) && new RegExp(`(?<![\\p{L}\\p{N}])\\$?${c.symbol}(?![\\p{L}\\p{N}])`, 'iu').test(s)) symbols.add(c.symbol);
  }
  const percent = s.match(new RegExp(`(${NUM})\\s*(?:%|procent)`, 'i'));
  const price = s.match(new RegExp(`(?:${BELOW.source}|${ABOVE.source})\\s*(?:de\\s+)?(${CUR})?\\s*(${NUM})\\s*(${CUR})?`, 'i'));
  const signal = SIGNAL.test(s) && !price;
  if (!price && !(percent && CHANGE.test(s)) && !signal) return null;
  if (!symbols.size) return { error: 'Voor welke munt? Ik kan alleen munten volgen die in config/coins.yaml staan.' };
  if (symbols.size > 1) return { error: `Geef één munt per alarm (ik zag ${[...symbols].join(' en ')}).` };
  const [coin] = symbols;
  if (signal) return { alert: { coin, type: 'signal', value: null, currency: null } };
  if (price) {
    // price: [alles, onder-woord, boven-woord, valuta ervoor, getal, valuta erna]
    const value = parseNumber(price[4]);
    if (!(value > 0)) return { error: 'Dat bedrag begrijp ik niet.', coin };
    // Zonder valuta = euro (de standaard van de app); dat staat in de bevestiging.
    return { alert: { coin, type: BELOW.test(price[0]) ? 'below' : 'above', value, currency: currencyOf(price[3] ?? price[5]) ?? 'EUR' } };
  }
  const value = parseNumber(percent[1]);
  if (!(value > 0)) return { error: 'Dat percentage begrijp ik niet.', coin };
  return { alert: { coin, type: 'change', value, currency: null } };
}
