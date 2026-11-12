import { Router } from 'express';
import { z } from 'zod';
import { buildAgentPanel } from '../core/agentPanel.js';

const UpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    weight: z.number().min(0).max(10).optional(),
  })
  .strict()
  .refine((v) => v.enabled !== undefined || v.weight !== undefined, 'Niets om te wijzigen.');

export function createAgentsRouter({ nova, runsRepo, signalsRepo, reporter }) {
  const router = Router();

  // Agent-paneel: wat doet elke persona nu en wat concludeert hij?
  router.get('/panel', (req, res) => res.json(buildAgentPanel({ nova, runsRepo, signalsRepo, reporter })));

  router.get('/', (req, res) => {
    res.json({ agents: nova.listAgents(), loadErrors: nova.loadErrors, current: nova.current() });
  });

  router.patch('/:name', (req, res) => {
    if (!nova.hasAgent(req.params.name)) return res.status(404).json({ error: 'Onbekende agent.' });
    const parsed = UpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Ongeldige invoer.' });
    res.json({ agent: nova.updateAgent(req.params.name, parsed.data) });
  });

  return router;
}
