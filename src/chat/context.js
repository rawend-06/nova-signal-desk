// Chat met Nova (fase 6): welke gegevens horen bij een vraag?
//
// Kleine modellen (3–4B) zijn onbetrouwbaar in zelf "tools" aanroepen. Daarom kiest de CODE welke
// gegevens nodig zijn (munten die genoemd worden, markt/overzicht, track record, agents) en geeft die
// als vaste JSON mee. Dat zijn dezelfde cijfers als de API's; het model mag ze uitleggen, niet aanvullen.
// Externe tekst (berichten van Reddit/RSS) gaat bewust NIET mee: dat is niet-vertrouwde invoer.
// Fase 9: bij elke genoemde munt gaat de "Waarom?"-uitleg mee, bij begrippen de woordenlijst van de app, en
// een doorvraag zonder muntnaam ("en waarom zou die dalen?") gaat over de munt van het vorige antwoord.
import { createTickerMatcher, AMBIGUOUS_TICKERS } from '../sentiment/tickers.js';
import { confidenceLevel } from '../scoring/engine.js';
import { analyzeTimeframe } from '../analysis/technical.js';
import { buildTrackRecord, overallVerdict } from '../accuracy/stats.js';
import { outcomeRows } from '../accuracy/rows.js';
import { buildAgentPanel } from '../core/agentPanel.js';
import { modelSafe } from '../llm/untrusted.js';
import { money } from '../explain/why.js';
import { GLOSSARY, findTerms } from '../../public/js/glossary.js';

const INTENTS = {
  overview: /\b(markt|overzicht|alle munten|welke|beste|slechtste|top|kopen|vermijden|wachten|vandaag|nu|signalen?)\b/i,
  accuracy: /\b(accura\w*|nauwkeurig\w*|trefkans|track ?record|klopt|betrouwbaar\w*|toeval|backtest|gelijk)\b/i,
  agents: /\b(agents?|persona|personas|radar|trendline|pulse|sentinel)\b/i,
  learning: /\b(geleerd|leert|leren|leer-?job|aangepast|gewichten|modelversie)\b/i,
};
// Waar gaat de vraag over? Bepaalt vooral het antwoord zonder AI.
const PORTFOLIO = /\b(mijn|portfolio|portefeuille|posities?|bezit|ik heb|winst|verlies)\b/i;
const FOCUS = {
  why: /\bwaarom\b/i,
  up: /\b(stijg\w*|omhoog\w*|bullish)\b/i,
  down: /\b(daal\w*|dalen|daalt|zak|zakt|zakken|omlaag\w*|crash\w*|bearish)\b/i,
  scenario: /\b(wat als|wat gebeurt er als|scenario\w*|breekt|doorbreekt|uitbraak)\b/i,
  watch: /\b(opletten|letten|events?|agenda|aankom\w*|unlocks?|verwacht\w*)\b/i,
  certainty: /\b(zeker|zekerheid|betrouwbaar\w*|vertrouw\w*|trefkans)\b/i,
};
// Verwijzing naar iets uit het vorige antwoord …
const FOLLOW_UP = /\b(die|dat|deze|dit|hij|ze|hem|ervan|daarvan|daar|eruit|ermee)\b|^\s*(en|maar|dan)\b/i;
// … tenzij de vraag duidelijk over iets algemeens gaat.
const GENERAL = /\b(welke|alle|markt|overzicht|munten|model|agents?|geleerd)\b/i;
const EXPLAIN_ONLY = /\b(wat is|wat zijn|wat betekent|leg|uitleg\w*|betekenis)\b/i;
const MAX_TERMS = 4;
const MAX_COINS = 3;
const pctOf = (v) => (v == null ? null : Math.round(v * 100));
const riskWord = (r) => (r == null ? 'onbekend' : r >= 0.7 ? 'hoog' : r >= 0.4 ? 'middel' : 'laag');
const ageMin = (ts) => (ts ? Math.max(0, Math.round((Date.now() - ts) / 60_000)) : null);

