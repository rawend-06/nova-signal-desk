import { Router } from 'express';
import { z } from 'zod';

const UpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    weight: z.number().min(0).max(10).optional(),
  })
  .strict()
  .refine((v) => v.enabled !== undefined || v.weight !== undefined, 'Niets om te wijzigen.');

export function createAgentsRouter({ nova }) {
  const router = Router();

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
