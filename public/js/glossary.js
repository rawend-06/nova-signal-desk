// Woordenlijst (fase 9): elke term in één zin. Eén bron voor de "?"-icoontjes in de app én voor de chat
// (src/chat/context.js gebruikt dit bestand ook), zodat Nova nooit een eigen definitie verzint.
// Pure data en functies zonder browser-afhankelijkheden.
//
//   aliases = woorden waaraan de term in tekst herkend wordt
//   auto    = in gewone tekst automatisch een "?" tonen (uit voor alledaagse woorden zoals "score")
//   topic   = welk stuk van "Wat er nu gebeurt" bij deze term hoort (voor de chat)

export const GLOSSARY = {
  rsi: {
    label: 'RSI',
    aliases: ['RSI'],
    auto: true,
    topic: 'momentum',
    text: 'De RSI is een getal van 0 tot 100 dat toont hoe sterk de koers recent steeg of daalde: boven 70 is hij mogelijk te snel gestegen, onder 30 mogelijk te hard gedaald.',
  },
  macd: {
    label: 'MACD',
    aliases: ['MACD'],
    auto: true,
    topic: 'momentum',
    text: 'De MACD vergelijkt een snel en een traag koersgemiddelde: staat hij boven zijn signaallijn, dan wint het opwaartse momentum, eronder het neerwaartse.',
  },
  ema200: {
    label: 'EMA200',
    aliases: ['EMA200'],
    auto: true,
    topic: 'trend',
    text: 'EMA200 is het gemiddelde van de laatste 200 candles (recente tellen zwaarder): boven die lijn is de lange trend meestal omhoog, eronder omlaag.',
  },
  ema: {
    label: 'EMA',
    aliases: ['EMA', 'EMA20', 'EMA50', "EMA's"],
    auto: true,
    topic: 'trend',
    text: 'Een EMA is een koersgemiddelde waarin recente koersen zwaarder tellen; EMA20 volgt de korte termijn, EMA50 de middellange.',
  },
  bollinger: {
    label: 'Bollinger Bands',
    aliases: ['Bollinger Bands', 'Bollinger Band', 'Bollinger %B', 'Bollinger'],
    auto: true,
    topic: 'momentum',
    text: 'Bollinger Bands zijn een bovenste en onderste band rond het gemiddelde: komt de koers erbuiten, dan is de beweging ongewoon ver uitgerekt.',
  },
  atr: {
    label: 'ATR',
    aliases: ['ATR'],
    auto: true,
    topic: 'trend',
    text: 'De ATR is hoeveel de koers gemiddeld per candle beweegt: hoe hoger ten opzichte van de koers, hoe wilder de munt.',
  },
  divergentie: {
    label: 'Divergentie',
    aliases: ['RSI-divergentie', 'divergentie'],
    auto: true,
    topic: 'momentum',
    text: 'Bij een divergentie gaan koers en RSI een andere kant op (bijvoorbeeld een lagere koersbodem maar een hogere RSI-bodem), wat soms een keerpunt aankondigt.',
  },
  steun: {
    label: 'Steun',
    aliases: ['steunniveau', 'steun'],
    auto: true,
    topic: 'scenario',
    text: 'Steun is een prijsniveau onder de koers waar kopers eerder instapten en de daling stopte; zakt de koers eronder, dan is dat een zwak teken.',
  },
  weerstand: {
    label: 'Weerstand',
    aliases: ['weerstandsniveau', 'weerstand'],
    auto: true,
    topic: 'scenario',
    text: 'Weerstand is een prijsniveau boven de koers waar eerder veel verkocht werd en de stijging stopte; breekt de koers erdoor, dan is dat een sterk teken.',
  },
  overbought: {
    label: 'Overbought',
    aliases: ['overbought', 'overgekocht', 'oververhit'],
    auto: true,
    topic: 'momentum',
    text: 'Overbought (oververhit) betekent dat de koers zo snel steeg dat een adempauze of terugval waarschijnlijker wordt, al kan hij ook nog verder stijgen.',
  },
  oversold: {
    label: 'Oversold',
    aliases: ['oversold', 'oververkocht'],
    auto: true,
    topic: 'momentum',
    text: 'Oversold (oververkocht) betekent dat de koers zo hard daalde dat herstel mogelijk wordt, al kan hij ook nog verder dalen.',
  },
  momentum: {
    label: 'Momentum',
    aliases: ['momentum'],
    auto: false,
    topic: 'momentum',
    text: 'Momentum is de vaart van de koers: hoe snel en overtuigd hij de laatste tijd omhoog of omlaag ging.',
  },
  candle: {
    label: 'Candle',
    aliases: ['dagcandles', 'dagcandle', 'candles', 'candle'],
    auto: true,
    topic: 'trend',
    text: 'Een candle vat de koers van één periode (1 uur, 4 uur of 1 dag) samen: begin, hoogste, laagste en slotkoers.',
  },
  timeframe: {
    label: 'Timeframe',
    aliases: ['timeframes', 'timeframe', 'tijdframe'],
    auto: true,
    topic: 'trend',
    text: 'Een timeframe is de periode per candle (1 uur, 4 uur of 1 dag); een langere periode zegt meer over de grote lijn.',
  },
  trend: {
    label: 'Trend',
    aliases: ['trend'],
    auto: false,
    topic: 'trend',
    text: 'De trend is de grote richting van de koers: hogere toppen en bodems is stijgend, lagere is dalend, anders zijwaarts.',
  },
  volume: {
    label: 'Volume',
    aliases: ['handelsvolume', 'volume'],
    auto: false,
    topic: 'volume',
    text: 'Volume is hoeveel er verhandeld werd; een beweging met veel volume is overtuigender dan een met weinig.',
  },
  sentiment: {
    label: 'Sentiment',
    aliases: ['sentiment-score', 'sentiment'],
    auto: true,
    topic: 'sentiment',
    text: 'Sentiment is de stemming in nieuws en sociale media over een munt, hier van −100 (heel negatief) tot +100 (heel positief).',
  },
  mentionspike: {
    label: 'Mention-spike',
    aliases: ['mention-spikes', 'mention-spike', 'mention spike'],
    auto: true,
    topic: 'sentiment',
    text: 'Een mention-spike is een plotse piek in het aantal berichten over een munt vergeleken met normaal; hype zonder nieuws is verdacht.',
  },
  pumpdump: {
    label: 'Pump & dump',
    aliases: ['pump & dump', 'pump and dump'],
    auto: true,
    topic: 'sentiment',
    text: 'Bij een pump & dump jaagt een groep de koers met hype omhoog en verkoopt dan massaal, waarna late kopers met verlies achterblijven.',
  },
  feargreed: {
    label: 'Fear & Greed',
    aliases: ['Fear & Greed', 'Fear and Greed', 'angst-en-hebzuchtindex'],
    auto: true,
    topic: 'sentiment',
    text: 'De Fear & Greed-index (0–100) meet de stemming in de hele markt: laag is angst, hoog is hebzucht.',
  },
  btcdominantie: {
    label: 'BTC-dominantie',
    aliases: ['BTC-dominantie', 'Bitcoin-dominantie'],
    auto: true,
    topic: 'trend',
    text: 'BTC-dominantie is het aandeel van Bitcoin in de totale waarde van alle crypto.',
  },
  volatiliteit: {
    label: 'Volatiliteit',
    aliases: ['volatiliteit', 'volatiel'],
    auto: true,
    topic: 'trend',
    text: 'Volatiliteit is hoe heftig de koers schommelt: hoge volatiliteit betekent grote kansen op winst én verlies.',
  },
  liquiditeit: {
    label: 'Liquiditeit',
    aliases: ['liquiditeit', 'liquide'],
    auto: true,
    topic: 'volume',
    text: 'Liquiditeit is hoe makkelijk je kunt kopen of verkopen zonder de prijs sterk te verschuiven.',
  },
  marktkap: {
    label: 'Marktkapitalisatie',
    aliases: ['marktkapitalisatie', 'marktkap'],
    auto: true,
    topic: 'volume',
    text: 'Marktkapitalisatie is de koers maal het aantal munten in omloop: hoe kleiner, hoe makkelijker de koers heftig beweegt.',
  },
  meme: {
    label: 'Meme coin',
    aliases: ['meme coins', 'meme coin', 'memecoin'],
    auto: true,
    topic: 'sentiment',
    text: 'Een meme coin is een munt die vooral op een grap of hype drijft, met weinig onderliggende waarde en zeer hoog risico.',
  },
  unlock: {
    label: 'Token-unlock',
    aliases: ['token-unlocks', 'token-unlock', 'unlocks', 'unlock'],
    auto: true,
    topic: 'scenario',
    text: 'Bij een token-unlock komen vastgezette munten vrij; dat extra aanbod kan de koers onder druk zetten.',
  },
  fed: {
    label: 'Fed / CPI',
    aliases: ['CPI', 'FOMC', 'Fed', 'macro-event', 'macrocijfer'],
    auto: true,
    topic: 'scenario',
    text: 'De Fed (Amerikaanse centrale bank) en inflatiecijfers (CPI) kunnen de hele markt, ook crypto, plots doen bewegen.',
  },
  score: {
    label: 'Score',
    aliases: ['eindscore', 'score'],
    auto: false,
    topic: 'zekerheid',
    text: 'De score (−100 tot +100) is het gewogen oordeel van de agents na aftrek van risico; positief wijst eerder omhoog, negatief omlaag.',
  },
  betrouwbaarheid: {
    label: 'Betrouwbaarheid',
    aliases: ['betrouwbaarheid'],
    auto: false,
    topic: 'zekerheid',
    text: 'Betrouwbaarheid zegt hoe volledig en eensgezind de gegevens zijn achter het signaal; het is géén kans dat het advies uitkomt.',
  },
  risico: {
    label: 'Risico',
    aliases: ['risico'],
    auto: false,
    topic: 'zekerheid',
    text: 'Risico (0–100%) telt gevaren op zoals grote schommelingen, weinig handel, een dalende Bitcoin of een naderende token-unlock.',
  },
  instapzone: {
    label: 'Instapzone',
    aliases: ['instapzone'],
    auto: true,
    topic: 'scenario',
    text: 'De instapzone is het prijsgebied waarbinnen het model een instap redelijk vindt, op basis van steun en ATR.',
  },
  stoploss: {
    label: 'Stop-loss',
    aliases: ['stop-loss', 'stoploss'],
    auto: true,
    topic: 'scenario',
    text: 'Een stop-loss is een vooraf gekozen koers waarop je verkoopt om het verlies te beperken.',
  },
  doel: {
    label: 'Doel',
    aliases: ['koersdoel', 'doelen', 'doel'],
    auto: false,
    topic: 'scenario',
    text: 'Een doel is een koersniveau waar de stijging zou kunnen stoppen en waar je winst zou kunnen nemen; het is geen voorspelling.',
  },
  invalidatie: {
    label: 'Invalidatie',
    aliases: ['invalidatieniveau', 'invalidatie'],
    auto: true,
    topic: 'scenario',
    text: 'Het invalidatieniveau is de koers waarbij het signaal niet meer geldt, omdat het uitgangspunt dan fout bleek.',
  },
  risicorendement: {
    label: 'Risico/rendement',
    aliases: ['risico/rendement', 'risico-rendement'],
    auto: true,
    topic: 'scenario',
    text: 'Risico/rendement vergelijkt de mogelijke winst tot het eerste doel met het mogelijke verlies tot de stop-loss: 2 betekent twee keer zoveel winst als verlies.',
  },
  horizon: {
    label: 'Horizon',
    aliases: ['horizon'],
    auto: false,
    topic: 'zekerheid',
    text: 'De horizon is de periode waarvoor het signaal ongeveer bedoeld is.',
  },
  trefkans: {
    label: 'Trefkans',
    aliases: ['trefkans'],
    auto: true,
    topic: 'zekerheid',
    text: 'De trefkans is hoe vaak eerdere signalen van dit type achteraf raak waren.',
  },
  toeval: {
    label: 'Toeval-basis',
    aliases: ['toeval-basis', 'toeval'],
    auto: false,
    topic: 'zekerheid',
    text: 'Toeval is hoe vaak een willekeurig signaal raak zou zijn; alleen wat daar duidelijk boven komt, zegt iets over het model.',
  },
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// Langste alias eerst, zodat "RSI-divergentie" niet als "RSI" herkend wordt en "EMA200" niet als "EMA".
const ALIASES = Object.entries(GLOSSARY)
  .flatMap(([key, t]) => t.aliases.map((a) => ({ key, alias: a.toLowerCase(), auto: t.auto })))
  .sort((a, b) => b.alias.length - a.alias.length);
const BY_ALIAS = new Map(ALIASES.map((a) => [a.alias, a]));
const pattern = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.map((a) => escapeRe(a.alias)).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
const ALL_RE = pattern(ALIASES);
const AUTO_RE = pattern(ALIASES.filter((a) => a.auto));

/** Sleutels van alle termen die in een tekst (bv. een vraag) voorkomen, in volgorde van voorkomen. */
export function findTerms(text) {
  const found = [];
  for (const m of String(text ?? '').matchAll(ALL_RE)) {
    const key = BY_ALIAS.get(m[0].toLowerCase())?.key;
    if (key && !found.includes(key)) found.push(key);
  }
  return found;
}

/**
 * Knipt tekst in stukken zodat bij elke term (de eerste keer) een "?" kan komen.
 * @param {string} text
 * @param {Set<string>} [seen]  termen die al een "?" kregen (wordt bijgewerkt)
 * @returns {({ text: string, key?: string })[]}  stukken met `key` krijgen daarna een "?"
 */
export function splitTerms(text, seen = new Set()) {
  const s = String(text ?? '');
  const out = [];
  let at = 0;
  for (const m of s.matchAll(AUTO_RE)) {
    const key = BY_ALIAS.get(m[0].toLowerCase())?.key;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const end = m.index + m[0].length;
    out.push({ text: s.slice(at, end), key });
    at = end;
  }
  if (at < s.length || !out.length) out.push({ text: s.slice(at) });
  return out;
}
