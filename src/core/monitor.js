// Hartslag-bewaking (fase 14, punt 3). Elke minuut:
//   • taken: heeft elke achtergrondtaak op tijd gelopen? (verwacht interval uit de cron-planning)
//   • bronnen: faalt een databron al langer dan de ingestelde tijd?
//   • Ollama: reageert de AI nog?   • schijf: bijna vol?   • database: bereikbaar?
// Een probleem wordt hooguit één keer gemeld (Telegram) en daarna één keer als het opgelost is.
// De toestand staat in de database (monitor_state), dus een herstart van de app geeft geen dubbele meldingen.
import { diskInfo as realDiskInfo } from './disk.js';

const MIN = 60_000;
export const SELF = 'bewaking.hartslag';
const LEVEL_ORDER = { bad: 0, warn: 1, good: 2 };

const fmtAge = (ms) => {
  const m = Math.round(ms / MIN);
  if (m < 90) return `${m} min`;
  const h = m / 60;
  return h < 48 ? `${Math.round(h * 10) / 10} uur` : `${Math.round(h / 24)} dagen`;
};
const fmtWhen = (ts) => new Intl.DateTimeFormat('nl-BE', { dateStyle: 'short', timeStyle: 'short' }).format(ts);

export function createMonitor({
  heartbeatsRepo,
  repo,
  scheduler,
  ollama,
  db,
  notifier,
  log,
  dataDir,
  startedAt = Date.now(),
  settings = {},
  now = Date.now,
  diskInfo = realDiskInfo,
}) {
  const cfg = { sourceFailMinutes: 60, ollamaMinutes: 5, diskPct: 90, diskMinFreeBytes: 500 * 1024 * 1024, retryMinutes: 5, ...settings };
  let lastChecks = null;
  let lastAt = null;
  let running = null;

  /** Beoordeelt alles. Geeft een lijst { key, group, label, level: good|warn|bad, rawBad, detail } terug. */
  async function evaluate() {
    const t = now();
    const states = new Map(repo.states().map((s) => [s.key, s]));
    const beats = new Map(heartbeatsRepo.all().map((h) => [h.task, h]));
    const checks = [];

    // ── Achtergrondtaken ──
    for (const job of scheduler.list()) {
      if (job.name === SELF) continue; // zichzelf kan de bewaking niet controleren (daarvoor dient /health extern)
      const hb = beats.get(job.name);
      const interval = job.intervalMs ?? 60 * MIN;
      const age = t - Math.max(hb?.lastOkAt ?? 0, startedAt);
      const limit = 2 * interval + 10 * MIN; // twee gemiste uitvoeringen + marge = probleem
      const failing = hb?.lastErrorAt && (!hb.lastOkAt || hb.lastErrorAt > hb.lastOkAt);
      let level = 'good';
      let detail = hb?.lastOkAt ? `laatst gelukt: ${fmtAge(t - hb.lastOkAt)} geleden` : 'nog niet gelopen sinds de start';
      if (age > limit) {
        level = 'bad';
        detail = hb?.lastOkAt
          ? `al ${fmtAge(t - hb.lastOkAt)} niet gelukt (verwacht om de ${fmtAge(interval)})`
          : `nog nooit gelukt (verwacht om de ${fmtAge(interval)})`;
      } else if (age > 1.5 * interval + 5 * MIN || failing) {
        level = 'warn';
        detail = failing ? `laatste poging mislukt: ${hb.lastError ?? 'onbekende fout'}` : `loopt achter: ${detail}`;
      }
      checks.push({ key: `task:${job.name}`, group: 'taak', label: `Taak ${job.name}`, level, rawBad: level === 'bad', detail, lastOkAt: hb?.lastOkAt ?? null });
    }

    // ── Databronnen (hartslag "source.<naam>" uit de HTTP-client) ──
    for (const hb of [...beats.values()].filter((h) => h.task.startsWith('source.'))) {
      const name = hb.task.slice('source.'.length);
      const failing = hb.lastErrorAt && (!hb.lastOkAt || hb.lastErrorAt > hb.lastOkAt);
      let level = 'good';
      let detail = hb.lastOkAt ? `laatst gelukt: ${fmtAge(t - hb.lastOkAt)} geleden` : 'nog geen gegevens opgehaald';
      if (failing) {
        const downFor = t - Math.max(hb.lastOkAt ?? 0, startedAt);
        level = downFor > cfg.sourceFailMinutes * MIN ? 'bad' : 'warn';
        detail = `faalt${hb.lastOkAt ? ` sinds ${fmtAge(t - hb.lastOkAt)}` : ''}: ${hb.lastError ?? 'onbekende fout'}`;
      }
      checks.push({ key: `source:${name}`, group: 'bron', label: `Bron ${name}`, level, rawBad: level === 'bad', detail, lastOkAt: hb.lastOkAt });
    }

    // ── Ollama: pas een probleem als hij langer dan X minuten niet reageert ──
    {
      const o = await ollama.status({ maxAgeMs: 20_000 });
      const since = o.up ? null : (states.get('ollama')?.badSince ?? t);
      const long = since != null && t - since >= cfg.ollamaMinutes * MIN;
      checks.push({
        key: 'ollama',
        group: 'systeem',
        label: 'Ollama (lokale AI)',
        level: o.up ? 'good' : long ? 'bad' : 'warn',
        rawBad: !o.up,
        detail: o.up
          ? `bereikbaar (v${o.version})`
          : `reageert niet${long ? ` sinds ${fmtAge(t - since)}` : ''}: ${o.error ?? ''}. Rapporten en chat vallen terug op automatische teksten.`,
      });
    }

    // ── Schijf ──
    {
      const d = await diskInfo(dataDir);
      const wasBad = !!states.get('disk')?.alertedAt;
      const limit = wasBad ? cfg.diskPct - 2 : cfg.diskPct; // kleine marge zodat het niet heen en weer springt
      let level = 'good';
      let detail = 'onbekend';
      if (d) {
        const freeMb = Math.round(d.freeBytes / 1048576);
        detail = `${d.usedPct}% gebruikt, ${freeMb >= 1024 ? `${(freeMb / 1024).toFixed(1)} GB` : `${freeMb} MB`} vrij`;
        if (d.usedPct >= limit || d.freeBytes < cfg.diskMinFreeBytes) level = 'bad';
        else if (d.usedPct >= limit - 10) level = 'warn';
      }
      checks.push({ key: 'disk', group: 'systeem', label: 'Schijfruimte', level, rawBad: level === 'bad', detail });
    }

    // ── Database ──
    {
      let ok = false;
      let err = '';
      try {
        ok = db.prepare('SELECT 1').pluck().get() === 1;
      } catch (e) {
        err = e.message;
      }
      checks.push({ key: 'database', group: 'systeem', label: 'Database', level: ok ? 'good' : 'bad', rawBad: !ok, detail: ok ? 'bereikbaar' : `niet bereikbaar: ${err}` });
    }

    return checks;
  }

  /** Eén controle + meldingen (probleem / opgelost). */
  function tick() {
    if (running) return running;
    running = (async () => {
      const t = now();
      const checks = await evaluate();
      const states = new Map(repo.states().map((s) => [s.key, s]));
      const retry = cfg.retryMinutes * MIN;
      const canTry = (st) => !st?.attemptAt || t - st.attemptAt >= retry;

      for (const c of checks) {
        const st = states.get(c.key);
        if (c.rawBad) {
          const next = { key: c.key, badSince: st?.badSince ?? t, alertedAt: st?.alertedAt ?? null, attemptAt: st?.attemptAt ?? null, detail: c.detail };
          if (c.level === 'bad' && !next.alertedAt && canTry(st)) {
            const r = await notifier.notify({
              kind: 'monitor',
              key: `monitor:${c.key}:${next.badSince}`,
              text: `🔴 Probleem: ${c.label}\n${c.detail}\nSinds ${fmtWhen(next.badSince)}.`,
            });
            if (r === 'failed') next.attemptAt = t;
            else next.alertedAt = t;
          }
          repo.saveState(next);
        } else if (st) {
          // In orde (of nog maar een waarschuwing): was het gemeld, dan nu "opgelost".
          if (!st.alertedAt) repo.deleteState(c.key);
          else if (canTry(st)) {
            const since = st.badSince ?? st.alertedAt;
            const r = await notifier.notify({
              kind: 'monitor',
              key: `monitor:${c.key}:opgelost:${since}`,
              text: `🟢 Opgelost: ${c.label}\n${c.detail} (storing duurde ${fmtAge(t - since)}).`,
            });
            if (r === 'failed') repo.saveState({ ...st, badSince: null, attemptAt: t });
            else repo.deleteState(c.key);
          }
        }
      }
      // Opruimen: wat niet meer bewaakt wordt (bv. een verwijderde agent) mag geen toestand houden.
      const keys = new Set(checks.map((c) => c.key));
      for (const st of states.values()) if (!keys.has(st.key)) repo.deleteState(st.key);

      lastChecks = checks;
      lastAt = t;
      const bad = checks.filter((c) => c.level === 'bad');
      if (bad.length) log.warn('Bewaking: problemen', { count: bad.length, keys: bad.map((c) => c.key) });
      return checks;
    })().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    tick,
    evaluate,
    /** Resultaat van de laatste controle (null vóór de eerste). */
    last: () => lastChecks,
    lastAt: () => lastAt,
    /** Actuele lijst, gesorteerd op ernst (voor de Systeem-pagina). */
    async snapshot() {
      const checks = lastChecks && now() - lastAt < 2 * MIN ? lastChecks : await tick();
      return [...checks].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.label.localeCompare(b.label));
    },
  };
}
