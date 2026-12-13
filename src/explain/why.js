// De "Waarom?"-sectie (fase 9): in eenvoudig Nederlands wat er nu gebeurt, wat voor een stijging en wat voor
// een daling spreekt, scenario's met concrete niveaus, waar je op moet letten en hoe zeker het model is.
//
// Alles komt uit de cijfers zelf (pure functie, geen AI, geen verzonnen verklaringen):
//  - altijd BEIDE kanten, ook als het advies duidelijk één kant op gaat;
//  - nooit een voorspelling: scenario's zijn "als dit gebeurt, dan betekent dat …";
//  - ontbreekt of veroudert data, dan staat dat er.
import { FACTOR_KEYS, TF_WEIGHTS, combineTfScores } from '../analysis/technical.js';

const HOUR = 3_600_000;
const TF_MS = { '1h': HOUR, '4h': 4 * HOUR, '1d': 24 * HOUR };
export const TF_LABEL = { '1d': 'dag', '4h': '4 uur', '1h': '1 uur' };
const TFS = ['1d', '4h', '1h'];
const VOLUME_PERIOD = 20;
const EVENT_LABEL = { unlock: 'Token-unlock', macro: 'Macrocijfer / Fed', conference: 'Conferentie', upgrade: 'Upgrade', listing: 'Listing / ETF' };
export const FACTOR_LABEL = {
  trend: 'trend (gemiddelden)', structure: 'toppen en bodems', momentum: 'RSI', macd: 'MACD', bands: 'Bollinger Bands',
  divergence: 'divergentie', volume: 'volume', levels: 'steun/weerstand',
};

