// Het rapport van Nova (fase 4): na elke volledige ronde, buiten de ronde-lock, via de AI-wachtrij.
//
//  • De AI (Ollama, lage temperatuur) krijgt compacte JSON met de berekende cijfers en schrijft alleen uitleg.
//  • Elk antwoord wordt gecontroleerd: vast JSON-formaat, geen cijfers die niet in de invoer stonden, geen ander
//    advies. Fout → één keer opnieuw met de foutmelding erbij; daarna automatische tekst (template).
//  • Cache: is de score van een munt nauwelijks veranderd (zelfde advies), dan hergebruiken we de vorige uitleg.
//  • Zuinig: hooguit `report.maxCoinReports` munten per ronde met AI (eerst de opvallendste); de rest krijgt
//    een automatische tekst. Draait Ollama niet, dan wordt alles template — de app werkt gewoon verder.
import { AI_PRIORITY } from './aiQueue.js';
import { confidenceLevel } from '../scoring/engine.js';
import { allowedNumbers, checkText } from '../llm/validateOutput.js';
import { coinInput, coinTemplate, overviewInput, overviewTemplate } from '../llm/templates.js';

const SYSTEM = `Je bent Nova, een nuchtere crypto-analist. Je schrijft in helder, eenvoudig Nederlands.
Regels:
- Gebruik UITSLUITEND cijfers die letterlijk in de JSON-invoer staan. Verzin nooit koersen, percentages of data.
- Het advies staat vast en komt uit een rekenmodel. Herhaal het, spreek het nooit tegen en geef geen ander advies.
- Geen beloftes ("gaat stijgen"), geen hype, geen disclaimers. Kort en concreet.
- Antwoord ALLEEN met JSON in het gevraagde formaat.`;

const COIN_SCHEMA = { type: 'object', properties: { uitleg: { type: 'string' } }, required: ['uitleg'] };
const OVERVIEW_SCHEMA = {
  type: 'object',
  properties: { samenvatting: { type: 'string' }, kansen: { type: 'string' }, risicos: { type: 'string' } },
  required: ['samenvatting', 'kansen', 'risicos'],
};

