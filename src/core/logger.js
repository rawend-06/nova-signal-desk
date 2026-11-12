// Lichte JSON-logger (één regel per log, makkelijk te lezen met `docker compose logs`).
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

function serialize(extra) {
  if (!extra) return {};
  if (extra instanceof Error) return { err: { message: extra.message, stack: extra.stack } };
  const out = { ...extra };
  if (out.err instanceof Error) out.err = { message: out.err.message, stack: out.err.stack };
  return out;
}

export function createLogger({ level = 'info', name = 'nova', base = {} } = {}) {
  const min = LEVELS[level] ?? LEVELS.info;
  const write = (lvl, msg, extra) => {
    if (LEVELS[lvl] < min) return;
    const line = { t: new Date().toISOString(), lvl, name, msg, ...base, ...serialize(extra) };
    const stream = lvl === 'error' || lvl === 'warn' ? process.stderr : process.stdout;
    stream.write(JSON.stringify(line) + '\n');
  };
  return {
    level,
    debug: (msg, extra) => write('debug', msg, extra),
    info: (msg, extra) => write('info', msg, extra),
    warn: (msg, extra) => write('warn', msg, extra),
    error: (msg, extra) => write('error', msg, extra),
    child: (childName, childBase = {}) =>
      createLogger({ level, name: `${name}:${childName}`, base: { ...base, ...childBase } }),
  };
}

export const silentLogger = createLogger({ level: 'silent' });
