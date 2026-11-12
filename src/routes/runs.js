import { Router } from 'express';
import { z } from 'zod';

const StartSchema = z
  .object({ only: z.array(z.string().regex(/^[a-z][a-z0-9-]{1,31}$/)).max(50).optional() })
  .strict();

export function createRunsRouter({ nova, runsRepo }) {
  const router = Router();

  // "Nu vernieuwen": start een ronde op de achtergrond en geef meteen het run-ID terug.
  router.post('/', (req, res) => {
    const parsed = StartSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Ongeldige invoer.' });
    const started = nova.startRound({ trigger: 'handmatig', only: parsed.data.only ?? null });
    if (started.busy) return res.status(409).json({ error: 'Er loopt al een analyse-ronde.', runId: started.runId });
    if (started.empty) return res.status(400).json({ error: started.reason });
    started.done.catch(() => {}); // fouten worden in Nova zelf afgehandeld en opgeslagen
    res.status(202).json({ runId: started.runId });
  });

  router.get('/', (req, res) => {
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    res.json({ runs: runsRepo.listRuns(limit), current: nova.current() });
  });

  router.get('/:id', (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Ongeldig run-ID.' });
    const run = runsRepo.getRun(id);
    if (!run) return res.status(404).json({ error: 'Ronde niet gevonden.' });
    res.json({ run, agents: runsRepo.agentRunsFor(id), results: runsRepo.resultsFor(id) });
  });

  return router;
}
