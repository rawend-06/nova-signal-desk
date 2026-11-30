// Herkent in een chatbericht een aankoop of verkoop, bv. "Ik heb 0,5 SOL gekocht aan 180 dollar".
// Vaste regels in code (geen AI): geld­bedragen mogen niet geraden worden. Wat herkend wordt, wordt eerst
// ter bevestiging getoond; er wordt nooit iets opgeslagen zonder klik van de gebruiker.
import { createTickerMatcher, AMBIGUOUS_TICKERS } from '../sentiment/tickers.js';
import { parseNumber } from '../../public/js/numbers.js';

const NUM = String.raw`\d+(?:[.,]\d+)*`;
const CUR = String.raw`(?:€|\$|euro(?:'s|s)?|eur|usdt|usd|dollars?)`;
const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const VERB = /\b(gekocht|bijgekocht|kocht|verkocht)\b/i;
// Vragen, plannen, veronderstellingen en ontkenningen zijn geen transactie.
const NOT_A_FACT = /\?\s*$|\b(stel|als|zou|zal|moet|wil|ga|gaat|kan|mag|had|niet|geen|wanneer|waarom|hoeveel|welke|wat)\b/i;

const currencyOf = (s) => (s == null ? null : /€|eur/i.test(s) ? 'EUR' : 'USD');
const iso = (y, m, d) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
};
const shift = (today, days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

/** Datum uit de tekst halen; zonder datum = vandaag. Geeft ook de tekst zonder de datum terug. */
function takeDate(text, today) {
  const year = Number(today.slice(0, 4));
  const cut = (m) => `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
  // Een datum zonder jaar die in de toekomst ligt, bedoelt vorig jaar.
  const guess = (d, mo, y) => {
    if (y != null) return iso(y < 100 ? 2000 + y : y, mo, d);
    const c = iso(year, mo, d);
    return c && c > today ? iso(year - 1, mo, d) : c;
  };
  let m;
  if ((m = text.match(/\b(?:op\s+)?(\d{4})-(\d{2})-(\d{2})\b/i))) return { date: iso(+m[1], +m[2], +m[3]), rest: cut(m) };
  if ((m = text.match(/\bop\s+(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?\b/i)) || (m = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})\b/)))
    return { date: guess(+m[1], +m[2], m[3] ? +m[3] : null), rest: cut(m) };
  if ((m = text.match(new RegExp(`\\b(?:op\\s+)?(\\d{1,2})\\s+(${MONTHS.join('|')})(?:\\s+(\\d{4}))?\\b`, 'i'))))
    return { date: guess(+m[1], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[3] ? +m[3] : null), rest: cut(m) };
  if ((m = text.match(/\beergisteren\b/i))) return { date: shift(today, -2), rest: cut(m) };
  if ((m = text.match(/\bgisteren\b/i))) return { date: shift(today, -1), rest: cut(m) };
  return { date: today, rest: text };
}

function takeFee(text) {
  const re = [
    new RegExp(`\\b(?:met\\s+)?(?:kosten|fee)(?:\\s+van)?\\s*:?\\s*(${CUR})?\\s*(${NUM})\\s*(${CUR})?`, 'i'),
    new RegExp(`\\b(?:met\\s+|en\\s+)?(${CUR})?\\s*(${NUM})\\s*(${CUR})?\\s*(?:kosten|fee)\\b`, 'i'),
  ];
  for (const r of re) {
    const m = text.match(r);
    if (m) return { fee: parseNumber(m[2]), feeCurrency: currencyOf(m[1] ?? m[3]), rest: `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}` };
  }
  return { fee: 0, feeCurrency: null, rest: text };
}

/** Prijs: "aan/à/@/tegen X" = per stuk; "voor X" = totaal, tenzij er "per stuk" bij staat. */
function takePrice(text) {
  const per = String.raw`(?:\s*(per stuk|per munt|per coin|elk|\/stuk))`;
  const lead = String.raw`(?<![\p{L}])(aan|à|@|tegen|voor|prijs|koers)(?![\p{L}])\s*(?:een\s+)?(?:(?:prijs|koers)\s+)?(?:van\s+)?:?\s*`;
  let m = text.match(new RegExp(`${lead}(${CUR})?\\s*(${NUM})(?:\\s*(${CUR}))?${per}?`, 'iu'));
  let word, cur, num, unitMark;
  if (m) [, word, , num, , unitMark] = m, (cur = m[2] ?? m[4]);
  else {
    m = text.match(new RegExp(`(${CUR})?\\s*(${NUM})\\s*(${CUR})?${per}`, 'iu'));
    if (!m) return null;
    [word, cur, num, unitMark] = ['aan', m[1] ?? m[3], m[2], m[4]];
  }
  const rest = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
  return { value: parseNumber(num), currency: currencyOf(cur), total: word.toLowerCase() === 'voor' && !unitMark, rest };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * @param {string} text
 * @param {{symbol:string, name:string}[]} coins
 * @param {string} today  JJJJ-MM-DD in de tijdzone van de app
 * @returns {null | { error: string, coin?: string } | { tx: {coin:string, type:'buy'|'sell', quantity:number, price:number, currency:'EUR'|'USD', fee:number, date:string}, total:number }}
 *          null = dit bericht is geen aankoop of verkoop
 */
export function parseTransaction(text, coins, today) {
  const s = String(text ?? '').trim();
  const verb = s.match(VERB);
  if (!verb || NOT_A_FACT.test(s) || !(/\bik\b/i.test(s) || /^(ge|bijge|ver)kocht\b/i.test(s))) return null;
  const sold = /\bverkocht\b/i.test(s);
  if (sold && /\b(gekocht|bijgekocht)\b/i.test(s)) return { error: 'Geef één aankoop of verkoop per bericht.' };

  const match = createTickerMatcher(coins);
  const symbols = new Set(match(s));
  for (const c of coins) {
    // Ook "sol" in kleine letters; dubbelzinnige woorden (link, one, …) enkel in hoofdletters of met $.
    if (!AMBIGUOUS_TICKERS.has(c.symbol) && new RegExp(`(?<![\\p{L}\\p{N}])\\$?${c.symbol}(?![\\p{L}\\p{N}])`, 'iu').test(s)) symbols.add(c.symbol);
  }
  if (!symbols.size) {
    // Lijkt het op een munt die we niet volgen? Anders is het gewoon een ander bericht ("ik heb een auto gekocht").
    return new RegExp(`${NUM}\\s*[A-Z]{2,10}\\b`).test(s) && new RegExp(CUR, 'i').test(s)
      ? { error: 'Ik herken die munt niet. Ik kan alleen munten bijhouden die in config/coins.yaml staan.' }
      : null;
  }
  if (symbols.size > 1) return { error: `Geef één munt per bericht (ik zag ${[...symbols].join(' en ')}).` };
  const [symbol] = symbols;
  const coin = coins.find((c) => c.symbol === symbol);
  const fail = (error) => ({ error, coin: symbol });

  const dated = takeDate(s, today);
  if (!dated.date) return fail('Die datum bestaat niet.');
  if (dated.date > today) return fail('Die datum ligt in de toekomst.');
  const fee = takeFee(dated.rest);
  const price = takePrice(fee.rest);
  const example = `Bijvoorbeeld: "Ik heb 0,5 ${symbol} ${sold ? 'verkocht' : 'gekocht'} aan 180 dollar".`;

  const names = [escapeRe(coin.name), symbol].join('|');
  const q = (price?.rest ?? fee.rest).match(new RegExp(`(?<![\\p{L}\\p{N}.,])(${NUM}|een halve|een half|een kwart|een)\\s*(?:x\\s*)?\\$?(?:${names})(?![\\p{L}\\p{N}])`, 'iu'));
  const quantity = !q ? null : { 'een halve': 0.5, 'een half': 0.5, 'een kwart': 0.25, een: 1 }[q[1].toLowerCase()] ?? parseNumber(q[1]);
  if (!(quantity > 0)) return fail(`Hoeveel ${symbol}? Zet het aantal vlak voor de munt. ${example}`);
  if (!price || price.value == null) return fail(`Aan welke prijs? ${example}`);
  if (!price.currency) return fail(`Was die prijs in euro of in dollar? ${example}`);
  if (fee.fee && fee.feeCurrency && fee.feeCurrency !== price.currency) return fail('Geef de kosten in dezelfde munt (euro of dollar) als de prijs.');

  const unit = price.total ? price.value / quantity : price.value;
  return {
    tx: { coin: symbol, type: sold ? 'sell' : 'buy', quantity, price: Number(unit.toPrecision(12)), currency: price.currency, fee: fee.fee ?? 0, date: dated.date },
    total: Number((unit * quantity).toPrecision(12)),
  };
}
