// De Express-app: beveiligingsheaders, sessies, CSRF, API-routes en de PWA.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { apiRateLimit, csrfProtection, originCheck, requireAuth } from './auth/security.js';
import { createAuthRouter } from './routes/auth.js';
import { createAgentsRouter } from './routes/agents.js';
import { createMarketRouter } from './routes/market.js';
import { createPulseRouter } from './routes/pulse.js';
import { createAccuracyRouter } from './routes/accuracy.js';
import { createSignalsRouter } from './routes/signals.js';
import { createOverviewRouter } from './routes/overview.js';
import { createCoinsRouter } from './routes/coins.js';
import { createChatRouter } from './routes/chat.js';
import { createRunsRouter } from './routes/runs.js';
import { createHealthHandler, createSystemRouter } from './routes/system.js';
import { createNotificationsRouter } from './routes/notifications.js';
import { createBackupsRouter } from './routes/backups.js';
import { createLearningRouter, createFeedbackRouter } from './routes/learning.js';
import { createPortfolioRouter } from './routes/portfolio.js';
import { createSecurityRouter } from './routes/security.js';
import { createPaperRouter, createLimitsRouter, createGuardRouter } from './routes/protection.js';
import { createPushRouter } from './routes/push.js';
import { createScamRouter, createSizingRouter, createWatchRouter, createJournalRouter, createTaxRouter, createWeeklyRouter } from './routes/extras.js';
import { createDiscoveryRouter, createTokenRouter } from './routes/discovery.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const NODE_MODULES = path.join(ROOT, 'node_modules');

// Front-end bibliotheken, rechtstreeks uit node_modules (vaste versies via package-lock).
const VENDOR_FILES = {
  'preact.mjs': 'preact/dist/preact.mjs',
  'hooks.mjs': 'preact/hooks/dist/hooks.mjs',
  'htm.mjs': 'htm/dist/htm.mjs',
  'lightweight-charts.mjs': 'lightweight-charts/dist/lightweight-charts.standalone.production.mjs',
};

export function createApp(ctx) {
  const { env, log, sessions } = ctx;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  // Nonce per verzoek voor de inline import-map (strikte CSP zonder 'unsafe-inline').
  app.use((req, res, next) => {
    res.locals.nonce = crypto.randomBytes(16).toString('base64');
    next();
  });

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", (req, res) => `'nonce-${res.locals.nonce}'`],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          workerSrc: ["'self'"],
          manifestSrc: ["'self'"],
          upgradeInsecureRequests: env.COOKIE_SECURE ? [] : null,
        },
      },
      strictTransportSecurity: env.COOKIE_SECURE ? { maxAge: 15552000, includeSubDomains: false } : false,
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'same-origin' },
    }),
  );

  app.get('/health', createHealthHandler(ctx));

  // ── API ──
  const api = express.Router();
  api.use(apiRateLimit({ perMinute: 300 }));
  // Eerst de sessie, dan pas de inhoud inlezen: alleen wie echt ingelogd is mag in de chat een afbeelding
  // meesturen (max. 4 MB, als base64 ≈ 5,4 MB); voor al de rest geldt de kleine limiet.
  api.use(sessions.middleware);
  const bigJson = express.json({ limit: '6mb' });
  api.use('/chat', (req, res, next) => (req.user ? bigJson(req, res, next) : next()));
  api.use(express.json({ limit: '100kb' }));
  api.use(originCheck({ publicOrigin: env.PUBLIC_ORIGIN }));
  api.use(csrfProtection({ exempt: ['/auth/login'] }));
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use('/auth', createAuthRouter({ ...ctx, log: log.child('auth') }));
  api.use(requireAuth);
  api.use('/security', createSecurityRouter({ ...ctx, log: log.child('beveiliging') }));
  api.use('/agents', createAgentsRouter({ ...ctx, signalsRepo: ctx.shownSignals }));
  api.use('/runs', createRunsRouter(ctx));
  api.use('/market', createMarketRouter(ctx));
  api.use('/pulse', createPulseRouter(ctx));
  // Wat de gebruiker ziet: tijdens een verlieslimiet-pauze zonder koopsignalen.
  const shown = { ...ctx, signalsRepo: ctx.shownSignals };
  api.use('/signals', createSignalsRouter(shown));
  api.use('/overview', createOverviewRouter(shown));
  api.use('/coins', createCoinsRouter(shown));
  api.use('/chat', createChatRouter(ctx));
  api.use('/accuracy', createAccuracyRouter(ctx));
  api.use('/notifications', createNotificationsRouter(ctx));
  api.use('/system', createSystemRouter(ctx));
  api.use('/backups', createBackupsRouter(ctx));
  api.use('/learning', createLearningRouter(ctx));
  api.use('/portfolio', createPortfolioRouter(ctx));
  api.use('/feedback', createFeedbackRouter(ctx));
  api.use('/paper', createPaperRouter(ctx));
  api.use('/limits', createLimitsRouter(ctx));
  api.use('/guard', createGuardRouter(ctx));
  api.use('/push', createPushRouter({ ...ctx, log: log.child('push') }));
  api.use('/scam', createScamRouter(ctx));
  api.use('/sizing', createSizingRouter(ctx));
  api.use('/watch', createWatchRouter(ctx));
  api.use('/journal', createJournalRouter(ctx));
  api.use('/tax', createTaxRouter(ctx));
  api.use('/weekly', createWeeklyRouter(ctx));
  api.use('/discovery', createDiscoveryRouter(ctx));
  api.use('/tokens', createTokenRouter(ctx));
  api.use((req, res) => res.status(404).json({ error: 'Niet gevonden.' }));
  app.use('/api', api);

  // ── Front-end ──
  app.get('/vendor/:file', (req, res) => {
    const rel = VENDOR_FILES[req.params.file];
    if (!rel) return res.status(404).end();
    res.type('text/javascript').set('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(NODE_MODULES, rel));
  });
  app.get('/sw.js', (req, res) => {
    res.set('Cache-Control', 'no-cache').type('text/javascript').sendFile(path.join(PUBLIC_DIR, 'sw.js'));
  });
  app.use(express.static(PUBLIC_DIR, { index: false, maxAge: env.NODE_ENV === 'production' ? '1h' : 0 }));

  // index.html met nonce invullen; elke andere GET-pagina = de single-page app.
  const indexTemplate = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (path.extname(req.path)) return next(); // ontbrekend bestand → 404, geen HTML
    res
      .type('html')
      .set('Cache-Control', 'no-cache')
      .send(indexTemplate.replaceAll('{{NONCE}}', res.locals.nonce));
  });

  app.use((req, res) => res.status(404).json({ error: 'Niet gevonden.' }));

  // Centrale foutafhandeling: nooit stacktraces naar de browser.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ongeldige JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Verzoek te groot.' });
    log.error('Onverwachte fout', { path: req.path, err });
    res.status(500).json({ error: 'Er ging iets mis op de server.' });
  });

  return app;
}