export function createChatContext(ctx) {
  const { config, signalsRepo, reportsRepo, marketRepo, runsRepo, candlesRepo, outcomesRepo, learningRepo, explainer, portfolio, limits, currency } = ctx;
  const coins = config.coins.coins;
  const matcher = createTickerMatcher(coins);
  const lowerSymbols = new Map(coins.map((c) => [c.symbol.toLowerCase(), c.symbol]));

  /** Munten in de vraag. Ook "btc" in kleine letters; dubbelzinnige woorden (link, one, …) enkel met `$`. */
  function findCoins(text) {
    const found = new Set(matcher(text));
    for (const tok of String(text).toLowerCase().match(/\$?[a-z0-9]{2,15}/g) ?? []) {
      const sym = lowerSymbols.get(tok.replace('$', ''));
      if (sym && (tok.startsWith('$') || !AMBIGUOUS_TICKERS.has(sym))) found.add(sym);
    }
    return [...found].slice(0, MAX_COINS);
  }

  /** De Waarom-sectie in compacte vorm (zonder koppen uit externe bronnen). Bij meerdere munten korter. */
  function whyData(symbol, full) {
    const w = explainer?.forCoin(symbol);
    if (!w) return null;
    const n = full ? 5 : 3;
    return {
      nu: Object.fromEntries(w.now.map((x) => [x.key, x.text])),
      kanStijgen: w.up.slice(0, n),
      kanDalen: w.down.slice(0, n),
      scenarios: w.scenarios.map((x) => x.text),
      ...(w.stale.length ? { verouderd: w.stale } : {}),
      ...(full
        ? {
            letOp: w.watch.signals.slice(0, 4),
            // Alleen soort en datum: de titel van een event is externe tekst.
            geplandeEvents: w.watch.events
              .filter((e) => e.date)
              .slice(0, 3)
              .map((e) => ({ soort: e.label, datum: new Date(e.date).toISOString().slice(0, 10), munt: e.coin ?? 'hele markt' })),
            zekerheid: { uitleg: w.certainty.summary, redenen: w.certainty.reasons.slice(0, 4), verleden: w.certainty.history },
          }
        : {}),
    };
  }

  function coinData(symbol, full = true) {
    const meta = coins.find((c) => c.symbol === symbol);
    const s = signalsRepo.history(symbol, 1)[0] ?? null;
    const m = marketRepo.latestSnapshots().find((x) => x.coin === symbol) ?? null;
    const p = runsRepo.latestCoinResults('pulse').find((x) => x.coin === symbol) ?? null;
    const report = s && !s.paused ? reportsRepo.forRun(s.runId).find((r) => r.coin === symbol) : null;
    let tech = null;
    try {
      const a = analyzeTimeframe(candlesRepo.get(symbol, '1d', 300), '1d');
      if (a)
        tech = {
          rsi1d: a.indicators.rsi,
          ema200_1d: a.indicators.ema200,
          trend1d: a.trend.structure,
          steun: a.levels.support.slice(0, 2).map((l) => l.price),
          weerstand: a.levels.resistance.slice(0, 2).map((l) => l.price),
        };
    } catch {
      /* geen technische data */
    }
    // Prijzen in de weergavevaluta; de Waarom-uitleg is al omgerekend.
    const view = currency?.view();
    const euro = view?.code === 'EUR';
    const c = (v) => (euro && v != null ? Number(view.convert(v).toPrecision(6)) : v);
    if (euro && tech) Object.assign(tech, { ema200_1d: c(tech.ema200_1d), steun: tech.steun.map(c), weerstand: tech.weerstand.map(c) });
    const L = s?.levels && {
      ...s.levels,
      entry: s.levels.entry?.map(c),
      stop: c(s.levels.stop),
      targets: s.levels.targets?.map(c),
      invalidationAbove: c(s.levels.invalidationAbove),
      invalidationBelow: c(s.levels.invalidationBelow),
    };
    return {
      munt: symbol,
      naam: meta?.name,
      meme: !!meta?.meme,
      signaal: s
        ? {
            advies: s.advice,
            score: s.score,
            betrouwbaarheid: `${confidenceLevel(s.confidence, config.scoring.confidenceLevels)} (${pctOf(s.confidence)}%)`,
            risico: s.risk == null ? 'onbekend' : `${riskWord(s.risk)} (${pctOf(s.risk)}%)`,
            horizon: s.horizon,
            leeftijdMinuten: ageMin(s.ts),
            redenenVoor: modelSafe(s.pros).slice(0, 3),
            redenenTegen: modelSafe(s.cons).slice(0, 3),
            waarschuwingen: modelSafe(s.warnings).slice(0, 3),
            waarom: s.why.slice(0, 2),
            // Bij VERMIJDEN geen instap/stop/doelen: dat zou als koopadvies gelezen kunnen worden.
            ...(L && s.advice !== 'VERMIJDEN' ? { instapzone: L.entry, stopLoss: L.stop, doelen: L.targets, risicoRendement: L.rewardRisk } : {}),
            ...(L ? (s.advice === 'VERMIJDEN' ? { oordeelVervaltBoven: L.invalidationAbove } : { oordeelVervaltOnder: L.invalidationBelow }) : {}),
            uitleg: report?.text?.uitleg ?? null,
          }
        : 'Nog geen signaal voor deze munt.',
      markt: m && { [euro ? 'prijsEur' : 'prijsUsd']: c(m.price), verandering24uPct: m.change24hPct, verandering7dPct: m.change7dPct, leeftijdMinuten: ageMin(m.ts) },
      sentiment: p ? { score: p.score, betrouwbaarheid: pctOf(p.confidence), berichten24u: p.factors?.mentions_24h ?? null } : 'te weinig berichten voor een score',
      technisch: tech ?? 'geen technische data',
      waarom: whyData(symbol, full),
    };
  }

  function overview() {
    const runId = signalsRepo.latestRunId();
    const signals = runId == null ? [] : signalsRepo.forRun(runId);
    if (!signals.length) return { opmerking: 'Nog geen signalen.' };
    const counts = { 'KOPEN OVERWEGEN': 0, WACHTEN: 0, VERMIJDEN: 0 };
    for (const s of signals) counts[s.advice]++;
    const sorted = [...signals].sort((a, b) => b.score - a.score);
    const line = (s) => ({ munt: s.coin, advies: s.advice, score: s.score, risico: riskWord(s.risk) });
    return {
      leeftijdMinuten: ageMin(signals[0].ts),
      aantalMunten: signals.length,
      aantalPerAdvies: counts,
      hoogsteScores: sorted.slice(0, 5).map(line),
      laagsteScores: sorted.slice(-5).reverse().map(line),
      kopenOverwegen: signals.filter((s) => s.advice === 'KOPEN OVERWEGEN').map(line),
    };
  }

  function trackRecord() {
    const record = buildTrackRecord(outcomeRows(outcomesRepo, config), config.scoring.accuracy);
    return {
      oordeel: overallVerdict(record, config.scoring.accuracy).text,
      aantalSignalen: outcomesRepo.totalSignals(),
      gemeten: Object.fromEntries(record.map((h) => [`na ${h.hours / 24} dag(en)`, h.n])),
    };
  }

  /**
   * @param {string} message  de vraag
   * @param {{ previousCoins?: string[] }} [opts]  munten van het vorige antwoord (voor doorvragen)
   * @returns {{ data: object, used: string[], coins: string[], focus: string[], terms: string[] }}
   */
  function build(message, { previousCoins = [] } = {}) {
    let named = findCoins(message);
    const terms = findTerms(message).slice(0, MAX_TERMS);
    const focus = Object.keys(FOCUS).filter((k) => FOCUS[k].test(message));
    const data = {};
    const used = [];
    const refersBack = FOLLOW_UP.test(message) || terms.length > 0 || focus.length > 0;
    if (!named.length && refersBack && !GENERAL.test(message))
      named = previousCoins.filter((c) => coins.some((x) => x.symbol === c)).slice(0, MAX_COINS);
    if (terms.length) {
      data.begrippen = Object.fromEntries(terms.map((k) => [GLOSSARY[k].label, GLOSSARY[k].text]));
      used.push('woordenlijst');
    }

    const pause = limits?.active();
    if (pause) data.pauze = pause.text;

    const g = marketRepo.latestGlobal();
    if (g) {
      data.markt = { fearGreed: g.fearGreed, fearGreedLabel: g.fearGreedLabel, btcDominantiePct: g.btcDominance, leeftijdMinuten: ageMin(g.ts) };
      used.push('markt');
    }
    if (named.length) {
      data.munten = named.map((c) => coinData(c, named.length === 1));
      used.push(...named.map((c) => `munt ${c}`));
    }
    const termsOnly = terms.length > 0 && EXPLAIN_ONLY.test(message);
    if ((!named.length && !termsOnly) || INTENTS.overview.test(message)) {
      data.overzicht = overview();
      used.push('overzicht signalen');
    }
    if (portfolio && PORTFOLIO.test(message)) {
      data.portfolio = portfolio.chatData();
      used.push('mijn crypto');
    }
    if (INTENTS.accuracy.test(message)) {
      data.trackRecord = trackRecord();
      used.push('track record');
    }
    if (learningRepo && INTENTS.learning.test(message)) {
      const v = learningRepo.active();
      const last = learningRepo.lastLog();
      data.geleerd = {
        actieveVersie: v ? `v${v.id}` : 'v1',
        sinds: v ? new Date(v.createdAt).toISOString() : null,
        uitleg: v?.summary ?? 'Startmodel.',
        laatsteLeerRun: last ? { status: last.status, bericht: last.message, moment: new Date(last.ts).toISOString() } : null,
      };
      used.push('wat Nova geleerd heeft');
    }
    if (INTENTS.agents.test(message)) {
      const panel = buildAgentPanel(ctx);
      data.agents = panel.agents.filter((a) => a.enabled).map((a) => ({ agent: a.name, conclusie: a.conclusion?.text, laatsteRun: a.lastRun?.status }));
      used.push('agent-paneel');
    }
    return { data, used, coins: named, focus, terms };
  }

  return { build, findCoins };
}

