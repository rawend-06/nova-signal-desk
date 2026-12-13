// Bouwt alle onderdelen van de app op één plek (handig voor server.js én tests).
import path from 'node:path';
import { createBackupService } from './backup/service.js';
import { createUsersRepo } from './db/repos/users.js';
import { createSessionsRepo } from './db/repos/sessions.js';
import { createLoginAttemptsRepo } from './db/repos/loginAttempts.js';
import { createAgentSettingsRepo, createRunsRepo } from './db/repos/agents.js';
import { createHeartbeatsRepo } from './db/repos/heartbeats.js';
import { createCandlesRepo } from './db/repos/candles.js';
import { createMarketRepo } from './db/repos/market.js';
import { createPulseRepo } from './db/repos/pulse.js';
import { createSignalsRepo, createReportsRepo } from './db/repos/signals.js';
import { createOutcomesRepo } from './db/repos/outcomes.js';
import { createChatRepo } from './db/repos/chat.js';
import { createNotificationsRepo } from './db/repos/notifications.js';
import { createLearningRepo } from './db/repos/learning.js';
import { createLearning } from './learning/service.js';
import { createExplainer } from './explain/service.js';
import { createPortfolioRepo } from './db/repos/portfolio.js';
import { createPortfolio } from './portfolio/service.js';
import { createSettingsRepo } from './db/repos/settings.js';
import { createScamRepo, createWatchRepo, createJournalRepo, createWeeklyRepo } from './db/repos/extras.js';
import { createCurrency } from './money/currency.js';
import { createScamCheck } from './scam/service.js';
import { createWatch } from './watch/service.js';
import { createJournal } from './journal/service.js';
import { createWeekly } from './weekly/service.js';
import { createDiscoveryRepo, createTokenRepo } from './db/repos/discovery.js';
import { createDiscovery } from './discovery/service.js';
import { createHype } from './hype/service.js';
import { createPaperRepo } from './db/repos/paper.js';
import { createLimitsRepo } from './db/repos/limits.js';
import { createPaper } from './paper/service.js';
import { createLossLimits } from './guard/limits.js';
import { shownSignals } from './guard/shownSignals.js';
import { createTelegram } from './notify/telegram.js';
import { createNotifier } from './notify/notifier.js';
import { createPush } from './notify/push.js';
import { createPushRepo } from './db/repos/push.js';
import { createAlerts } from './notify/alerts.js';
import { createMonitor } from './core/monitor.js';
import { createChatContext } from './chat/context.js';
import { createChat } from './chat/chat.js';
import { createOutcomeChecker } from './core/outcomeChecker.js';
import { createReporter } from './core/reporter.js';
import { createSources } from './sources/index.js';
import { createSessionManager } from './auth/sessions.js';
import { createLoginLimiter } from './auth/security.js';
import { createTwoFactor } from './auth/twoFactor.js';
import { createSecretBox } from './auth/secretBox.js';
import { createAiQueue } from './core/aiQueue.js';
import { createNova } from './core/nova.js';
import { createScheduler } from './core/scheduler.js';
import { createOllamaClient } from './llm/ollama.js';

