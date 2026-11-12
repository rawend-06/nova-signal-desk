// Agent-paneel (fase 6): wat doet elke persoon nu, en wat concludeert hij? Alles uit opgeslagen
// resultaten van de laatste geslaagde run, zonder AI: de tekst wordt hier uit de cijfers opgebouwd.

const signed = (v) => `${v > 0 ? '+' : ''}${String(Math.round(v * 10) / 10).replace('.', ',')}`;
const list = (items) => items.map((r) => `${r.coin} ${signed(r.score)}`).join(', ');

/** Korte conclusie uit de laatste coin-resultaten van één agent. */
export function conclusionOf(results, lastRun) {
  if (lastRun?.meta?.status === 'not_implemented') return { n: 0, text: 'Nog niet gebouwd: deze agent geeft geen scores.' };
  if (!results.length) return { n: 0, text: lastRun ? 'De laatste run leverde geen munt-scores op.' : 'Nog niet gedraaid.' };

  const sorted = [...results].sort((a, b) => b.score - a.score);
  const bullish = sorted.filter((r) => r.score > 0).slice(0, 3);
  const bearish = sorted.filter((r) => r.score < 0).slice(-3).reverse();
  const avg = results.reduce((s, r) => s + r.score, 0) / results.length;
  const avgConf = results.reduce((s, r) => s + r.confidence, 0) / results.length;
  const warnings = [...new Set(results.flatMap((r) => r.warnings))].slice(0, 3);
  const parts = [`${results.length} munten beoordeeld, gemiddelde score ${signed(avg)} (gem. betrouwbaarheid ${Math.round(avgConf * 100)}%).`];
  if (bullish.length) parts.push(`Meest positief: ${list(bullish)}.`);
  if (bearish.length) parts.push(`Meest negatief: ${list(bearish)}.`);
  return {
    n: results.length,
    avgScore: Math.round(avg * 10) / 10,
    avgConfidence: Math.round(avgConf * 100) / 100,
    bullish: bullish.map((r) => ({ coin: r.coin, score: r.score })),
    bearish: bearish.map((r) => ({ coin: r.coin, score: r.score })),
    warnings,
    text: parts.join(' '),
  };
}

function activity(a, runningNow) {
  if (!a.enabled) return 'Staat uit.';
  if (runningNow) return 'Bezig met analyseren…';
  if (a.lastRun?.status === 'running') return 'Bezig met analyseren…';
  if (a.lastRun && ['error', 'timeout', 'invalid'].includes(a.lastRun.status)) return 'Laatste run mislukt; wacht op de volgende.';
  return a.schedule ? 'Wacht op de volgende geplande run.' : 'Wacht op de volgende analyse-ronde van Nova.';
}

/**
 * @returns {{ nova: object, agents: object[] }}
 */
export function buildAgentPanel({ nova, runsRepo, signalsRepo, reporter }) {
  const current = nova.current();
  const agents = nova.listAgents().map((a) => {
    const results = a.enabled ? runsRepo.latestCoinResults(a.name) : [];
    const runningNow = a.running || current?.agents?.[a.name] === 'running';
    return {
      name: a.name,
      icon: a.icon,
      description: a.description,
      enabled: a.enabled,
      weight: a.weight,
      running: !!runningNow,
      activity: activity(a, runningNow),
      lastRun: a.lastRun && {
        status: a.lastRun.status,
        at: a.lastRun.finishedAt ?? a.lastRun.startedAt,
        durationMs: a.lastRun.durationMs ?? null,
        error: a.lastRun.error ?? null,
      },
      conclusion: a.enabled ? conclusionOf(results, a.lastRun) : null,
    };
  });

  const runId = signalsRepo.latestRunId();
  const signals = runId == null ? [] : signalsRepo.forRun(runId);
  const counts = { 'KOPEN OVERWEGEN': 0, WACHTEN: 0, VERMIJDEN: 0 };
  for (const s of signals) counts[s.advice]++;
  const rep = reporter.status();
  return {
    nova: {
      icon: '🌟',
      running: !!current,
      currentRun: current ? { runId: current.runId, startedAt: current.startedAt } : null,
      lastRunId: runId,
      lastSignalTs: signals[0]?.ts ?? null,
      counts,
      reporter: rep,
      activity: current
        ? 'Voert een analyse-ronde uit en roept de agents aan…'
        : rep?.running || rep?.queued
          ? 'Schrijft het rapport…'
          : 'Wacht op de volgende analyse-ronde.',
      conclusion: signals.length
        ? `Laatste ronde (${signals.length} munten): ${counts['KOPEN OVERWEGEN']}× KOPEN OVERWEGEN, ${counts.WACHTEN}× WACHTEN, ${counts.VERMIJDEN}× VERMIJDEN.`
        : 'Nog geen ronde met signalen.',
    },
    agents,
  };
}