const bullets = (title, items) => (items?.length ? [`  ${title}`, ...items.map((x) => `   • ${x}`)] : []);

/** Het deel van de Waarom-sectie dat bij de vraag hoort (voor het antwoord zonder AI). */
function focusLines(w, focus, terms) {
  const lines = [];
  const has = (...keys) => keys.some((k) => focus.includes(k));
  // "Wat als die onder steun zakt?" vraagt om scenario's, niet om redenen.
  const reasons = has('why') || (has('up', 'down') && !has('scenario'));
  if (reasons && has('up', 'down')) lines.push('  Niemand weet of de koers zal stijgen of dalen. Dit spreekt er nu voor en tegen:');
  if (reasons) {
    lines.push(...bullets('Waarom het zou kunnen stijgen:', w.kanStijgen.length ? w.kanStijgen : ['op dit moment wijst weinig daarop']));
    lines.push(...bullets('Waarom het zou kunnen dalen:', w.kanDalen.length ? w.kanDalen : ['op dit moment wijst weinig daarop']));
  }
  // Bij een begrip: wat dat onderwerp nu voor deze munt zegt.
  const topics = [...new Set(terms.map((k) => GLOSSARY[k].topic))];
  for (const t of topics) if (w.nu[t]) lines.push(`  Nu: ${w.nu[t]}`);
  if (has('scenario') || topics.includes('scenario')) lines.push(...bullets('Scenario’s:', w.scenarios));
  if (has('watch')) {
    lines.push(...bullets('Waar je op moet letten:', w.letOp));
    lines.push(...bullets('Geplande events:', w.geplandeEvents?.map((e) => `${e.datum}: ${e.soort} (${e.munt})`)));
  }
  if ((has('certainty') || topics.includes('zekerheid')) && w.zekerheid)
    lines.push(`  ${w.zekerheid.uitleg}`, ...bullets('In het verleden:', w.zekerheid.verleden));
  if (lines.length && w.verouderd) lines.push(...w.verouderd.map((v) => `  ⚠️ ${v}`));
  return lines;
}

