// Eén AI-taak tegelijk (zuinige modus): Ollama draait op CPU en mag de server niet overbelasten.
// Lagere prioriteit-waarde = eerder aan de beurt (chat = 1, rapporten = 5, achtergrond = 9).
import { withTimeout } from './timeout.js';

export const AI_PRIORITY = Object.freeze({ chat: 1, report: 5, background: 9 });

export function createAiQueue({ timeoutMs = 300_000, log } = {}) {
  const waiting = [];
  let active = null;
  let seq = 0;
  const stats = { completed: 0, failed: 0, lastDurationMs: null, lastLabel: null, lastFinishedAt: null };

  async function pump() {
    if (active || !waiting.length) return;
    const item = waiting.shift();
    active = { label: item.label, startedAt: Date.now() };
    try {
      const value = await withTimeout(item.task, item.timeoutMs, item.label);
      stats.completed++;
      item.resolve(value);
    } catch (err) {
      stats.failed++;
      log?.warn('AI-taak mislukt', { label: item.label, err });
      item.reject(err);
    } finally {
      stats.lastDurationMs = Date.now() - active.startedAt;
      stats.lastLabel = item.label;
      stats.lastFinishedAt = Date.now();
      active = null;
      queueMicrotask(pump);
    }
  }

  return {
    /**
     * @param {(signal: AbortSignal) => Promise<any>} task
     * @param {{ label?: string, priority?: number, timeoutMs?: number }} [opts]
     */
    enqueue(task, { label = 'ai-taak', priority = AI_PRIORITY.report, timeoutMs: itemTimeout } = {}) {
      return new Promise((resolve, reject) => {
        const item = { task, label, priority, seq: seq++, timeoutMs: itemTimeout ?? timeoutMs, resolve, reject, queuedAt: Date.now() };
        const idx = waiting.findIndex((w) => w.priority > priority);
        if (idx === -1) waiting.push(item);
        else waiting.splice(idx, 0, item);
        pump();
      });
    },
    status: () => ({
      active: active && { label: active.label, runningMs: Date.now() - active.startedAt },
      waiting: waiting.map((w) => ({ label: w.label, priority: w.priority, waitingMs: Date.now() - w.queuedAt })),
      ...stats,
    }),
    get size() {
      return waiting.length + (active ? 1 : 0);
    },
  };
}
