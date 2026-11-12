// Bepaalt in welke volgorde agents moeten draaien op basis van `dependsOn`.
// Resultaat: niveaus. Agents binnen hetzelfde niveau hangen niet van elkaar af en mogen parallel.

/**
 * @param {Map<string, {name:string, dependsOn:string[]}>} agentsByName alle geladen agents
 * @param {string[]} targets namen die moeten draaien (afhankelijkheden worden automatisch toegevoegd)
 * @returns {{ levels: string[][], invalid: {name:string, reason:string}[] }}
 */
export function planExecution(agentsByName, targets) {
  const invalid = new Map();
  const included = new Set();

  // 1. Afhankelijkheden transitief toevoegen.
  const stack = [...targets];
  while (stack.length) {
    const name = stack.pop();
    if (included.has(name)) continue;
    const agent = agentsByName.get(name);
    if (!agent) continue;
    included.add(name);
    for (const dep of agent.dependsOn) {
      if (!agentsByName.has(dep)) invalid.set(name, `Onbekende afhankelijkheid "${dep}".`);
      else stack.push(dep);
    }
  }

  // 2. Kahn-topologische sortering in niveaus.
  const remaining = new Set([...included].filter((n) => !invalid.has(n)));
  const done = new Set();
  const levels = [];
  while (remaining.size) {
    const level = [...remaining]
      .filter((n) => agentsByName.get(n).dependsOn.every((d) => done.has(d) || invalid.has(d)))
      .sort();
    if (!level.length) {
      // Wat overblijft zit in een cyclus (of hangt van een cyclus af).
      for (const n of remaining) invalid.set(n, 'Cyclische afhankelijkheid (agents wachten op elkaar).');
      break;
    }
    levels.push(level);
    for (const n of level) {
      remaining.delete(n);
      done.add(n);
    }
  }

  return { levels, invalid: [...invalid].map(([name, reason]) => ({ name, reason })) };
}
