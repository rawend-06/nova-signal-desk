// Het vaste contract waaraan elke agent moet voldoen, en de normalisatie van hun resultaten.
// Zie src/agents/_template.js voor uitleg en een voorbeeld.
import { Cron } from 'croner';

export const AGENT_NAME_RE = /^[a-z][a-z0-9-]{1,31}$/;
export const COIN_SYMBOL_RE = /^[A-Z0-9]{1,15}$/;
export const DEFAULT_NEW_AGENT_WEIGHT = 0.2;

const MAX_REASONS = 10;
const MAX_REASON_LEN = 300;
const MAX_FACTORS = 50;
const MAX_META_BYTES = 20_000;

export class AgentResultError extends Error {}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/**
 * Controleert een agent-definitie (de default export van een agent-bestand).
 * @returns {{ ok: true, agent: object } | { ok: false, errors: string[] }}
 */
export function validateAgentDefinition(def) {
  const errors = [];
  if (!def || typeof def !== 'object') return { ok: false, errors: ['Geen default export (object) gevonden.'] };

  if (typeof def.name !== 'string' || !AGENT_NAME_RE.test(def.name))
    errors.push('name: verplicht, kleine letters/cijfers/streepjes, 2–32 tekens, begint met een letter.');
  if (typeof def.description !== 'string' || !def.description.trim()) errors.push('description: verplicht.');
  if (typeof def.icon !== 'string' || !def.icon.trim()) errors.push('icon: verplicht (bv. een emoji).');
  if (typeof def.run !== 'function') errors.push('run(context): verplichte functie.');

  const schedule = def.schedule ?? null;
  if (schedule !== null) {
    if (typeof schedule !== 'string') errors.push('schedule: cron-tekst of null.');
    else {
      try {
        new Cron(schedule, { paused: true }).stop();
      } catch (err) {
        errors.push(`schedule: ongeldig cron-patroon (${err.message}).`);
      }
    }
  }

  const dependsOn = def.dependsOn ?? [];
  if (!Array.isArray(dependsOn) || dependsOn.some((d) => typeof d !== 'string'))
    errors.push('dependsOn: lijst met agent-namen.');
  else if (dependsOn.includes(def.name)) errors.push('dependsOn: een agent kan niet van zichzelf afhangen.');

  const optionalDeps = def.optionalDeps ?? [];
  if (!Array.isArray(optionalDeps) || optionalDeps.some((d) => typeof d !== 'string'))
    errors.push('optionalDeps: lijst met agent-namen.');
  else if (optionalDeps.includes(def.name)) errors.push('optionalDeps: een agent kan niet van zichzelf afhangen.');

  if (def.usesAI !== undefined && typeof def.usesAI !== 'boolean') errors.push('usesAI: true of false.');
  if (def.timeoutMs !== undefined && !(Number.isInteger(def.timeoutMs) && def.timeoutMs > 0))
    errors.push('timeoutMs: positief geheel getal (ms).');
  if (def.defaultWeight !== undefined && !(typeof def.defaultWeight === 'number' && def.defaultWeight >= 0 && def.defaultWeight <= 5))
    errors.push('defaultWeight: getal tussen 0 en 5.');

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    agent: Object.freeze({
      name: def.name,
      description: def.description.trim(),
      icon: def.icon.trim(),
      schedule,
      dependsOn: [...new Set(dependsOn)],
      // Optionele afhankelijkheden: draaien eerst als ze in de ronde zitten, maar hun falen slaat deze agent niet over
      // (context.results.<naam> is dan null).
      optionalDeps: [...new Set(optionalDeps)].filter((d) => !dependsOn.includes(d)),
      usesAI: def.usesAI ?? false,
      timeoutMs: def.timeoutMs ?? null,
      defaultWeight: def.defaultWeight ?? DEFAULT_NEW_AGENT_WEIGHT,
      defaultWeightExplicit: def.defaultWeight !== undefined,
      run: def.run,
    }),
  };
}

function cleanReasons(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((x) => typeof x === 'string' && x.trim())
    .slice(0, MAX_REASONS)
    .map((x) => x.trim().slice(0, MAX_REASON_LEN));
}

function cleanFactors(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj).slice(0, MAX_FACTORS)) {
    if (typeof v === 'number' && Number.isFinite(v) && /^[\w.:-]{1,64}$/.test(k)) out[k] = v;
  }
  return out;
}

function cleanMeta(meta) {
  if (meta == null) return {};
  if (typeof meta !== 'object' || Array.isArray(meta)) return { note: 'meta genegeerd (geen object)' };
  try {
    const text = JSON.stringify(meta);
    if (text.length > MAX_META_BYTES) return { note: 'meta te groot, ingekort', truncated: true };
    return JSON.parse(text);
  } catch {
    return { note: 'meta niet serialiseerbaar' };
  }
}

/**
 * Zet het resultaat van agent.run() om naar het standaardformaat.
 * Gooit AgentResultError als de vorm onbruikbaar is; ongeldige munten worden overgeslagen
 * en gemeld in meta.invalidCoins.
 */
export function normalizeResult(raw) {
  if (!raw || typeof raw !== 'object') throw new AgentResultError('run() gaf geen object terug.');
  const coinsIn = raw.coins ?? {};
  if (typeof coinsIn !== 'object' || Array.isArray(coinsIn))
    throw new AgentResultError('result.coins moet een object zijn: { SYMBOOL: { score, confidence, ... } }.');

  const coins = {};
  const invalidCoins = [];
  for (const [rawSymbol, r] of Object.entries(coinsIn)) {
    const symbol = String(rawSymbol).toUpperCase();
    const score = Number(r?.score);
    const confidence = Number(r?.confidence);
    if (!COIN_SYMBOL_RE.test(symbol) || !Number.isFinite(score) || !Number.isFinite(confidence)) {
      invalidCoins.push(rawSymbol);
      continue;
    }
    coins[symbol] = {
      score: Math.round(clamp(score, -100, 100) * 10) / 10,
      confidence: Math.round(clamp(confidence, 0, 1) * 1000) / 1000,
      pros: cleanReasons(r.pros),
      cons: cleanReasons(r.cons),
      warnings: cleanReasons(r.warnings),
      factors: cleanFactors(r.factors),
    };
  }
  const meta = cleanMeta(raw.meta);
  if (invalidCoins.length) meta.invalidCoins = invalidCoins.slice(0, 20);
  return { coins, meta };
}
