// Startpunt: config → database → agents → planner → webserver.
import path from 'node:path';
import { loadEnv } from './config/env.js';
import { loadConfigFiles } from './config/files.js';
import { createLogger } from './core/logger.js';
import { migrate } from './db/index.js';
import { openWithRecovery } from './backup/restore.js';
import { BACKUP_TASK } from './backup/service.js';
import { loadAgents } from './core/agentLoader.js';
import { createContext } from './context.js';
import { createApp } from './app.js';
import { SELF } from './core/monitor.js';
import { AI_PRIORITY } from './core/aiQueue.js';

async function main() {
  const env = loadEnv();
  process.env.TZ = env.TZ;
  const log = createLogger({ level: env.LOG_LEVEL });
  const config = loadConfigFiles();

  // ── Database ──
  const dbFile = path.join(env.DATA_DIR, 'nova.db');
  let opened;
  try {
    // Zet een klaargezette back-up terug, of herstelt automatisch als de database corrupt is.
    opened = await openWithRecovery({ dbFile, backupDir: env.BACKUP_DIR, timezone: env.TZ, log: log.child('herstel') });
  } catch (err) {
    log.error('Database kan niet geopend worden (zie README: "Back-ups")', { file: dbFile, err });
    process.exit(1);
  }
  const { db, events } = opened;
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
  scheduler.add(BACKUP_TASK, env.BACKUP_CRON, () => ctx.backup.run());
  scheduler.add('meldingen.dagelijks', env.DAILY_SUMMARY_CRON, () => ctx.alerts.dailySummary());
  scheduler.add(SELF, '* * * * *', () => ctx.monitor.tick());
  scheduler.add('accuracy.uitkomsten', '*/30 * * * *', () => ctx.outcomeChecker.check());
  // Net na Radar (elk kwartier): eigen posities, stop-loss en doelprijzen controleren.
  scheduler.add('portfolio.bewaking', '3,18,33,48 * * * *', () => ctx.portfolio.check());
  // Nepgeld-portfolio: stops en signalen volgen.
  scheduler.add('nepgeld.volgen', '4,19,34,49 * * * *', () => ctx.paper.run());
  // Watchlist: prijsalarmen en signaalwissels (net na Radar).
  scheduler.add('watchlist.alarmen', '5,20,35,50 * * * *', () => ctx.watch.run());
  scheduler.add('dagboek.terugblik', '40 6 * * *', () => ctx.journal.run());
  scheduler.add('rapport.wekelijks', env.WEEKLY_REPORT_CRON, () => ctx.weekly.run());
  // Nieuwe munten: in de AI-wachtrij (laagste voorrang), zodat ze nooit samen met een AI-taak draait.
  scheduler.add('munten.ontdekken', env.DISCOVERY_CRON, () =>
    ctx.aiQueue.enqueue(
      async () => {
        await ctx.discovery.run();
        await ctx.hype.refresh();
      },
      { label: 'radar nieuwe munten', priority: AI_PRIORITY.background },
    ),
  );
  scheduler.add('hype.aankondigingen', '*/10 * * * *', () => ctx.hype.detect());
  scheduler.add('hype.volgen', env.HYPE_CRON, () => ctx.hype.tick());
  scheduler.add('leren.nachtelijk', env.LEARNING_CRON, async () => {
    await ctx.learning.run({ trigger: 'planning' });
    if (ctx.learningRepo.isPaused()) return;
    ctx.discovery.learn();
    ctx.hype.learn();
  });
  scheduler.add('onderhoud.opschonen', '17 * * * *', () => {
    const sessions = ctx.sessionsRepo.purgeExpired();
    const attempts = ctx.loginAttemptsRepo.purgeOlderThan(Date.now() - 7 * 864e5);
    const runs = ctx.runsRepo.purgeOlderThan(Date.now() - env.RUN_RETENTION_DAYS * 864e5);
    const market = ctx.marketRepo.purgeOlderThan(Date.now() - 90 * 864e5);
    const pulse = ctx.pulseRepo.purgeOlderThan(Date.now() - 14 * 864e5);
    const reports = ctx.reportsRepo.purgeOlderThan(Date.now() - 90 * 864e5);
    const chat = ctx.chatRepo.purgeOlderThan(Date.now() - 90 * 864e5);
    ctx.notificationsRepo.purgeOlderThan(Date.now() - 90 * 864e5);
    ctx.learningRepo.purgeLogOlderThan(Date.now() - 365 * 864e5); // modelversies en feedback blijven altijd
    ctx.portfolioRepo.purgeLogOlderThan(Date.now() - 365 * 864e5); // transacties blijven altijd
    log.debug('Opgeschoond', { sessions, attempts, runs, market, pulse, reports, chat });
  });

  // ── Webserver ──
  const app = createApp(ctx);
  const server = app.listen(env.PORT, env.HOST, () => {
    log.info('Nova Signal Desk draait', { port: env.PORT, env: env.NODE_ENV, agents: agents.length });
    log.info(ctx.telegram.configured ? 'Telegram-meldingen staan aan' : 'Telegram niet ingesteld (pushmeldingen zet je per toestel aan op de Systeem-pagina)');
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
  // Terugzetten van een back-up: netjes afsluiten; Docker (restart: unless-stopped) start de app opnieuw.
  ctx.requestRestart = () => shutdown('back-up terugzetten');
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('unhandledRejection', (err) => log.error('Onafgehandelde promise-fout', { err }));

  // Herstel melden, en een gemiste back-up inhalen (fouten worden door de dienst zelf gemeld).
  ctx.backup
    .reportStartup(events)
    .then(() => ctx.backup.catchUp())
    .catch((err) => log.error('Back-up bij de start mislukt', { err }));
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
