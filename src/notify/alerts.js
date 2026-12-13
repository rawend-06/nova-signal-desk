// Meldingen uit de analyse (fase 7): een nieuw sterk signaal, een pump & dump-waarschuwing en de dagelijkse samenvatting.
// De tekst komt rechtstreeks uit het rekenmodel (geen AI): snel, voorspelbaar en zonder verzonnen cijfers.
import { ADVICE, confidenceLevel } from '../scoring/engine.js';

const HOUR = 3_600_000;
const FOOTER = 'Geen financieel advies. Jij beslist.';

const riskWord = (r) => (r == null ? 'onbekend' : r >= 0.7 ? 'hoog' : r >= 0.4 ? 'middel' : 'laag');
const signed = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Math.round(v)}`);
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const price = (p) => (p == null ? '—' : p >= 100 ? Math.round(p).toLocaleString('nl-BE') : Number(p.toPrecision(4)).toLocaleString('nl-BE'));

/** Datum in de tijdzone van de app (voor de dagsleutel van de samenvatting). */
export const dayKey = (ts, timeZone) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(ts);

export function signalMessage(s, levels, { paperMode = false, view = null } = {}) {
  const L = s.levels;
  // Niveaus in euro als dat de weergavevaluta is.
  const euro = view?.code === 'EUR';
  const level = euro ? view.num : price;
  const lines = [
    `🟢 ${s.coin}: KOPEN OVERWEGEN`,
    `Score ${signed(s.score)} · betrouwbaarheid ${confidenceLevel(s.confidence, levels)} (${pct(s.confidence)}) · risico ${riskWord(s.risk)}`,
  ];
  if (L) {
    lines.push(`Instapzone ${level(L.entry?.[0])}–${level(L.entry?.[1])} · stop ${level(L.stop)} · doel ${(L.targets ?? []).map((t) => level(t)).join(' / ')} (${euro ? 'EUR' : 'USD'})`);
  }
  if (s.pros?.length) lines.push(`Voor: ${s.pros.slice(0, 2).join('; ')}`);
  if (s.cons?.length) lines.push(`Tegen: ${s.cons.slice(0, 2).join('; ')}`);
  for (const w of (s.warnings ?? []).slice(0, 2)) lines.push(`⚠️ ${w}`);
  if (paperMode) lines.push('', '🧪 Nepgeld-modus: begin nog niet met echt geld.');
  lines.push('', FOOTER);
  return lines.join('\n');
}

export function createAlerts({ notifier, signalsRepo, runsRepo, config, monitor = null, timezone = 'Europe/Brussels', learningRepo = null, portfolio = null, paper = null, limits = null, currency = null }) {
  const levels = config.scoring.confidenceLevels;

  /** Na een volledige ronde: nieuwe sterke signalen en pump & dump-waarschuwingen. */
  async function announceRound(runId) {
    const out = { signals: 0, pumpDump: 0 };
    const signals = signalsRepo.forRun(runId);
    for (const s of signals) {
      if (s.advice !== ADVICE.BUY) continue;
      // "Nieuw": het vorige signaal van deze munt was geen KOPEN OVERWEGEN.
      if (signalsRepo.previous(s.coin, runId)?.advice === ADVICE.BUY) continue;
      const r = await notifier.notify({ kind: 'signal', key: `signal:${s.coin}`, text: signalMessage(s, levels, { paperMode: paper?.mode() === 'nepgeld', view: currency?.view() }), cooldownMs: 12 * HOUR });
      if (r === 'sent' || r === 'skipped') out.signals++;
    }
    const pulse = runsRepo.agentRunsFor(runId).find((a) => a.agent === 'pulse' && a.status === 'ok');
    for (const coin of pulse?.meta?.pumpDump ?? []) {
      const r = await notifier.notify({
        kind: 'pump_dump',
        key: `pumpdump:${coin}`,
        cooldownMs: 24 * HOUR,
        text: `⚠️ ${coin}: mogelijke pump & dump\nVeel hype op sociale media, maar zonder nieuws en zonder extra handelsvolume. Dit is een waarschuwing, geen koopsignaal. Wees voorzichtig met FOMO.\n\n${FOOTER}`,
      });
      if (r === 'sent' || r === 'skipped') out.pumpDump++;
    }
    return out;
  }

  /** Samenvatting van de laatste ronde (dagelijks om 08:00). */
  function summaryText(now = Date.now()) {
    const runId = signalsRepo.latestRunId();
    const signals = runId ? signalsRepo.forRun(runId) : [];
    const lines = [`☀️ Nova — samenvatting ${new Intl.DateTimeFormat('nl-BE', { timeZone: timezone, weekday: 'long', day: 'numeric', month: 'long' }).format(now)}`];
    const pause = limits?.active(now);
    if (pause) lines.push(`⏸️ ${pause.text}`);
    if (!signals.length) {
      lines.push('Er zijn nog geen signalen berekend.');
    } else {
      const count = (a) => signals.filter((s) => s.advice === a).length;
      const ageH = (now - signals[0].ts) / HOUR;
      lines.push(`${signals.length} munten: ${count(ADVICE.BUY)}× kopen overwegen, ${count(ADVICE.WAIT)}× wachten, ${count(ADVICE.AVOID)}× vermijden.`);
      if (ageH > 6) lines.push(`⚠️ De laatste analyse is ${Math.round(ageH)} uur oud.`);
      const buys = signals.filter((s) => s.advice === ADVICE.BUY).sort((a, b) => b.score - a.score).slice(0, 5);
      if (buys.length) {
        lines.push('', 'Om te bekijken:');
        for (const s of buys) lines.push(`• ${s.coin}: score ${signed(s.score)}, betrouwbaarheid ${pct(s.confidence)}, risico ${riskWord(s.risk)}`);
      } else {
        lines.push('Geen enkele munt haalt vandaag de drempel voor "kopen overwegen".');
      }
      const risky = signals.filter((s) => (s.warnings ?? []).length && s.advice !== ADVICE.AVOID).slice(0, 3);
      for (const s of risky) lines.push(`⚠️ ${s.coin}: ${s.warnings[0]}`);
    }
    // Fase 10: je eigen posities.
    const mine = portfolio?.summaryLines(now) ?? [];
    if (mine.length) lines.push('', ...mine);
    const practice = paper?.summaryLine(now);
    if (practice) lines.push('', practice);
    // Fase 8: nieuw geleerd model in het afgelopen etmaal?
    const learned = (learningRepo?.listVersions(5) ?? []).filter((v) => v.source === 'leren' && now - v.createdAt < 24 * HOUR);
    for (const v of learned) lines.push(`\n🧠 Nova heeft iets geleerd: modelversie v${v.id} (${v.changes.length} aanpassing(en)). Uitleg en terugzetten op de pagina "Geleerd".`);
    const problems = monitor?.last()?.filter((c) => c.level === 'bad') ?? [];
    lines.push(problems.length ? `\n🔴 ${problems.length} probleem/problemen met de app: ${problems.map((p) => p.label).join(', ')}` : '\n🟢 De app zelf draait goed.');
    lines.push('', FOOTER);
    return lines.join('\n');
  }

  async function dailySummary(now = Date.now()) {
    return notifier.notify({ kind: 'daily', key: `daily:${dayKey(now, timezone)}`, text: summaryText(now), cooldownMs: 20 * HOUR });
  }

  return { announceRound, dailySummary, summaryText };
}
