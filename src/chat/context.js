// Chat met Nova (fase 6): welke gegevens horen bij een vraag?
//
// Kleine modellen (3–4B) zijn onbetrouwbaar in zelf "tools" aanroepen. Daarom kiest de CODE welke
// gegevens nodig zijn (munten die genoemd worden, markt/overzicht, track record, agents) en geeft die
// als vaste JSON mee. Dat zijn dezelfde cijfers als de API's; het model mag ze uitleggen, niet aanvullen.
// Externe tekst (berichten van Reddit/RSS) gaat bewust NIET mee: dat is niet-vertrouwde invoer.
import { createTickerMatcher, AMBIGUOUS_TICKERS } from '../sentiment/tickers.js';
import { confidenceLevel } from '../scoring/engine.js';
import { analyzeTimeframe } from '../analysis/technical.js';
import { buildTrackRecord, overallVerdict } from '../accuracy/stats.js';
import { buildAgentPanel } from '../core/agentPanel.js';

const INTENTS = {
  overview: /\b(markt|overzicht|alle munten|welke|beste|slechtste|top|kopen|vermijden|wachten|vandaag|nu|signalen?)\b/i,
  accuracy: /\b(accura\w*|nauwkeurig\w*|trefkans|track ?record|klopt|betrouwbaar\w*|toeval|backtest|gelijk)\b/i,
  agents: /\b(agents?|persona|personas|radar|trendline|pulse|sentinel)\b/i,
  learning: /\b(geleerd|leert|leren|leer-?job|aangepast|gewichten|modelversie)\b/i,
};
const MAX_COINS = 3;
const pctOf = (v) => (v == null ? null : Math.round(v * 100));
const riskWord = (r) => (r == null ? 'onbekend' : r >= 0.7 ? 'hoog' : r >= 0.4 ? 'middel' : 'laag');
const ageMin = (ts) => (ts ? Math.max(0, Math.round((Date.now() - ts) / 60_000)) : null);

export function createChatContext(ctx) {
  const { config, signalsRepo, reportsRepo, marketRepo, runsRepo, candlesRepo, outcomesRepo, learningRepo } = ctx;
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

  function coinData(symbol) {
    const meta = coins.find((c) => c.symbol === symbol);
    const s = signalsRepo.history(symbol, 1)[0] ?? null;
    const m = marketRepo.latestSnapshots().find((x) => x.coin === symbol) ?? null;
    const p = runsRepo.latestCoinResults('pulse').find((x) => x.coin === symbol) ?? null;
    const report = s ? reportsRepo.forRun(s.runId).find((r) => r.coin === symbol) : null;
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
    const L = s?.levels;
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
            redenenVoor: s.pros.slice(0, 3),
            redenenTegen: s.cons.slice(0, 3),
            waarschuwingen: s.warnings.slice(0, 3),
            waarom: s.why.slice(0, 2),
            // Bij VERMIJDEN geen instap/stop/doelen: dat zou als koopadvies gelezen kunnen worden.
            ...(L && s.advice !== 'VERMIJDEN' ? { instapzone: L.entry, stopLoss: L.stop, doelen: L.targets, risicoRendement: L.rewardRisk } : {}),
            ...(L ? (s.advice === 'VERMIJDEN' ? { oordeelVervaltBoven: L.invalidationAbove } : { oordeelVervaltOnder: L.invalidationBelow }) : {}),
            uitleg: report?.text?.uitleg ?? null,
          }
        : 'Nog geen signaal voor deze munt.',
      markt: m && { prijsUsd: m.price, verandering24uPct: m.change24hPct, verandering7dPct: m.change7dPct, leeftijdMinuten: ageMin(m.ts) },
      sentiment: p ? { score: p.score, betrouwbaarheid: pctOf(p.confidence), berichten24u: p.factors?.mentions_24h ?? null } : 'te weinig berichten voor een score',
      technisch: tech ?? 'geen technische data',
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
    const memeSet = new Set(coins.filter((c) => c.meme).map((c) => c.symbol));
    const rows = outcomesRepo.okRows().map((r) => ({
      signalId: r.signal_id,
      coin: r.coin,
      advice: r.advice,
      confidenceLevel: confidenceLevel(r.confidence, config.scoring.confidenceLevels),
      meme: memeSet.has(r.coin),
      horizonH: r.horizon_h,
      returnPct: r.return_pct,
      trade: r.trade,
    }));
    const record = buildTrackRecord(rows, config.scoring.accuracy);
    return {
      oordeel: overallVerdict(record, config.scoring.accuracy).text,
      aantalSignalen: outcomesRepo.totalSignals(),
      gemeten: Object.fromEntries(record.map((h) => [`na ${h.hours / 24} dag(en)`, h.n])),
    };
  }

  /**
   * @returns {{ data: object, used: string[], coins: string[] }}
   */
  function build(message) {
    const named = findCoins(message);
    const data = {};
    const used = [];

    const g = marketRepo.latestGlobal();
    if (g) {
      data.markt = { fearGreed: g.fearGreed, fearGreedLabel: g.fearGreedLabel, btcDominantiePct: g.btcDominance, leeftijdMinuten: ageMin(g.ts) };
      used.push('markt');
    }
    if (named.length) {
      data.munten = named.map(coinData);
      used.push(...named.map((c) => `munt ${c}`));
    }
    if (!named.length || INTENTS.overview.test(message)) {
      data.overzicht = overview();
      used.push('overzicht signalen');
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
    return { data, used, coins: named };
  }

  return { build, findCoins };
}

/** Antwoord zonder AI: de gevonden gegevens als gewone tekst (als Ollama niet bereikbaar is). */
export function dataAnswer({ data }) {
  const lines = [];
  for (const m of data.munten ?? []) {
    const s = m.signaal;
    if (typeof s === 'string') {
      lines.push(`${m.munt}: ${s}`);
      continue;
    }
    const price = m.markt?.prijsUsd != null ? `, koers ${m.markt.prijsUsd} USD` : '';
    lines.push(`${m.munt}: ${s.advies} (score ${s.score}, betrouwbaarheid ${s.betrouwbaarheid}, risico ${s.risico}${price}).`);
    if (s.redenenVoor.length) lines.push(`  Voor: ${s.redenenVoor.join('; ')}`);
    if (s.redenenTegen.length) lines.push(`  Tegen: ${s.redenenTegen.join('; ')}`);
  }
  const o = data.overzicht;
  if (o && !o.opmerking) {
    const c = o.aantalPerAdvies;
    lines.push(`Laatste ronde: ${c['KOPEN OVERWEGEN']}× KOPEN OVERWEGEN, ${c.WACHTEN}× WACHTEN, ${c.VERMIJDEN}× VERMIJDEN (${o.leeftijdMinuten} minuten geleden).`);
  } else if (o) lines.push(o.opmerking);
  if (data.trackRecord) lines.push(data.trackRecord.oordeel);
  if (data.geleerd) {
    lines.push(`Actief model: ${data.geleerd.actieveVersie}. ${data.geleerd.uitleg}`);
    if (data.geleerd.laatsteLeerRun) lines.push(`Laatste leer-run: ${data.geleerd.laatsteLeerRun.bericht}`);
  }
  for (const a of data.agents ?? []) lines.push(`${a.agent}: ${a.conclusie}`);
  if (data.markt?.fearGreed != null) lines.push(`Fear & Greed: ${data.markt.fearGreed} (${data.markt.fearGreedLabel}).`);
  return lines.join('\n') || 'Ik heb nog geen gegevens om op te antwoorden: er is nog geen analyse-ronde gedraaid.';
}
