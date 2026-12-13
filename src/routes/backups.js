// Back-ups (fase B): overzicht, nu maken, downloaden en terugzetten. Alleen na login.
// Downloaden en terugzetten vragen opnieuw je wachtwoord (en 2FA-code): een back-up bevat al je gegevens.
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { createReauth, passwordField, codeField } from '../auth/reauth.js';

const DownloadSchema = z.object({ password: passwordField, code: codeField.optional() }).strict();
const RestoreSchema = DownloadSchema.extend({ confirm: z.string() });
const LINK_MS = 60_000; // zo lang is een downloadlink geldig

export function createBackupsRouter(ctx) {
  const { backup, env, usersRepo, twoFactor, loginLimiter } = ctx;
  const log = ctx.log.child('back-up');
  const reauth = createReauth({ usersRepo, twoFactor, loginLimiter, log });
  // Eenmalige downloadlinks: token → { name, session, expires }. Na een herstart vervallen ze vanzelf.
  const links = new Map();
  // ctx.requestRestart wordt pas door server.js gezet (na het bouwen van de app): niet hier uitpakken.
  const router = Router();

  router.get('/', (req, res) => {
    res.json({
      needsCode: twoFactor.enabled(usersRepo.findById(req.user.id)),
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

  // Stap 1: wachtwoord (en code) controleren en een eenmalige downloadlink geven.
  router.post('/:name/download', async (req, res) => {
    const { name } = req.params;
    const parsed = DownloadSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Ongeldige invoer.' });
    if (!backup.fileFor(name)) return res.status(404).json({ error: 'Deze back-up bestaat niet (meer).' });
    if (!(await reauth(req, res, parsed.data))) return;
    const now = Date.now();
    for (const [t, l] of links) if (l.expires < now) links.delete(t);
    const token = crypto.randomBytes(32).toString('base64url');
    links.set(token, { name, session: req.sessionIdHash, expires: now + LINK_MS });
    res.json({ url: `/api/backups/download/${token}` });
  });

  // Stap 2: de link werkt één keer, kort, en alleen in de sessie die hem vroeg.
  router.get('/download/:token', (req, res, next) => {
    const link = links.get(req.params.token);
    if (!link || link.session !== req.sessionIdHash || link.expires < Date.now())
      return res.status(403).json({ error: 'Deze downloadlink is niet (meer) geldig.' });
    links.delete(req.params.token);
    const file = backup.fileFor(link.name);
    if (!file) return res.status(404).json({ error: 'Deze back-up bestaat niet (meer).' });
    log.info('Back-up gedownload', { backup: link.name, ip: req.ip });
    res.download(file, link.name, { dotfiles: 'allow', cacheControl: false }, (err) => {
      if (err && !res.headersSent) next(err);
    });
  });

  // Terugzetten: klaarzetten en herstarten; het eigenlijke herstel gebeurt bij het opstarten.
  router.post('/:name/restore', async (req, res) => {
    const { name } = req.params;
    const parsed = RestoreSchema.safeParse(req.body ?? {});
    if (!parsed.success || parsed.data.confirm !== name)
      return res.status(400).json({ error: parsed.success ? 'Bevestig welke back-up je wil terugzetten.' : (parsed.error.issues[0]?.message ?? 'Ongeldige invoer.') });
    if (!backup.fileFor(name)) return res.status(404).json({ error: 'Deze back-up bestaat niet (meer).' });
    if (!(await reauth(req, res, parsed.data))) return;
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
