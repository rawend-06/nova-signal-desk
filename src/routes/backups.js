// Back-ups (fase B): overzicht, nu maken, downloaden en terugzetten. Alleen na login.
import { Router } from 'express';
import { z } from 'zod';

const RestoreSchema = z.object({ confirm: z.string() });

export function createBackupsRouter(ctx) {
  const { backup, env } = ctx;
  const log = ctx.log.child('back-up');
  // ctx.requestRestart wordt pas door server.js gezet (na het bouwen van de app): niet hier uitpakken.
  const router = Router();

  router.get('/', (req, res) => {
    res.json({
      dir: backup.dir,
      cron: env.BACKUP_CRON,
      pending: backup.pending(),
      canRestart: typeof ctx.requestRestart === 'function',
      files: backup.list(),
    });
  });

  router.post('/', async (req, res) => {
    try {
      const result = await backup.runNow();
      res.json({ ok: true, name: result.name });
    } catch (err) {
      log.error('Handmatige back-up mislukt', { err });
      res.status(500).json({ error: `Back-up mislukt: ${err.message}` });
    }
  });

  // Let op: het bestand bevat al je gegevens (ook de wachtwoord-hash). Bewaar het veilig.
  router.get('/:name/download', (req, res, next) => {
    const file = backup.fileFor(req.params.name);
    if (!file) return res.status(404).json({ error: 'Deze back-up bestaat niet (meer).' });
    log.info('Back-up gedownload', { backup: req.params.name, ip: req.ip });
    res.download(file, req.params.name, { dotfiles: 'allow', cacheControl: false }, (err) => {
      if (err && !res.headersSent) next(err);
    });
  });

  // Terugzetten: klaarzetten en herstarten; het eigenlijke herstel gebeurt bij het opstarten.
  router.post('/:name/restore', (req, res) => {
    const { name } = req.params;
    const parsed = RestoreSchema.safeParse(req.body ?? {});
    if (!parsed.success || parsed.data.confirm !== name) return res.status(400).json({ error: 'Bevestig welke back-up je wil terugzetten.' });
    if (!backup.fileFor(name)) return res.status(404).json({ error: 'Deze back-up bestaat niet (meer).' });
    try {
      backup.stageRestore(name);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    log.warn('Herstel klaargezet', { backup: name, ip: req.ip });
    const restarting = typeof ctx.requestRestart === 'function';
    if (restarting) res.on('finish', () => ctx.requestRestart());
    res.json({ ok: true, restarting });
  });

  return router;
}