export function createReporter({ ollama, aiQueue, signalsRepo, reportsRepo, marketRepo, config, log, heartbeat }) {
  const R = config.scoring.report;
  let requested = null; // laatste runId die een rapport vraagt
  let running = null; // { runId, startedAt, done, total }
  let last = null; // samenvatting van het laatste rapport
  let loop = null;

  /** Vraagt de AI om tekst; controleert en probeert één keer opnieuw. Gooit een fout als het niet lukt. */
  async function aiText({ label, input, schema, keys, advice, maxTokens }) {
    const allowed = allowedNumbers(input);
    const messages = [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content:
          (keys.length === 1
            ? 'Schrijf in 2 tot 4 zinnen waarom deze munt dit advies krijgt, met de belangrijkste redenen en (als ze er zijn) de niveaus. Formaat: {"uitleg": "..."}'
            : 'Schrijf een kort marktrapport. "samenvatting": 2–3 zinnen over de markt en de verdeling van de adviezen; "kansen": 1–3 zinnen over de munten met KOPEN OVERWEGEN (of dat er geen zijn); "risicos": 1–3 zinnen over VERMIJDEN en de grootste risico\'s. Formaat: {"samenvatting": "...", "kansen": "...", "risicos": "..."}') +
          `\n\nInvoer:\n${JSON.stringify(input)}`,
      },
    ];
    let lastProblems = [];
    let durationMs = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await aiQueue.enqueue(
        (signal) => ollama.chat({ messages, format: schema, temperature: R.temperature, maxTokens, signal }),
        { label, priority: AI_PRIORITY.report },
      );
      durationMs += res.durationMs;
      let parsed = null;
      try {
        parsed = JSON.parse(res.content);
      } catch {
        lastProblems = ['geen geldige JSON'];
      }
      if (parsed) {
        lastProblems = [];
        for (const k of keys) {
          if (typeof parsed[k] !== 'string') lastProblems.push(`veld "${k}" ontbreekt`);
          else lastProblems.push(...checkText(parsed[k], { allowed, advice, minLength: 20, maxLength: 900 }).map((p) => `${k}: ${p}`));
        }
        if (!lastProblems.length) return { text: Object.fromEntries(keys.map((k) => [k, parsed[k].trim()])), durationMs, model: res.model };
      }
      messages.push({ role: 'assistant', content: res.content.slice(0, 2000) });
      messages.push({ role: 'user', content: `Je antwoord had problemen: ${lastProblems.join('; ')}. Probeer opnieuw. Gebruik alleen cijfers uit de invoer en het gevraagde JSON-formaat.` });
    }
    const err = new Error(`AI-tekst afgekeurd: ${lastProblems.join('; ')}`);
    err.rejected = true;
    err.durationMs = durationMs;
    throw err;
  }

  async function generate(runId) {
    const signals = signalsRepo.forRun(runId).map((s) => ({ ...s, confidenceLevel: confidenceLevel(s.confidence, config.scoring.confidenceLevels) }));
    if (!signals.length) return null;
    const started = Date.now();
    running = { runId, startedAt: started, done: 0, total: signals.length + 1 };
    reportsRepo.clearRun(runId); // opnieuw genereren = vervangen

    const st = await ollama.status().catch((err) => ({ up: false, error: err.message }));
    let aiOk = st.up && st.modelInstalled !== false;
    let aiNote = aiOk ? null : st.up ? `Model ${st.model} is niet geïnstalleerd (ollama pull ${st.model}).` : 'Ollama is niet bereikbaar.';
    let aiErrors = 0;
    const counts = { ai: 0, template: 0, cache: 0, rejected: 0 };

    const useAi = async (fn, fallback, meta) => {
      if (!aiOk) return { ...fallback(), note: aiNote };
      try {
        const r = await fn();
        aiErrors = 0;
        counts.ai++;
        return { source: 'ai', text: r.text, model: r.model, durationMs: r.durationMs };
      } catch (err) {
        if (err.rejected) counts.rejected++;
        else if (++aiErrors >= 2) {
          // Twee technische fouten na elkaar: Ollama hapert → rest van deze ronde zonder AI.
          aiOk = false;
          aiNote = `AI tijdelijk uitgeschakeld voor deze ronde: ${err.message}`;
        }
        log.warn('Rapport: AI-tekst niet gebruikt', { runId, ...meta, err: err.message });
        return { ...fallback(), note: err.message.slice(0, 300), durationMs: err.durationMs ?? null };
      }
    };

    // ── Overzicht ──
    const global = marketRepo?.latestGlobal() ?? null;
    const ov = await useAi(
      () => aiText({ label: 'rapport:overzicht', input: overviewInput(signals, global), schema: OVERVIEW_SCHEMA, keys: ['samenvatting', 'kansen', 'risicos'], advice: null, maxTokens: 500 }),
      () => ({ source: 'template', text: overviewTemplate(signals, global) }),
      { scope: 'overzicht' },
    );
    if (ov.source === 'template') counts.template++;
    reportsRepo.save({ runId, coin: null, ts: Date.now(), ...ov });
    running.done++;

    // ── Per munt: welke krijgen een AI-uitleg? De opvallendste eerst. ──
    const changed = (s) => signalsRepo.previous(s.coin, runId)?.advice !== s.advice;
    const candidates = signals
      .filter((s) => s.advice !== 'WACHTEN' || changed(s))
      .sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
      .slice(0, R.maxCoinReports)
      .map((s) => s.coin);

    for (const s of signals) {
      const input = coinInput(s);
      const prev = reportsRepo.latestForCoin(s.coin, runId);
      const fresh = prev && Date.now() - prev.ts < R.cacheMaxAgeHours * 3_600_000;
      const similar = prev && prev.advice === s.advice && prev.score != null && Math.abs(prev.score - s.score) < R.cacheScoreDelta;
      let row;
      // De oude uitleg mag de vorige score noemen (verschil is klein), maar alle andere cijfers (niveaus!) moeten nog kloppen.
      const stillValid = () => !checkText(prev.text.uitleg, { allowed: [...allowedNumbers(input), prev.score, Math.abs(prev.score)], advice: s.advice }).length;
      if (fresh && similar && (prev.source === 'ai' || prev.source === 'cache') && stillValid()) {
        row = { source: 'cache', text: prev.text, model: prev.model, note: `hergebruikt uit ronde ${prev.runId}` };
        counts.cache++;
      } else if (candidates.includes(s.coin)) {
        row = await useAi(
          () => aiText({ label: `rapport:${s.coin}`, input, schema: COIN_SCHEMA, keys: ['uitleg'], advice: s.advice, maxTokens: 300 }),
          () => ({ source: 'template', text: coinTemplate(s) }),
          { coin: s.coin },
        );
        if (row.source === 'template') counts.template++;
      } else {
        row = { source: 'template', text: coinTemplate(s), note: 'automatische tekst (zuinige modus)' };
        counts.template++;
      }
      reportsRepo.save({ runId, coin: s.coin, ts: Date.now(), advice: s.advice, score: s.score, ...row });
      running.done++;
    }

    last = { runId, finishedAt: Date.now(), durationMs: Date.now() - started, ...counts, aiNote };
    heartbeat?.ok('nova.rapport', last.durationMs);
    log.info('Rapport klaar', last);
    return last;
  }

  async function drain() {
    while (requested != null) {
      const runId = requested;
      requested = null;
      try {
        await generate(runId);
      } catch (err) {
        heartbeat?.fail('nova.rapport', err.message);
        log.error('Rapport mislukt', { runId, err });
        last = { runId, finishedAt: Date.now(), error: err.message };
      } finally {
        running = null;
      }
    }
    loop = null;
  }

  return {
    /** Vraagt een rapport voor deze ronde. Loopt er al één, dan volgt alleen de nieuwste ronde daarna. */
    schedule(runId) {
      requested = runId;
      loop ??= drain();
      return loop;
    },
    generate,
    status: () => ({ running: running && { ...running }, queued: requested, last }),
    idle: () => loop ?? Promise.resolve(),
  };
}
