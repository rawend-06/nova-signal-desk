// Startpunt: config → database → agents → planner → webserver.
import path from 'node:path';
import { loadEnv } from './config/env.js';
import { loadConfigFiles } from './config/files.js';
import { createLogger } from './core/logger.js';
import { openDatabase, checkIntegrity, migrate } from './db/index.js';
import { loadAgents } from './core/agentLoader.js';
import { createContext } from './context.js';
import { createApp } from './app.js';
import { SELF } from './core/monitor.js';

async function main() {
  const env = loadEnv();
  process.env.TZ = env.TZ;
  const log = createLogger({ level: env.LOG_LEVEL });
  const config = loadConfigFiles();

  // ── Database ──
  const dbFile = path.join(env.DATA_DIR, 'nova.db');
  let db;
  try {
    db = openDatabase(dbFile);
    const integrity = checkIntegrity(db);
    if (!integrity.ok) throw new Error(`Integriteitscontrole mislukt: ${integrity.details.slice(0, 5).join('; ')}`);
  } catch (err) {
    // Automatisch herstel vanaf de laatste back-up volgt in fase B.
    log.error('Database is onleesbaar of corrupt. Herstel een back-up (zie README).', { file: dbFile, err });
    process.exit(1);
  }
  migrate(db, { log: log.child('db') });

  // ── Agents & context ──
  const { agents, errors } = await loadAgents(undefined, { log: log.child('agents') });
  const ctx = createContext({ env, config, db, agents, loadErrors: errors, log });
  const stale = ctx.runsRepo.markStaleRunsFailed();
  if (stale) log.warn('Onderbroken rondes van vorige start als mislukt gemarkeerd', { count: stale });

  // ── Planner ──
  const { scheduler, nova } = ctx;
  scheduler.add('nova.analyse', env.ANALYSIS_CRON, () => nova.runRound({ trigger: 'planning' }));
  for (const agent of agents) {
    if (agent.schedule)
      scheduler.add(`agent.${agent.name}`, agent.schedule, () =>
        nova.runRound({ trigger: `planning:${agent.name}`, only: [agent.name] }),
      );
  }
  scheduler.add('meldingen.dagelijks', env.DAILY_SUMMARY_CRON, () => ctx.alerts.dailySummary());
  scheduler.add(SELF, '* * * * *', () => ctx.monitor.tick());
  scheduler.add('accuracy.uitkomsten', '*/30 * * * *', () => ctx.outcomeChecker.check());
  scheduler.add('onderhoud.opschonen', '17 * * * *', () => {
    const sessions = ctx.sessionsRepo.purgeExpired();
    const attempts = ctx.loginAttemptsRepo.purgeOlderThan(Date.now() - 7 * 864e5);
    const runs = ctx.runsRepo.purgeOlderThan(Date.now() - env.RUN_RETENTION_DAYS * 864e5);
    const market = ctx.marketRepo.purgeOlderThan(Date.now() - 90 * 864e5);
    const pulse = ctx.pulseRepo.purgeOlderThan(Date.now() - 14 * 864e5);
    const reports = ctx.reportsRepo.purgeOlderThan(Date.now() - 90 * 864e5);
    const chat = ctx.chatRepo.purgeOlderThan(Date.now() - 90 * 864e5);
    ctx.notificationsRepo.purgeOlderThan(Date.now() - 90 * 864e5);
    log.debug('Opgeschoond', { sessions, attempts, runs, market, pulse, reports, chat });
  });

  // ── Webserver ──
  const app = createApp(ctx);
  const server = app.listen(env.PORT, env.HOST, () => {
    log.info('Nova Signal Desk draait', { port: env.PORT, env: env.NODE_ENV, agents: agents.length });
    log.info(ctx.telegram.configured ? 'Telegram-meldingen staan aan' : 'Telegram niet ingesteld: meldingen worden alleen in de app bewaard');
    if (ctx.usersRepo.count() === 0)
      log.warn('Nog geen gebruiker. Maak er een aan met: npm run user:create -- <gebruikersnaam>');
  });

  // ── Netjes afsluiten (docker stop) ──
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    log.info('Afsluiten…', { signal });
    scheduler.stopAll();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => {
      db.close();
      process.exit(0);
    }, 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('unhandledRejection', (err) => log.error('Onafgehandelde promise-fout', { err }));
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
