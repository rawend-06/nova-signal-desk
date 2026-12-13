// Leest en valideert alle instellingen uit .env / process.env.
// De app start niet met een ongeldige configuratie: liever een duidelijke fout bij opstart
// dan vreemd gedrag later.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const bool = (def) =>
  z
    .enum(['true', 'false', '1', '0'])
    .default(def)
    .transform((v) => v === 'true' || v === '1');

const int = (def, min, max) => z.coerce.number().int().min(min).max(max).default(def);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: int(3000, 1, 65535),
  HOST: z.string().default('0.0.0.0'),
  DATA_DIR: z.string().default('./data'),
  TZ: z.string().default('Europe/Brussels'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  SESSION_TTL_HOURS: int(168, 1, 24 * 90), // uitgelogd na zoveel uur zonder gebruik
  SESSION_MAX_DAYS: int(30, 1, 365), // en na zoveel dagen sowieso opnieuw inloggen
  COOKIE_SECURE: bool('true'),
  TRUST_PROXY: z.string().default('1'),
  PUBLIC_ORIGIN: z.union([z.literal(''), z.url()]).default(''),
  LOGIN_MAX_ATTEMPTS: int(5, 1, 100),
  LOGIN_WINDOW_MIN: int(15, 1, 24 * 60),

  OLLAMA_URL: z.url().default('http://ollama:11434'),
  OLLAMA_MODEL: z.string().min(1).default('gemma3:4b'),
  OLLAMA_VISION_MODEL: z.string().min(1).default('gemma3:4b'),
  // Contextlengte voor Ollama (tokens): de chat stuurt de Waarom-uitleg mee; te klein = gegevens worden afgekapt.
  OLLAMA_NUM_CTX: int(8192, 2048, 131072),

  ANALYSIS_CRON: z.string().min(1).default('0 * * * *'),
  DAILY_SUMMARY_CRON: z.string().min(1).default('0 8 * * *'),
  WEEKLY_REPORT_CRON: z.string().min(1).default('0 19 * * 0'), // weekrapport: zondag 19u
  DISCOVERY_CRON: z.string().min(1).default('10,40 * * * *'), // radar voor nieuwe munten (fase 12)
  HYPE_CRON: z.string().min(1).default('*/3 * * * *'), // hype-modus: koersen van dichtbij (fase 13)
  LEARNING_CRON: z.string().min(1).default('0 3 * * *'), // nachtelijke leer-job (fase 8)
  // Back-ups: map voor de dagelijkse snapshots (leeg = DATA_DIR/backups) en wanneer.
  BACKUP_DIR: z.string().default(''),
  BACKUP_CRON: z.string().min(1).default('0 4 * * *'),
  // Telegram-meldingen (optioneel): maak een bot met @BotFather en vraag je chat-id op.
  TELEGRAM_BOT_TOKEN: z.string().regex(/^(\d{5,}:[\w-]{20,})?$/, 'Ongeldig bot-token (verwacht 123456:ABC…)').default(''),
  TELEGRAM_CHAT_ID: z.string().regex(/^(-?\d{3,}|@\w{4,})?$/, 'Ongeldig chat-id (een getal, of @kanaalnaam)').default(''),
  // Pushmeldingen (Web Push). Leeg = de app maakt zelf sleutels aan in DATA_DIR/vapid.json.
  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  VAPID_SUBJECT: z.string().regex(/^((mailto:|https:\/\/)\S+)?$/, 'VAPID_SUBJECT: mailto:… of https://…').default(''),
  // Hartslag-bewaking
  MONITOR_SOURCE_FAIL_MINUTES: int(60, 5, 7 * 24 * 60),
  MONITOR_OLLAMA_MINUTES: int(5, 1, 24 * 60),
  MONITOR_DISK_PCT: int(90, 50, 99),
  AGENT_TIMEOUT_MS: int(120_000, 1_000, 60 * 60 * 1000),
  AI_TASK_TIMEOUT_MS: int(300_000, 1_000, 60 * 60 * 1000),
  COINGECKO_API_KEY: z.string().default(''), // optioneel: gratis Demo-key
  // Pulse (fase 3) — allemaal optioneel; zonder sleutels slaat Pulse die bron over.
  REDDIT_CLIENT_ID: z.string().default(''),
  REDDIT_CLIENT_SECRET: z.string().default(''),
  REDDIT_USERNAME: z.string().default(''),
  REDDIT_PASSWORD: z.string().default(''),
  BLUESKY_HANDLE: z.string().default(''),
  BLUESKY_APP_PASSWORD: z.string().default(''),
  CRYPTOPANIC_API_KEY: z.string().default(''),
  RUN_RETENTION_DAYS: int(30, 1, 3650),
});

function parseTrustProxy(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value; // bv. 'loopback' of een IP/subnet
}

/**
 * @param {object} [overrides] waarden die process.env overschrijven (handig voor tests)
 * @param {{ loadDotEnv?: boolean }} [opts]
 */
export function loadEnv(overrides = {}, { loadDotEnv = true } = {}) {
  if (loadDotEnv) {
    const file = path.resolve('.env');
    if (fs.existsSync(file)) process.loadEnvFile(file);
  }
  const raw = { ...process.env, ...overrides };
  // Lege strings behandelen als "niet ingevuld", zodat defaults gelden.
  for (const key of Object.keys(raw)) if (raw[key] === '' && key !== 'PUBLIC_ORIGIN') delete raw[key];

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Ongeldige configuratie in .env:\n${lines.join('\n')}`);
  }
  const env = parsed.data;
  return Object.freeze({
    ...env,
    TRUST_PROXY: parseTrustProxy(env.TRUST_PROXY),
    DATA_DIR: path.resolve(env.DATA_DIR),
    BACKUP_DIR: path.resolve(env.BACKUP_DIR || path.join(env.DATA_DIR, 'backups')),
    PUBLIC_ORIGIN: env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : '',
  });
}
