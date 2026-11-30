// Nova — de hoofdagent (orchestrator).
//
// Per ronde:
//   1. bepaalt welke agents meedoen (aan/uit + gewicht uit de database),
//   2. plant de volgorde op basis van `dependsOn` (zelfde niveau = parallel),
//   3. voert elke agent uit met time-out en eigen foutafhandeling
//      (agents met usesAI: true gaan via de AI-wachtrij, één tegelijk),
//   4. bewaart elk resultaat en elke fout,
//   5. combineert de deelscores en meldt welke agents ontbraken.
// Eén kapotte agent blokkeert de rest nooit.
import { normalizeResult } from './agentContract.js';
import { planExecution } from './plan.js';
import { withTimeout, TimeoutError } from './timeout.js';
import { aggregateScores } from '../scoring/aggregate.js';
import { buildSignals } from '../scoring/engine.js';

const FAILED = new Set(['error', 'timeout', 'skipped', 'invalid']);

export function createNova({
  agents,
  loadErrors = [],
  agentSettingsRepo,
  runsRepo,
  heartbeat,
  onRound = null,
  aiQueue,
  candlesRepo = null,
  marketRepo = null,
  pulseRepo = null,
  signalsRepo = null,
  reporter = null,
  learning = null,
  sources = null,
  config,
  log,
  defaultTimeoutMs = 120_000,
  maxWeight = 3,
}) {
  const byName = new Map(agents.map((a) => [a.name, a]));
  let current = null; // { runId, startedAt, statuses }

  function settingsFor(agent) {
    const s = agentSettingsRepo.get(agent.name);
    // Agents zonder eigen defaultWeight starten met newAgentWeight uit config/scoring.yaml.
    const def = agent.defaultWeightExplicit === false ? (config?.scoring?.newAgentWeight ?? agent.defaultWeight) : agent.defaultWeight;
    return { enabled: s ? !!s.enabled : true, weight: s ? s.weight : def };
  }

  /** Geleerde vermenigvuldigers voor een agent (fase 8), per segment waar iets geleerd is. */
  function learnedFor(name) {
    const m = learning?.activeModel()?.params?.multipliers ?? {};
    const out = {};
    for (const [seg, knobs] of Object.entries(m)) if (Number.isFinite(knobs[`agent.${name}`])) out[seg] = knobs[`agent.${name}`];
    return out;
  }

  function listAgents() {
    return agents.map((a) => {
      const s = settingsFor(a);
      const stats = runsRepo.recentStats(a.name);
      return {
        name: a.name,
        description: a.description,
        icon: a.icon,
        schedule: a.schedule,
        dependsOn: a.dependsOn,
        usesAI: a.usesAI,
        timeoutMs: a.timeoutMs ?? defaultTimeoutMs,
        defaultWeight: a.defaultWeight,
        enabled: s.enabled,
        weight: s.weight,
        learned: learnedFor(a.name),
        running: current?.statuses.get(a.name) === 'running',
        lastRun: runsRepo.lastAgentRun(a.name),
        lastError: runsRepo.lastAgentError(a.name),
        recent: { runs: stats.total, failed: stats.failed ?? 0, avgDurationMs: stats.avg_ms ? Math.round(stats.avg_ms) : null },
      };
    });
  }

  function updateAgent(name, { enabled, weight }) {
    const agent = byName.get(name);
    if (!agent) return null;
    const s = settingsFor(agent);
    const next = {
      name,
      enabled: enabled ?? s.enabled,
      weight: weight === undefined ? s.weight : Math.min(maxWeight, Math.max(0, weight)),
    };
    agentSettingsRepo.save(next);
    log.info('Agent-instelling gewijzigd', next);
    return next;
  }

  async function runAgent(agent, ctxBase, statuses, results, runId) {
    const record = (row) => runsRepo.recordAgentRun({ runId, agent: agent.name, ...row });

    const badDep = agent.dependsOn.find((d) => statuses.get(d) !== 'ok');
    if (badDep) {
      const why = statuses.get(badDep) === 'disabled' ? 'staat uit' : `is niet gelukt (${statuses.get(badDep) ?? 'niet gepland'})`;
      statuses.set(agent.name, 'skipped');
      record({ status: 'skipped', error: `Overgeslagen: afhankelijkheid "${badDep}" ${why}.` });
      return;
    }

    statuses.set(agent.name, 'running');
    const startedAt = Date.now();
    const timeoutMs = agent.timeoutMs ?? defaultTimeoutMs;
    const childLog = log.child(agent.name);
    const exec = () =>
      withTimeout(
        (signal) =>
          agent.run({
            ...ctxBase,
            // Enkel de resultaten van de eigen afhankelijkheden (onveranderbaar).
            results: Object.freeze(
              Object.fromEntries([...agent.dependsOn, ...(agent.optionalDeps ?? [])].map((d) => [d, results[d] ?? null])),
            ),
            log: childLog,
            signal,
          }),
        timeoutMs,
        `Agent ${agent.name}`,
      );

    try {
      const raw = agent.usesAI ? await aiQueue.enqueue(exec, { label: `agent:${agent.name}`, timeoutMs: timeoutMs + 1000 }) : await exec();
      const result = normalizeResult(raw);
      results[agent.name] = Object.freeze(result);
      runsRepo.saveResults(runId, agent.name, result.coins);
      statuses.set(agent.name, 'ok');
      record({
        status: 'ok',
        startedAt,
        finishedAt: Date.now(),
        durationMs: Date.now() - startedAt,
        meta: { ...result.meta, coinCount: Object.keys(result.coins).length },
      });
    } catch (err) {
      const status = err instanceof TimeoutError ? 'timeout' : 'error';
      statuses.set(agent.name, status);
      childLog.error('Agent mislukt', { err });
      record({ status, startedAt, finishedAt: Date.now(), durationMs: Date.now() - startedAt, error: err.message?.slice(0, 500) ?? String(err) });
    }
  }

  async function execute(runId, plan, disabled, coins, full) {
    const statuses = current.statuses;
    const results = {};
    // Het geleerde model (fase 8) geldt voor de hele ronde, ook als de leer-job intussen een nieuwe versie maakt.
    const model = learning?.activeModel() ?? undefined;
    const ctxBase = Object.freeze({ runId, coins, config, now: Date.now(), candles: candlesRepo, market: marketRepo, pulse: pulseRepo, sources, model });

    for (const name of disabled) {
      statuses.set(name, 'disabled');
      runsRepo.recordAgentRun({ runId, agent: name, status: 'disabled' });
    }
    for (const { name, reason } of plan.invalid) {
      statuses.set(name, 'invalid');
      runsRepo.recordAgentRun({ runId, agent: name, status: 'invalid', error: reason });
    }
    for (const level of plan.levels) {
      const runnable = level.filter((n) => !disabled.has(n));
      await Promise.all(runnable.map((n) => runAgent(byName.get(n), ctxBase, statuses, results, runId)));
    }

    const participating = [...statuses.entries()].filter(([, s]) => s !== 'disabled');
    const missing = participating.filter(([, s]) => FAILED.has(s)).map(([n, s]) => ({ agent: n, status: s }));
    const weights = Object.fromEntries(participating.map(([n]) => [n, settingsFor(byName.get(n) ?? { defaultWeight: 0, name: n }).weight]));
    const okCount = participating.length - missing.length;
    const status = missing.length === 0 ? 'ok' : okCount > 0 ? 'partial' : 'failed';
    let signals = null;
    if (full && signalsRepo) {
      // Volledige ronde: het scoringsmodel maakt per munt een signaal (advies, niveaus, redenen).
      signals = buildSignals({ results, weights, coinsConfig: config.coins.coins, scoring: config.scoring, model });
      signalsRepo.saveRun(runId, Date.now(), signals);
    }
    const summary = {
      coins: signals
        ? Object.fromEntries(
            signals.map((s) => [s.coin, { advice: s.advice, score: s.score, confidence: s.confidence, risk: s.risk, missing: s.missing }]),
          )
        : aggregateScores(results, weights),
      agents: Object.fromEntries(statuses),
    };
    runsRepo.finishRun(runId, { status, missing, summary });
    return { runId, status, missing, summary, signalCount: signals?.length ?? 0 };
  }

  /**
   * Start een ronde. Geeft meteen { runId, done } terug; `done` is een promise met het resultaat.
   * @param {{ trigger?: string, only?: string[] | null }} [opts] only = enkel deze agents (+ afhankelijkheden)
   */
  function startRound({ trigger = 'handmatig', only = null } = {}) {
    if (current) return { busy: true, runId: current.runId };

    const enabledNames = agents.filter((a) => settingsFor(a).enabled).map((a) => a.name);
    const targets = only ? only.filter((n) => byName.has(n) && enabledNames.includes(n)) : enabledNames;
    if (!targets.length) return { empty: true, reason: only ? 'Gevraagde agent(s) staan uit of bestaan niet.' : 'Alle agents staan uit.' };

    const plan = planExecution(byName, targets);
    const planned = [...plan.levels.flat(), ...plan.invalid.map((i) => i.name)];
    const disabled = new Set(planned.filter((n) => !enabledNames.includes(n)));
    const coins = config.coins.coins.map((c) => c.symbol);

    const runId = runsRepo.startRun(trigger, planned);
    current = { runId, startedAt: Date.now(), statuses: new Map() };
    log.info('Ronde gestart', { runId, trigger, agents: planned });

    const done = execute(runId, plan, disabled, coins, only === null)
      .then((res) => {
        heartbeat?.ok('nova.ronde', Date.now() - current.startedAt);
        log.info('Ronde klaar', { runId, status: res.status, missing: res.missing });
        // Het rapport (traag, via Ollama) loopt ná de ronde, buiten de lock: de volgende ronde hoeft er niet op te wachten.
        if (res.signalCount && reporter) reporter.schedule(runId);
        // Meldingen (Telegram) buiten de ronde en nooit blokkerend: een fout daar mag de ronde niet raken.
        if (res.signalCount && onRound)
          Promise.resolve()
            .then(() => onRound(res))
            .catch((err) => log.error('Meldingen na de ronde mislukt', { runId, err }));
        return res;
      })
      .catch((err) => {
        // Onverwachte fout in Nova zelf (niet in een agent).
        log.error('Ronde mislukt', { runId, err });
        heartbeat?.fail('nova.ronde', err.message);
        runsRepo.finishRun(runId, { status: 'failed', missing: [], summary: { error: err.message } });
        return { runId, status: 'failed', error: err.message };
      })
      .finally(() => {
        current = null;
      });
    return { runId, done };
  }

  /** Start een ronde en wacht tot ze klaar is (voor de planner en tests). */
  async function runRound(opts) {
    const started = startRound(opts);
    if (started.busy) return { skipped: true, reason: 'Er loopt al een ronde.', runId: started.runId };
    if (started.empty) return { skipped: true, reason: started.reason };
    return started.done;
  }

  return {
    agents,
    loadErrors,
    listAgents,
    updateAgent,
    hasAgent: (name) => byName.has(name),
    startRound,
    runRound,
    current: () => current && { runId: current.runId, startedAt: current.startedAt, agents: Object.fromEntries(current.statuses) },
  };
}
