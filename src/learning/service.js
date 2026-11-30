// De leer-dienst (fase 8): houdt het actieve model bij, draait de nachtelijke leer-job,
// bewaart elke versie en zet op verzoek een oudere versie terug.
import { learn, thin } from './learner.js';
import { summaryText, changeSentence } from './explain.js';

const FOOTER = 'Geen financieel advies. Jij beslist.';

export function createLearning({ repo, config, log, notifier = null }) {
  const scoring = config.scoring;
  const L = scoring.learning;
  let cached = null;
  let running = false;

  function activeModel() {
    if (!cached) {
      const v = repo.active();
      // Hoort niet te gebeuren (migratie maakt versie 1), maar dan gewoon zonder aanpassingen verder.
      cached = Object.freeze(v ? { id: v.id, version: `v${v.id}`, params: v.params } : { id: 1, version: 'v1', params: { multipliers: {} } });
    }
    return cached;
  }

  async function announce(id, result) {
    if (!notifier) return;
    const top = [...result.changes].sort((a, b) => Math.abs(b.to / b.from - 1) - Math.abs(a.to / a.from - 1)).slice(0, 3);
    const text = [
      `🧠 Nova heeft iets geleerd (modelversie v${id})`,
      ...top.map((c) => `• ${changeSentence(c)}`),
      result.changes.length > 3 ? `… en ${result.changes.length - 3} kleinere aanpassing(en).` : null,
      `Getest op ${result.metrics.test} signalen die het model niet gezien had. Bekijk alles of zet terug op de pagina "Geleerd".`,
      '',
      FOOTER,
    ]
      .filter((l) => l != null)
      .join('\n');
    await notifier.notify({ kind: 'learning', key: `learning:v${id}`, text, cooldownMs: 0 }).catch((err) => log.warn('Leermelding niet verstuurd', { err }));
  }

  /** De nachtelijke leer-job (ook via de knop "Nu leren"). */
  async function run({ now = Date.now(), trigger = 'planning' } = {}) {
    if (running) return { skipped: true, reason: 'De leer-job loopt al.' };
    running = true;
    try {
      if (repo.isPaused()) {
        repo.log({ ts: now, status: 'gepauzeerd', message: 'Leren staat op pauze: niets aangepast.' });
        return { status: 'gepauzeerd' };
      }
      const current = repo.active() ?? { id: 1, params: { multipliers: {} } };
      const samples = repo.samples(L.horizonHours, (rows) => thin(rows, L.horizonHours));
      const feedback = repo.feedbackForLearning();
      const result = learn({ samples, feedback, current, scoring });
      const details = {
        trigger,
        horizonHours: L.horizonHours,
        samples: result.samples,
        withoutFeatures: repo.withoutFeatures(L.horizonHours),
        feedback: feedback.length,
        metrics: result.metrics ?? null,
        changes: result.changes ?? [],
        insights: result.insights,
      };
      let modelId = null;
      const summary = summaryText(result);
      if (result.status === 'overgenomen') {
        modelId = repo.activateNew({
          ts: now,
          source: 'leren',
          parentId: current.id,
          params: result.params,
          metrics: result.metrics,
          changes: result.changes,
          summary,
        });
        cached = null;
        log.info('Nieuw model overgenomen', { version: `v${modelId}`, changes: result.changes.length, oldIc: result.metrics.oldIc, newIc: result.metrics.newIc });
        await announce(modelId, result);
      } else log.info('Leer-job klaar', { status: result.status, samples: result.samples });
      repo.log({ ts: now, status: result.status, modelId, message: result.message, summary, details });
      return { status: result.status, modelId, message: result.message };
    } catch (err) {
      log.error('Leer-job mislukt', { err });
      repo.log({ ts: now, status: 'fout', message: `De leer-job is mislukt: ${String(err.message ?? err).slice(0, 300)}` });
      throw err;
    } finally {
      running = false;
    }
  }

  /** Zet een oudere versie terug door ze als nieuwe versie actief te maken (de geschiedenis blijft volledig). */
  function rollback(versionId, now = Date.now()) {
    const target = repo.get(versionId);
    if (!target) return { error: 'Onbekende modelversie.', status: 404 };
    const current = repo.active();
    if (current?.id === target.id) return { error: 'Deze versie is al actief.', status: 409 };
    // Na terugzetten pas opnieuw leren met NIEUWE metingen, anders leert hij meteen hetzelfde opnieuw.
    const dataUntil = Math.max(current?.params?.dataUntil ?? 0, target.params?.dataUntil ?? 0) || null;
    const id = repo.activateNew({
      ts: now,
      source: 'terugzetten',
      parentId: target.id,
      params: { ...target.params, dataUntil },
      summary: `Teruggezet naar versie v${target.id} (op jouw verzoek). Opnieuw leren gebeurt pas na ${L.minNewSamples} nieuwe metingen.`,
    });
    cached = null;
    repo.log({ ts: now, status: 'teruggezet', modelId: id, message: `Model teruggezet naar versie v${target.id} (nieuwe versie v${id}).` });
    log.info('Model teruggezet', { to: `v${target.id}`, version: `v${id}` });
    return { id, version: `v${id}`, from: current?.id ?? null, to: target.id };
  }

  function setPaused(paused, now = Date.now()) {
    repo.setPaused(paused);
    repo.log({ ts: now, status: paused ? 'gepauzeerd' : 'hervat', message: paused ? 'Leren op pauze gezet (op jouw verzoek).' : 'Leren hervat (op jouw verzoek).' });
    return { paused: !!paused };
  }

  return {
    activeModel,
    run,
    rollback,
    setPaused,
    isPaused: () => repo.isPaused(),
    isRunning: () => running,
  };
}
