// Achtergrondtaken (cron, tijdzone Europe/Brussels). Elke taak schrijft een hartslag weg.
import { Cron } from 'croner';

/** Langste tijd tussen twee uitvoeringen in de komende planning (voor "is de taak te laat?"). */
function intervalOf(job) {
  const runs = job.nextRuns(4);
  let max = 0;
  for (let i = 1; i < runs.length; i++) max = Math.max(max, runs[i] - runs[i - 1]);
  return max || null;
}

export function createScheduler({ timezone = 'Europe/Brussels', heartbeatsRepo, log }) {
  const jobs = [];
  const errors = [];

  function add(name, pattern, fn) {
    try {
      const job = new Cron(pattern, { name, timezone, protect: true }, async () => {
        const started = Date.now();
        try {
          const res = await fn();
          if (res?.skipped) log.info('Taak overgeslagen', { task: name, reason: res.reason });
          else heartbeatsRepo.ok(name, Date.now() - started);
        } catch (err) {
          heartbeatsRepo.fail(name, err.message ?? err);
          log.error('Taak mislukt', { task: name, err });
        }
      });
      jobs.push({ name, pattern, job });
    } catch (err) {
      errors.push({ name, pattern, error: err.message });
      log.error('Ongeldige planning', { task: name, pattern, err });
    }
  }

  return {
    add,
    list: () =>
      jobs.map(({ name, pattern, job }) => ({
        name,
        pattern,
        nextRun: job.nextRun()?.getTime() ?? null,
        intervalMs: intervalOf(job),
        running: job.isBusy(),
      })),
    errors: () => errors,
    stopAll: () => jobs.forEach(({ job }) => job.stop()),
  };
}
