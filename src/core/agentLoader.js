// Laadt automatisch elk agent-bestand uit src/agents/.
// Bestanden die met "_" beginnen (zoals _template.js) worden overgeslagen.
// Een kapot bestand stopt de app niet: het komt in `errors` en wordt getoond op de Agents-pagina.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateAgentDefinition } from './agentContract.js';

export const AGENTS_DIR = path.resolve(import.meta.dirname, '../agents');

export async function loadAgents(dir = AGENTS_DIR, { log } = {}) {
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.js') && !f.startsWith('_')).sort();
  const agents = [];
  const errors = [];
  const names = new Set();

  for (const file of files) {
    try {
      const mod = await import(pathToFileURL(path.join(dir, file)).href);
      const result = validateAgentDefinition(mod.default);
      if (!result.ok) {
        errors.push({ file, errors: result.errors });
        continue;
      }
      if (names.has(result.agent.name)) {
        errors.push({ file, errors: [`Naam "${result.agent.name}" is al in gebruik door een andere agent.`] });
        continue;
      }
      names.add(result.agent.name);
      agents.push(result.agent);
    } catch (err) {
      errors.push({ file, errors: [`Kon bestand niet laden: ${err.message}`] });
    }
  }

  for (const e of errors) log?.error('Agent niet geladen', e);
  log?.info('Agents geladen', { agents: agents.map((a) => a.name), errors: errors.length });
  return { agents, errors };
}