// ── Opmaak ──
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const nl = (v, d = 1) => Number(v).toLocaleString('nl-BE', { maximumFractionDigits: d });
export const money = (v) => {
  if (!finite(v)) return '—';
  if (v >= 100) return v.toLocaleString('nl-BE', { maximumFractionDigits: 0 });
  if (v >= 1) return v.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v.toLocaleString('nl-BE', { maximumSignificantDigits: 3 });
};
const bigUsd = (v) => (v >= 1e9 ? `${nl(v / 1e9)} miljard USD` : `${nl(v / 1e6, 0)} miljoen USD`);
const pctText = (v, d = 1) => `${v > 0 ? '+' : ''}${nl(v, d)}%`;
const signed = (v) => `${v > 0 ? '+' : ''}${nl(v)}`;
const share = (v) => `${Math.round(v * 100)}%`;
const distance = (level, price) => pctText(((level - price) / price) * 100);
const list = (items) => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} en ${items.at(-1)}`);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ── Wat er nu gebeurt ──

function trendNow({ analyses, market, unit }) {
  const tf = TFS.find((t) => analyses[t]);
  const changes = [
    finite(market?.change24hPct) ? `${pctText(market.change24hPct)} in 24 uur` : null,
    finite(market?.change7dPct) ? `${pctText(market.change7dPct)} in 7 dagen` : null,
  ].filter(Boolean);
  const changeText = changes.length ? `De koers veranderde ${list(changes)}.` : '';
  if (!tf) return { text: `Te weinig koersgegevens om een trend te bepalen. ${changeText}`.trim(), tone: 'neutral' };
  const a = analyses[tf];
  const i = a.indicators;
  const ref = finite(i.ema200) ? ['EMA200', i.ema200, 'lange'] : finite(i.ema50) ? ['EMA50', i.ema50, 'middellange'] : null;
  const structure = { up: 'toppen en bodems worden hoger', down: 'toppen en bodems worden lager', range: 'op kortere termijn beweegt de koers zijwaarts' }[a.trend.structure];
  let first;
  if (ref) {
    const above = a.price > ref[1];
    first = `De koers (${money(a.price)} ${unit}) staat ${above ? 'boven' : 'onder'} ${ref[0]} (${money(ref[1])}) op de ${TF_LABEL[tf]}grafiek, dus de ${ref[2]} trend wijst ${above ? 'omhoog' : 'omlaag'}${structure ? `; ${structure}` : ''}.`;
  } else first = `De koers is ${money(a.price)} ${unit}${structure ? `; ${structure}` : ''}.`;
  const t = a.factors.trend ?? 0;
  return { text: `${first} ${changeText}`.trim(), tone: t > 0.2 ? 'pos' : t < -0.2 ? 'neg' : 'neutral' };
}

export function rsiWords(r) {
  if (r >= 70) return 'oververhit (overbought): de koers steeg snel en kan even terugvallen';
  if (r <= 30) return 'oververkocht (oversold): de koers daalde hard en herstel is mogelijk, niet zeker';
  if (r >= 55) return 'kopers zijn iets sterker';
  if (r <= 45) return 'verkopers zijn iets sterker';
  return 'kopers en verkopers houden elkaar ongeveer in evenwicht';
}

function momentumNow({ analyses }) {
  const tf = TFS.find((t) => finite(analyses[t]?.indicators.rsi));
  if (!tf) return { text: 'Te weinig koersgegevens om het momentum te meten.', tone: 'neutral' };
  const i = analyses[tf].indicators;
  const parts = [`De RSI op de ${TF_LABEL[tf]}grafiek is ${nl(i.rsi)}: ${rsiWords(i.rsi)}.`];
  const short = tf === '1d' ? analyses['4h']?.indicators.rsi : null;
  const second = [];
  if (finite(i.macdHist)) second.push(`de MACD staat ${i.macdHist > 0 ? 'boven' : 'onder'} zijn signaallijn (momentum ${i.macdHist > 0 ? 'omhoog' : 'omlaag'})`);
  if (finite(short)) second.push(`op 4 uur is de RSI ${nl(short)}`);
  if (second.length) parts.push(`${cap(second.join('; '))}.`);
  const m = (analyses[tf].factors.momentum ?? 0) + (analyses[tf].factors.macd ?? 0);
  return { text: parts.join(' '), tone: m > 0.3 ? 'pos' : m < -0.3 ? 'neg' : 'neutral' };
}

/** Volume van de laatste VOLLEDIGE dag t.o.v. het gemiddelde ervoor (de lopende dag zou altijd "weinig" lijken). */
export function closedDayVolume(candles, now) {
  const closed = (candles ?? []).filter((c) => c.time + TF_MS['1d'] <= now);
  if (closed.length <= VOLUME_PERIOD) return null;
  const last = closed.at(-1);
  const before = closed.slice(-VOLUME_PERIOD - 1, -1);
  const avg = before.reduce((s, c) => s + (c.volume ?? 0), 0) / before.length;
  if (!(avg > 0) || !(last.volume > 0)) return null;
  return { ratio: last.volume / avg, up: last.close >= last.open, time: last.time };
}

function volumeNow({ candles1d, market, now }) {
  const v = closedDayVolume(candles1d, now);
  const total = finite(market?.volume24h) && market.volume24h > 0 ? `In de voorbije 24 uur werd er voor ${bigUsd(market.volume24h)} verhandeld.` : '';
  if (!v) return { text: `Het volume per dag is voor deze munt niet te vergelijken (te weinig of geen volumegegevens). ${total}`.trim(), tone: 'neutral' };
  const word = v.ratio >= 1.5 ? 'duidelijk meer dan normaal' : v.ratio >= 0.7 ? 'ongeveer normaal' : 'weinig, dus de beweging van die dag zegt minder';
  const first = `Op de laatste volledige dag, waarop de koers ${v.up ? 'steeg' : 'daalde'}, was het handelsvolume ${nl(v.ratio)}× het gemiddelde van de ${VOLUME_PERIOD} dagen ervoor: ${word}.`;
  return { text: `${first} ${total}`.trim(), tone: v.ratio >= 1.5 ? (v.up ? 'pos' : 'neg') : 'neutral' };
}

const sentimentWord = (s) => (s >= 15 ? 'positief' : s <= -15 ? 'negatief' : 'neutraal');

function sentimentNow({ pulse }) {
  if (!pulse) return { text: 'Er zijn te weinig berichten over deze munt voor een sentiment-score.', tone: 'neutral' };
  const f = pulse.factors ?? {};
  const based = finite(f.mentions_24h)
    ? ` op basis van ${f.mentions_24h} bericht(en) in 24 uur${finite(f.news_24h) ? `, waarvan ${f.news_24h} nieuwsartikel(en)` : ''}`
    : '';
  const extra = [];
  if (f.pump_dump === 1) extra.push('Let op: veel hype zonder nieuws of extra volume (mogelijke pump & dump).');
  else if (finite(f.mention_ratio) && f.mention_ratio >= 3) extra.push(`Er wordt ${nl(f.mention_ratio)}× meer over gepraat dan normaal.`);
  return {
    text: [`Het sentiment is ${sentimentWord(pulse.score)} (${signed(pulse.score)} op een schaal van −100 tot +100)${based}.`, ...extra].join(' '),
    tone: pulse.score >= 15 ? 'pos' : pulse.score <= -15 ? 'neg' : 'neutral',
  };
}

// ── Waarom stijgen / dalen ──

/** Elke regel: wanneer spreekt dit (op één timeframe) voor stijgen of dalen? `null` = niets te melden. */
const SIGNS = [
  { w: 10, test: (a) => (finite(a.indicators.ema200) ? (a.price > a.indicators.ema200 ? 'up' : 'down') : null),
    up: 'De koers staat boven EMA200, het traagste gemiddelde: de grote lijn is omhoog', down: 'De koers staat onder EMA200, het traagste gemiddelde: de grote lijn is omlaag' },
  { w: 8, test: (a) => ({ up: 'up', down: 'down' })[a.trend.structure] ?? null,
    up: 'De toppen en bodems worden hoger (stijgende structuur)', down: 'De toppen en bodems worden lager (dalende structuur)' },
  { w: 6, test: (a) => (finite(a.indicators.ema20) && finite(a.indicators.ema50) ? (a.indicators.ema20 > a.indicators.ema50 ? 'up' : 'down') : null),
    up: 'Het korte gemiddelde (EMA20) staat boven het middellange (EMA50)', down: 'Het korte gemiddelde (EMA20) staat onder het middellange (EMA50)' },
  { w: 6, test: (a) => (finite(a.indicators.macdHist) && a.indicators.macdHist !== 0 ? (a.indicators.macdHist > 0 ? 'up' : 'down') : null),
    up: 'De MACD staat boven zijn signaallijn: het momentum wijst omhoog', down: 'De MACD staat onder zijn signaallijn: het momentum wijst omlaag' },
  { w: 5, test: (a) => (a.indicators.rsi >= 55 && a.indicators.rsi < 70 ? 'up' : a.indicators.rsi > 30 && a.indicators.rsi <= 45 ? 'down' : null),
    up: 'De RSI toont dat kopers sterker zijn, zonder oververhit te zijn', down: 'De RSI toont zwak momentum: verkopers zijn sterker', value: (a) => `RSI ${nl(a.indicators.rsi, 0)}` },
  { w: 5, test: (a) => (a.indicators.rsi <= 30 ? 'up' : a.indicators.rsi >= 70 ? 'down' : null),
    up: 'De RSI is oversold: na zo’n daling volgt soms herstel', down: 'De RSI is overbought: na zo’n stijging volgt soms een terugval', value: (a) => `RSI ${nl(a.indicators.rsi, 0)}` },
  { w: 4, test: (a) => (a.divergence ? (a.divergence.type === 'bullish' ? 'up' : 'down') : null),
    up: 'Bullish RSI-divergentie: de daling verliest kracht', down: 'Bearish RSI-divergentie: de stijging verliest kracht' },
  { w: 2, test: (a) => (a.indicators.bbPercentB < 0 ? 'up' : a.indicators.bbPercentB > 1 ? 'down' : null),
    up: 'De koers zit onder de onderste Bollinger Band: ver uitgerekt naar beneden', down: 'De koers zit boven de bovenste Bollinger Band: ver uitgerekt naar boven' },
  { w: 4, test: (a) => near(a, 'support'), up: 'De koers zit vlak boven steun', down: null, value: (a) => money(a.levels.support[0].price) },
  { w: 4, test: (a) => near(a, 'resistance'), up: null, down: 'De koers zit vlak onder weerstand', value: (a) => money(a.levels.resistance[0].price) },
];

/** Binnen 1,5 ATR van de dichtstbijzijnde steun (→ 'up') of weerstand (→ 'down'). */
function near(a, side) {
  const level = a.levels[side][0];
  if (!level || !(a.indicators.atr > 0)) return null;
  return Math.abs(a.price - level.price) / a.indicators.atr <= 1.5 ? (side === 'support' ? 'up' : 'down') : null;
}

function bothSides({ analyses, market, pulse, sentinel, volume }) {
  const sides = { up: [], down: [] };
  for (const rule of SIGNS) {
    for (const dir of ['up', 'down']) {
      const hits = TFS.filter((tf) => analyses[tf] && rule.test(analyses[tf]) === dir);
      if (!hits.length || !rule[dir]) continue;
      const where = hits.map((tf) => (rule.value ? `${TF_LABEL[tf]}: ${rule.value(analyses[tf])}` : TF_LABEL[tf]));
      // Hogere timeframes en belangrijkere regels eerst.
      const weight = rule.w * hits.reduce((s, tf) => s + TF_WEIGHTS[tf], 0);
      sides[dir].push({ weight, text: `${rule[dir]} (${where.join(', ')}).` });
    }
  }
  if (volume && volume.ratio >= 1.5)
    sides[volume.up ? 'up' : 'down'].push({ weight: 3, text: `De laatste volledige dag ${volume.up ? 'steeg' : 'daalde'} de koers met veel volume (${nl(volume.ratio)}× normaal).` });
  if (pulse && Math.abs(pulse.score) >= 15)
    sides[pulse.score > 0 ? 'up' : 'down'].push({ weight: 5, text: `Het sentiment in nieuws en sociale media is ${sentimentWord(pulse.score)} (${signed(pulse.score)}).` });
  if (finite(market?.change7dPct) && Math.abs(market.change7dPct) >= 5)
    sides[market.change7dPct > 0 ? 'up' : 'down'].push({ weight: 3, text: `De koers ${market.change7dPct > 0 ? 'steeg' : 'daalde'} ${nl(Math.abs(market.change7dPct))}% in 7 dagen.` });
  // Risicofactoren van Sentinel (zijn eigen "pluspunten" betekenen minder risico, geen reden om te stijgen).
  for (const c of sentinel?.cons ?? []) sides.down.push({ weight: 4, text: `Risico: ${c}.` });
  const top = (a) => a.sort((x, y) => y.weight - x.weight).slice(0, 8).map((x) => x.text);
  return { up: top(sides.up), down: top(sides.down) };
}

// ── Scenario's ──

function scenarios({ analyses, signal }) {
  const tf = TFS.find((t) => analyses[t]);
  if (!tf) return [];
  const a = analyses[tf];
  const { support, resistance } = a.levels;
  const candle = tf === '1d' ? 'dagcandle' : `candle van ${TF_LABEL[tf]}`;
  const out = [];
  const [r1, r2] = resistance;
  out.push(
    r1
      ? {
          kind: 'up',
          level: r1.price,
          title: `Boven weerstand ${money(r1.price)}`,
          text: `Sluit een ${candle} boven ${money(r1.price)} (${distance(r1.price, a.price)} van de huidige koers, ${r1.touches}× getest), dan is die weerstand gebroken: een sterk teken. ${
            r2 ? `Het volgende niveau ligt rond ${money(r2.price)} (${distance(r2.price, a.price)}).` : 'Daarboven vonden we in de bekeken koersen geen volgend niveau.'
          } Zakt de koers snel weer terug, dan was het een valse uitbraak.`,
        }
      : { kind: 'up', level: null, title: 'Boven de koers', text: 'In de bekeken koersen vonden we geen duidelijke weerstand boven de huidige koers, dus daar is geen niveau om op te letten.' },
  );
  const [s1, s2] = support;
  out.push(
    s1
      ? {
          kind: 'down',
          level: s1.price,
          title: `Onder steun ${money(s1.price)}`,
          text: `Sluit een ${candle} onder ${money(s1.price)} (${distance(s1.price, a.price)} van de huidige koers, ${s1.touches}× getest), dan is die steun gebroken: een zwak teken. ${
            s2 ? `De volgende steun ligt rond ${money(s2.price)} (${distance(s2.price, a.price)}).` : 'Daaronder vonden we in de bekeken koersen geen volgende steun.'
          }`,
        }
      : { kind: 'down', level: null, title: 'Onder de koers', text: 'In de bekeken koersen vonden we geen duidelijke steun onder de huidige koers: bij een daling is er geen niveau waar kopers eerder instapten.' },
  );
  const L = signal?.levels;
  if (L) {
    const avoid = signal.advice === 'VERMIJDEN';
    const level = avoid ? L.invalidationAbove : L.invalidationBelow;
    if (finite(level))
      out.push({
        kind: 'invalidation',
        level,
        title: 'Wanneer het signaal vervalt',
        text: avoid
          ? `Het oordeel VERMIJDEN geldt niet meer als de koers sluit boven ${money(level)}.`
          : `Het huidige signaal (${signal.advice}) geldt niet meer als de koers sluit onder ${money(level)}.`,
      });
  }
  return out;
}

// ── Waar je op moet letten ──

function watchList({ symbol, analyses, signal, scoring }) {
  const out = [];
  const T = scoring.thresholds;
  if (signal) {
    const now = `de eindscore is nu ${signed(signal.score)}`;
    if (signal.advice === 'KOPEN OVERWEGEN') out.push(`Het advies: ${now}; zakt die onder ${T.buy}, dan wordt het WACHTEN (bij ${T.avoid} of lager VERMIJDEN).`);
    else if (signal.advice === 'VERMIJDEN') out.push(`Het advies: ${now}; het wordt pas anders als de score boven ${T.avoid} komt én het risico onder ${share(scoring.risk.forceAvoid)} blijft.`);
    else if (signal.score >= T.buy) out.push(`Het advies: ${now}, hoog genoeg, maar een veiligheidsregel houdt het op WACHTEN. ${signal.why.at(-1) ?? ''}`.trim());
    else out.push(`Het advies: ${now}; vanaf ${T.buy} kan het KOPEN OVERWEGEN worden (alleen bij genoeg betrouwbaarheid en niet te veel risico), bij ${T.avoid} of lager VERMIJDEN.`);
  }
  const tf = TFS.find((t) => analyses[t]);
  if (tf) {
    const { price, indicators: i } = analyses[tf];
    const g = `${TF_LABEL[tf]}grafiek`;
    if (finite(i.ema200))
      out.push(price > i.ema200 ? `Een slot onder EMA200 (${money(i.ema200)}, ${g}) zou de lange trend breken.` : `Een slot boven EMA200 (${money(i.ema200)}, ${g}) zou de lange trend herstellen.`);
    if (finite(i.rsi))
      out.push(
        i.rsi >= 70 ? `Zakt de RSI (nu ${nl(i.rsi, 0)}) terug onder 70, dan koelt de koers af.`
          : i.rsi <= 30 ? `Komt de RSI (nu ${nl(i.rsi, 0)}) weer boven 30, dan kan dat op herstel wijzen.`
            : `De RSI is ${nl(i.rsi, 0)}: boven 70 wordt de koers oververhit, onder 30 oververkocht.`,
      );
    if (finite(i.macdHist)) out.push(`Kruist de MACD ${i.macdHist > 0 ? 'onder' : 'boven'} zijn signaallijn (${g}), dan draait het momentum ${i.macdHist > 0 ? 'omlaag' : 'omhoog'}.`);
  }
  if (symbol !== 'BTC') out.push('Draait de trend van Bitcoin omlaag, dan stijgt het risico voor deze munt.');
  return out;
}

function eventList(events, symbol) {
  return (events ?? [])
    .filter((e) => e.coin === symbol || e.coin === null)
    .slice(0, 6)
    .map((e) => ({ kind: e.kind, label: EVENT_LABEL[e.kind] ?? e.kind, coin: e.coin, date: e.eventAt, title: e.title, url: e.url, source: e.source }));
}

// ── Hoe zeker ──

/** Richting per technische factor, gewogen over de timeframes. */
export function factorDirections(analyses) {
  const out = {};
  for (const k of FACTOR_KEYS) {
    let sum = 0;
    let w = 0;
    for (const tf of TFS) {
      const v = analyses[tf]?.factors[k];
      if (!finite(v)) continue;
      sum += TF_WEIGHTS[tf] * v;
      w += TF_WEIGHTS[tf];
    }
    if (w > 0) out[k] = sum / w > 0.1 ? 'up' : sum / w < -0.1 ? 'down' : 'neutral';
  }
  return out;
}

const horizonWord = (h) => (h % 24 === 0 ? `${h / 24} dag${h === 24 ? '' : 'en'}` : `${h} uur`);
const VERDICT = { beter: 'beter dan toeval', slechter: 'slechter dan toeval', gelijk: 'niet te onderscheiden van toeval' };

function historyLines(history, advice, minSamples) {
  return (history ?? []).map(({ hours, summary: s }) => {
    if (s.verdict === 'te_weinig_data' || s.hitRate == null)
      return `Na ${horizonWord(hours)}: nog te weinig metingen van ${advice} om iets te zeggen (${s.n} van minstens ${minSamples}).`;
    return `Na ${horizonWord(hours)}: eerdere signalen ${advice} waren in ${share(s.hitRate)} raak (${s.n} metingen); toeval zou ${share(s.expectedRate)} zijn → ${VERDICT[s.verdict]}.`;
  });
}

function certainty({ analyses, signal, history, scoring }) {
  const dirs = factorDirections(analyses);
  const names = (d) => Object.entries(dirs).filter(([, v]) => v === d).map(([k]) => FACTOR_LABEL[k]);
  const counts = { up: names('up').length, down: names('down').length, neutral: names('neutral').length };
  const total = counts.up + counts.down + counts.neutral;
  const parts = [];
  if (total) {
    parts.push(
      `Van de ${total} technische factoren wijzen er ${counts.up} omhoog${counts.up ? ` (${names('up').join(', ')})` : ''}, ${counts.down} omlaag${counts.down ? ` (${names('down').join(', ')})` : ''} en ${counts.neutral} geen kant op.`,
    );
  } else parts.push('Er zijn geen technische factoren beschikbaar.');
  if (!signal) return { level: null, confidence: null, counts, summary: parts.join(' '), reasons: ['Er is nog geen signaal voor deze munt.'], history: [] };

  const agents = signal.contributors.map((c) => `${cap(c.agent)} ${c.score >= 10 ? 'omhoog' : c.score <= -10 ? 'omlaag' : 'neutraal'}`);
  if (agents.length) parts.push(`De agents achter het signaal: ${list(agents)}.`);

  const reasons = [];
  const scores = Object.fromEntries(TFS.filter((tf) => analyses[tf]).map((tf) => [tf, analyses[tf].score]));
  const agreement = combineTfScores(scores)?.agreement;
  if (agreement != null && agreement >= 0.99) reasons.push('De timeframes wijzen allemaal dezelfde kant op (verhoogt de betrouwbaarheid).');
  else if (agreement != null && agreement <= 0.2) reasons.push('De timeframes spreken elkaar tegen (verlaagt de betrouwbaarheid).');
  const up = signal.contributors.some((c) => c.score >= 10);
  const down = signal.contributors.some((c) => c.score <= -10);
  if (up && down) reasons.push('De agents zijn het niet eens.');
  for (const c of signal.contributors) if (c.confidence < 0.3) reasons.push(`${cap(c.agent)} is zelf onzeker (${share(c.confidence)}).`);
  for (const w of signal.warnings ?? []) if (/^(Geen bijdrage van|Risico-analyse)/.test(w)) reasons.push(w);
  if (finite(signal.risk) && signal.risk * scoring.risk.confidenceCut >= 0.05)
    reasons.push(`Het risico (${share(signal.risk)}) haalt ${share(signal.risk * scoring.risk.confidenceCut)} van de betrouwbaarheid af.`);

  return {
    level: signal.confidenceLevel,
    confidence: signal.confidence,
    counts,
    summary: `De betrouwbaarheid is ${signal.confidenceLevel} (${share(signal.confidence)}). ${parts.join(' ')}`,
    reasons,
    history: historyLines(history, signal.advice, scoring.accuracy.minSamples),
  };
}

/** Meldt verouderde of ontbrekende gegevens. */
function staleness({ signal, market, pulse, candleTimes, now }) {
  const out = [];
  const age = (ts) => (now - ts >= 48 * HOUR ? `${Math.round((now - ts) / (24 * HOUR))} dagen` : `${Math.round((now - ts) / HOUR)} uur`);
  if (signal && now - signal.ts > 6 * HOUR) out.push(`Het signaal is ${age(signal.ts)} oud.`);
  if (market?.ts && now - market.ts > 2 * HOUR) out.push(`De marktgegevens zijn ${age(market.ts)} oud.`);
  const old = TFS.filter((tf) => candleTimes?.[tf] && now - (candleTimes[tf] + TF_MS[tf]) > 3 * TF_MS[tf]);
  if (old.length) out.push(`Verouderde koersgegevens (${old.map((tf) => TF_LABEL[tf]).join(', ')}): de uitleg hieronder loopt achter.`);
  if (pulse?.ts && now - pulse.ts > 6 * HOUR) out.push(`Het sentiment is ${age(pulse.ts)} oud.`);
  return out;
}

/**
 * @param {object} p
 * @param {string} p.symbol
 * @param {{'1d'?:object, '4h'?:object, '1h'?:object}} p.analyses  resultaten van analyzeTimeframe (of null)
 * @param {object[]} p.candles1d  dagcandles, oud → nieuw
 * @param {Record<string, number|null>} p.candleTimes  open-tijd van de nieuwste candle per timeframe
 * @param {object|null} p.market  laatste momentopname
 * @param {object|null} p.signal  laatste signaal (met confidenceLevel)
 * @param {object|null} p.sentinel  laatste resultaat van Sentinel voor deze munt
 * @param {object|null} p.pulse  laatste resultaat van Pulse (met ts)
 * @param {object[]} p.events  komende events
 * @param {{hours:number, summary:object}[]} p.history  track record van dit adviestype
 * @param {object} p.scoring  config/scoring.yaml
 * @param {number} p.now
 */
/** Zet koersen en niveaus om naar de weergavevaluta. Alle verhoudingen (afstanden, ATR) blijven gelijk. */
function inCurrency(p, convert) {
  const c = (v) => (finite(v) ? convert(v) : v);
  const level = (l) => ({ ...l, price: c(l.price) });
  const analyses = Object.fromEntries(
    Object.entries(p.analyses).map(([tf, a]) => [
      tf,
      a && {
        ...a,
        price: c(a.price),
        indicators: { ...a.indicators, ema20: c(a.indicators.ema20), ema50: c(a.indicators.ema50), ema200: c(a.indicators.ema200), atr: c(a.indicators.atr) },
        levels: { support: a.levels.support.map(level), resistance: a.levels.resistance.map(level) },
      },
    ]),
  );
  const L = p.signal?.levels;
  const signal = L ? { ...p.signal, levels: { ...L, invalidationAbove: c(L.invalidationAbove), invalidationBelow: c(L.invalidationBelow) } } : p.signal;
  return { ...p, analyses, signal };
}

export function buildWhy(input) {
  const unit = input.currency?.code ?? 'USD';
  const p = { ...(input.currency ? inCurrency(input, input.currency.convert) : input), unit };
  const volume = closedDayVolume(p.candles1d, p.now);
  const now = [
    { key: 'trend', title: 'Trend', ...trendNow(p) },
    { key: 'momentum', title: 'Momentum', ...momentumNow(p) },
    { key: 'volume', title: 'Volume', ...volumeNow(p) },
    { key: 'sentiment', title: 'Sentiment', ...sentimentNow(p) },
  ];
  return {
    coin: p.symbol,
    stale: staleness(p),
    now,
    ...bothSides({ ...p, volume }),
    scenarios: scenarios(p),
    watch: { signals: watchList(p), events: eventList(p.events, p.symbol) },
    certainty: certainty(p),
  };
}