export function createContext({ env, config, db, agents, loadErrors = [], log, ollama, sources, telegramFetch, pushFetch, secretKey = null }) {
  const usersRepo = createUsersRepo(db);
  const sessionsRepo = createSessionsRepo(db);
  const loginAttemptsRepo = createLoginAttemptsRepo(db);
  const agentSettingsRepo = createAgentSettingsRepo(db);
  const runsRepo = createRunsRepo(db);
  const heartbeatsRepo = createHeartbeatsRepo(db);
  const candlesRepo = createCandlesRepo(db);
  const marketRepo = createMarketRepo(db);
  const pulseRepo = createPulseRepo(db);
  const signalsRepo = createSignalsRepo(db);
  const reportsRepo = createReportsRepo(db);
  const outcomesRepo = createOutcomesRepo(db);
  const outcomeChecker = createOutcomeChecker({ outcomesRepo, candlesRepo, config, log: log.child('uitkomsten') });

  sources ??= createSources({ env, log, heartbeats: heartbeatsRepo });
  const sessions = createSessionManager({
    sessionsRepo,
    usersRepo,
    ttlHours: env.SESSION_TTL_HOURS,
    maxDays: env.SESSION_MAX_DAYS,
    secure: env.COOKIE_SECURE,
  });
  const loginLimiter = createLoginLimiter({
    attemptsRepo: loginAttemptsRepo,
    maxAttempts: env.LOGIN_MAX_ATTEMPTS,
    windowMin: env.LOGIN_WINDOW_MIN,
  });
  const secretBox = createSecretBox({ keyFile: path.join(env.DATA_DIR, 'secret.key'), key: secretKey });
  const twoFactor = createTwoFactor({ usersRepo, box: secretBox, log: log.child('2fa') });
  // VACUUM daarna, zodat de oude leesbare waarde niet in vrije ruimte (en dus in back-ups) achterblijft.
  if (twoFactor.encryptExisting()) db.exec('VACUUM');
  const aiQueue = createAiQueue({ timeoutMs: env.AI_TASK_TIMEOUT_MS, log: log.child('ai') });
  ollama ??= createOllamaClient({ baseUrl: env.OLLAMA_URL, model: env.OLLAMA_MODEL, visionModel: env.OLLAMA_VISION_MODEL, numCtx: env.OLLAMA_NUM_CTX });
  const reporter = createReporter({
    ollama,
    aiQueue,
    signalsRepo,
    reportsRepo,
    marketRepo,
    config,
    log: log.child('rapport'),
    heartbeat: heartbeatsRepo,
  });
  const notificationsRepo = createNotificationsRepo(db);
  const telegram = createTelegram({ token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID, ...(telegramFetch ? { fetchImpl: telegramFetch } : {}) });
  const push = createPush({ repo: createPushRepo(db), env, log: log.child('push'), ...(pushFetch ? { fetchImpl: pushFetch } : {}) });
  const notifier = createNotifier({ telegram, push, repo: notificationsRepo, log: log.child('melding') });
  const scheduler = createScheduler({ timezone: env.TZ, heartbeatsRepo, log: log.child('planner') });
  const backup = createBackupService({
    db,
    dbFile: path.join(env.DATA_DIR, 'nova.db'),
    dir: env.BACKUP_DIR,
    timezone: env.TZ,
    notifier,
    heartbeatsRepo,
    log: log.child('back-up'),
  });
  const startedAt = Date.now();
  const monitor = createMonitor({
    heartbeatsRepo,
    repo: notificationsRepo,
    scheduler,
    ollama,
    db,
    notifier,
    log: log.child('bewaking'),
    dataDir: env.DATA_DIR,
    startedAt,
    settings: { sourceFailMinutes: env.MONITOR_SOURCE_FAIL_MINUTES, ollamaMinutes: env.MONITOR_OLLAMA_MINUTES, diskPct: env.MONITOR_DISK_PCT },
  });
  const learningRepo = createLearningRepo(db);
  const learning = createLearning({ repo: learningRepo, config, log: log.child('leren'), notifier });
  const portfolioRepo = createPortfolioRepo(db);
  const settingsRepo = createSettingsRepo(db);
  const currency = createCurrency({ settings: settingsRepo, marketRepo });
  const limits = createLossLimits({
    repo: createLimitsRepo(db),
    settings: settingsRepo,
    portfolioRepo,
    candlesRepo,
    marketRepo,
    config,
    notifier,
    log: log.child('limiet'),
    timezone: env.TZ,
  });
  // Wat de gebruiker ziet (tijdens een verlieslimiet-pauze zonder koopsignalen).
  const shown = shownSignals(signalsRepo, limits);
  const paper = createPaper({ repo: createPaperRepo(db), settings: settingsRepo, candlesRepo, marketRepo, signalsRepo, config, log: log.child('nepgeld'), timezone: env.TZ });
  const portfolio = createPortfolio({
    repo: portfolioRepo,
    limits,
    shown,
    candlesRepo,
    marketRepo,
    signalsRepo,
    runsRepo,
    pulseRepo,
    sources,
    config,
    notifier,
    currency,
    log: log.child('portfolio'),
    timezone: env.TZ,
  });
  const watch = createWatch({ repo: createWatchRepo(db), coins: config.coins.coins, signalsRepo, candlesRepo, marketRepo, config, currency, notifier, limits, log: log.child('watchlist') });
  const journal = createJournal({ repo: createJournalRepo(db), portfolioRepo, candlesRepo, signalsRepo });
  const weekly = createWeekly({ repo: createWeeklyRepo(db), marketRepo, outcomesRepo, learningRepo, pulseRepo, limits, journal, config, notifier, timezone: env.TZ });
  const scam = createScamCheck({ repo: createScamRepo(db), sources, coins: config.coins.coins, log: log.child('scamcheck') });
  const discovery = createDiscovery({ repo: createDiscoveryRepo(db), sources, scam, pulseRepo, settings: settingsRepo, learningRepo, notifier, config, log: log.child('nieuwe-munten') });
  const hype = createHype({ repo: createTokenRepo(db), sources, scam, pulseRepo, marketRepo, settings: settingsRepo, learningRepo, notifier, currency, config, log: log.child('hype') });
  const alerts = createAlerts({ notifier, signalsRepo: shown, runsRepo, config, monitor, timezone: env.TZ, learningRepo, portfolio, paper, limits, currency });
  const nova = createNova({
    // Na een volledige ronde: eerst de signaalmeldingen, dan je eigen posities met de nieuwe signalen.
    onRound: async (res) => {
      // Eerst de verlieslimiet (die bepaalt of er koopmeldingen mogen); daarna volgt het nepgeld de signalen.
      await limits.evaluate().catch((err) => log.error('Controle van de verlieslimiet mislukt', { err }));
      try {
        paper.run();
      } catch (err) {
        log.error('Nepgeld bijwerken mislukt', { err });
      }
      await alerts.announceRound(res.runId).catch((err) => log.error('Signaalmeldingen mislukt', { err }));
      await watch.run().catch(() => {}); // fout staat al in de log
      await portfolio.check();
    },
    agents,
    loadErrors,
    agentSettingsRepo,
    runsRepo,
    heartbeat: heartbeatsRepo,
    aiQueue,
    candlesRepo,
    marketRepo,
    pulseRepo,
    signalsRepo,
    reporter,
    learning,
    sources,
    config,
    log: log.child('nova'),
    defaultTimeoutMs: env.AGENT_TIMEOUT_MS,
    maxWeight: config.scoring.maxAgentWeight,
  });
  const explainer = createExplainer({ config, signalsRepo: shown, marketRepo, pulseRepo, runsRepo, candlesRepo, outcomesRepo, currency });
  const chatRepo = createChatRepo(db);
  const chat = createChat({
    portfolio,
    watch,
    scam,
    currency,
    limits,
    coins: config.coins.coins,
    ollama,
    aiQueue,
    chatRepo,
    log: log.child('chat'),
    timeoutMs: env.AI_TASK_TIMEOUT_MS,
    context: createChatContext({ config, signalsRepo: shown, limits, reportsRepo, marketRepo, runsRepo, candlesRepo, outcomesRepo, nova, reporter, learningRepo, explainer, portfolio, currency }),
  });

  return {
    env,
    config,
    db,
    log,
    startedAt,
    usersRepo,
    sessionsRepo,
    loginAttemptsRepo,
    agentSettingsRepo,
    runsRepo,
    heartbeatsRepo,
    candlesRepo,
    marketRepo,
    pulseRepo,
    signalsRepo,
    reportsRepo,
    outcomesRepo,
    outcomeChecker,
    reporter,
    sources,
    sessions,
    loginLimiter,
    twoFactor,
    secretBox,
    aiQueue,
    nova,
    scheduler,
    ollama,
    chatRepo,
    chat,
    notificationsRepo,
    telegram,
    notifier,
    alerts,
    monitor,
    backup,
    learningRepo,
    learning,
    explainer,
    portfolioRepo,
    portfolio,
    settingsRepo,
    limits,
    shownSignals: shown,
    paper,
    push,
    currency,
    watch,
    journal,
    weekly,
    scam,
    discovery,
    hype,
  };
}
