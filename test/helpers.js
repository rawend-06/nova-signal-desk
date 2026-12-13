import { loadEnv } from '../src/config/env.js';
import { loadConfigFiles } from '../src/config/files.js';
import { openDatabase, migrate } from '../src/db/index.js';
import { silentLogger } from '../src/core/logger.js';
import { validateAgentDefinition } from '../src/core/agentContract.js';
import { createContext } from '../src/context.js';

export function testEnv(overrides = {}) {
  return loadEnv(
    { NODE_ENV: 'test', COOKIE_SECURE: 'false', TRUST_PROXY: 'false', DATA_DIR: './data-test', ...overrides },
    { loadDotEnv: false },
  );
}

export const fakeOllama = { status: async () => ({ up: false, model: 'x', visionModel: 'x', error: 'test' }) };

/** Bouwt een volledige context met een in-memory database. */
export function makeContext({ agents = [], env: envOverrides = {}, loadErrors = [], ollama = fakeOllama, telegramFetch, pushFetch, sources, secretKey = Buffer.alloc(32, 7) } = {}) {
  const env = testEnv(envOverrides);
  const db = openDatabase(':memory:');
  migrate(db);
  const valid = agents.map((def) => {
    const r = validateAgentDefinition(def);
    if (!r.ok) throw new Error(`Ongeldige test-agent: ${r.errors.join(' ')}`);
    return r.agent;
  });
  return createContext({ env, config: loadConfigFiles(), db, agents: valid, loadErrors, log: silentLogger, ollama, telegramFetch, pushFetch, sources, secretKey });
}

export const agent = (name, overrides = {}) => ({
  name,
  description: `Test-agent ${name}`,
  icon: '🧪',
  dependsOn: [],
  defaultWeight: 1,
  run: async () => ({ coins: {} }),
  ...overrides,
});

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