/** Antwoord zonder AI: de gevonden gegevens als gewone tekst (als Ollama niet bereikbaar is). */
export function dataAnswer({ data, focus = [], terms = [] }) {
  const lines = Object.entries(data.begrippen ?? {}).map(([label, text]) => `${label}: ${text}`);
  for (const m of data.munten ?? []) {
    const s = m.signaal;
    const price = m.markt?.prijsEur != null ? `, koers ${money(m.markt.prijsEur)} EUR` : m.markt?.prijsUsd != null ? `, koers ${money(m.markt.prijsUsd)} USD` : '';
    lines.push(
      typeof s === 'string'
        ? `${m.munt}: ${s}`
        : `${m.munt}: ${s.advies} (score ${String(s.score).replace('.', ',')}, betrouwbaarheid ${s.betrouwbaarheid}, risico ${s.risico}${price}).`,
    );
    const detail = m.waarom ? focusLines(m.waarom, focus, terms) : [];
    if (detail.length) lines.push(...detail);
    else if (typeof s !== 'string') {
      if (s.redenenVoor.length) lines.push(`  Voor: ${s.redenenVoor.join('; ')}`);
      if (s.redenenTegen.length) lines.push(`  Tegen: ${s.redenenTegen.join('; ')}`);
    }
  }
  if (data.pauze) lines.push(data.pauze);
  for (const c of data.scamcheck ?? []) {
    lines.push(`Scam-check ${c.over}${c.blockchain ? ` (${c.blockchain})` : ''}: ${c.uitslag}${c.risicoscore != null ? ` Risicoscore ${c.risicoscore}/100.` : ''}`);
    lines.push(...(c.punten ?? []).map((p) => `  • ${p}`));
  }
  const o = data.overzicht;
  if (o && !o.opmerking) {
    const c = o.aantalPerAdvies;
    lines.push(`Laatste ronde: ${c['KOPEN OVERWEGEN']}× KOPEN OVERWEGEN, ${c.WACHTEN}× WACHTEN, ${c.VERMIJDEN}× VERMIJDEN (${o.leeftijdMinuten} minuten geleden).`);
  } else if (o) lines.push(o.opmerking);
  const mine = data.portfolio;
  if (mine?.opmerking) lines.push(mine.opmerking);
  else if (mine) {
    const n = (v) => (v == null ? 'onbekend' : v.toLocaleString('nl-BE'));
    lines.push(`Mijn crypto: waarde € ${n(mine.totaal.waardeEur)}, winst/verlies € ${n(mine.totaal.winstVerliesEur)} (${n(mine.totaal.winstVerliesPct)}%).`);
    for (const p of mine.posities)
      lines.push(`  ${p.munt}: ${n(p.aantal)} stuks, waarde € ${n(p.waardeEur)} (${n(p.winstVerliesPct)}%), status ${p.status}, advies ${p.advies}.${p.redenen[0] ? ` ${p.redenen[0]}` : ''}`);
  }
  if (data.trackRecord) lines.push(data.trackRecord.oordeel);
  if (data.geleerd) {
    lines.push(`Actief model: ${data.geleerd.actieveVersie}. ${data.geleerd.uitleg}`);
    if (data.geleerd.laatsteLeerRun) lines.push(`Laatste leer-run: ${data.geleerd.laatsteLeerRun.bericht}`);
  }
  for (const a of data.agents ?? []) lines.push(`${a.agent}: ${a.conclusie}`);
  if (data.markt?.fearGreed != null) lines.push(`Fear & Greed: ${data.markt.fearGreed} (${data.markt.fearGreedLabel}).`);
  return lines.join('\n') || 'Ik heb nog geen gegevens om op te antwoorden: er is nog geen analyse-ronde gedraaid.';
}
