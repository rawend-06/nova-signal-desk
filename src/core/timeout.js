export class TimeoutError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TimeoutError';
  }
}

/**
 * Voert fn(signal) uit met een maximale duur. Bij time-out wordt het AbortSignal afgebroken
 * en verwerpt de promise met TimeoutError. (Code die het signaal negeert loopt op de achtergrond
 * nog door, maar het resultaat wordt genegeerd.)
 */
export function withTimeout(fn, ms, label = 'taak') {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort(new TimeoutError(`${label} duurde langer dan ${Math.round(ms / 1000)} s`));
      reject(new TimeoutError(`${label} duurde langer dan ${Math.round(ms / 1000)} s`));
    }, ms);
  });
  const work = Promise.resolve().then(() => fn(controller.signal));
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
