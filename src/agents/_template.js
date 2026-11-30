// ════════════════════════════════════════════════════════════════════════════
//  SJABLOON VOOR EEN NIEUWE AGENT
// ════════════════════════════════════════════════════════════════════════════
//
//  Zo maak je een nieuwe agent:
//    1. Kopieer dit bestand naar src/agents/<naam>.js  (zonder "_" vooraan!).
//       Bestanden die met "_" beginnen worden NIET geladen.
//    2. Pas name, description, icon, ... aan en schrijf je logica in run().
//    3. Herstart de app (docker compose restart app). Nova laadt de agent automatisch;
//       je hoeft nergens anders code aan te passen.
//    4. Kijk op de Agents-pagina: daar zie je of hij geladen is, wanneer hij draaide,
//       hoe lang het duurde en of er fouten waren. Je kan hem daar aan/uit zetten
//       en zijn gewicht aanpassen.
//
//  Een nieuwe agent start met een laag gewicht (defaultWeight, standaard 0.2):
//  hij telt dus nog weinig mee tot de leer-job (fase 8) heeft gezien hoe voorspellend
//  zijn deelscore echt is. Is die voorspellend, dan stijgt zijn gewicht elke keer met
//  hoogstens 10 % (zie de pagina "Geleerd"); werkt hij averechts, dan daalt het.
//
//  Belangrijk:
//    • Gooi gerust een fout (throw) als iets misgaat: Nova vangt die op, toont hem
//      op de Agents-pagina en gaat verder met de andere agents.
//    • Verzin geen data. Ontbreekt er iets? Laat de munt weg of geef een lage
//      confidence en zet de reden in `warnings`.
//    • Respecteer `context.signal` (AbortSignal) bij lange taken/fetches, zodat een
//      time-out je agent echt kan stoppen:  fetch(url, { signal: context.signal })
//    • Zet `usesAI: true` alleen als je agent Ollama gebruikt. Dan draait hij via
//      de AI-wachtrij (één AI-taak tegelijk, om de server te sparen).
// ════════════════════════════════════════════════════════════════════════════

export default {
  // Unieke naam: kleine letters, cijfers en streepjes (2–32 tekens).
  name: 'voorbeeld',

  // Korte uitleg, getoond in de UI.
  description: 'Voorbeeld-agent: geeft een kleine plus aan munten die door Radar als stijgend gemeld worden.',

  // Icoon voor de UI (een emoji is prima).
  icon: '🧪',

  // Hoe vaak deze agent ZELFSTANDIG draait (cron, tijdzone Europe/Brussels), of null
  // als hij alleen meedraait in de volledige analyse-ronde van Nova.
  // Voorbeelden: '*/15 * * * *' = elke 15 min, '0 */3 * * *' = elke 3 uur.
  schedule: null,

  // Agents die eerst klaar moeten zijn. Hun resultaten krijg je in context.results.
  // Mislukt of staat een afhankelijkheid uit, dan wordt deze agent overgeslagen
  // (en dat wordt getoond in de UI).
  dependsOn: ['radar'],

  // Optioneel: agents die (als ze in de ronde zitten) eerst moeten draaien, maar waarvan
  // het falen deze agent NIET overslaat. Mislukt er één, dan is context.results.<naam> null.
  // optionalDeps: ['pulse'],

  // true = gebruikt Ollama → gaat in de AI-wachtrij.
  usesAI: false,

  // Optioneel: maximale duur in ms (standaard AGENT_TIMEOUT_MS uit .env).
  timeoutMs: 30_000,

  // Optioneel: startgewicht in de eindscore (0–5). Nieuwe agents: laag houden.
  defaultWeight: 0.2,

  /**
   * @param {object} context
   * @param {number}   context.runId    nummer van de huidige ronde
   * @param {string[]} context.coins    symbolen uit config/coins.yaml, bv. ['BTC', 'ETH', ...]
   * @param {object}   context.config   alle config-bestanden (coins, accounts, scoring)
   * @param {object}   context.results  resultaten van je afhankelijkheden, bv. context.results.radar
   * @param {object}   context.log      logger: log.info('tekst', { extra })
   * @param {AbortSignal} context.signal wordt afgebroken bij time-out
   * @param {number}   context.now      tijdstip van de ronde (ms)
   * @param {object}   context.model    actief geleerd model { id, version, params } (fase 8);
   *                                    meestal niet nodig: je gewicht wordt automatisch aangepast
   *
   * @returns {{ coins: Record<string, AgentCoinResult>, meta?: object }}
   *
   * AgentCoinResult = {
   *   score:      -100 … +100   (negatief = bearish, positief = bullish)
   *   confidence: 0 … 1         (hoe zeker deze agent is, bv. 0.3 bij weinig data)
   *   pros:     string[]        redenen vóór (max 10, kort, in het Nederlands)
   *   cons:     string[]        redenen tegen
   *   warnings: string[]        waarschuwingen (bv. "data ouder dan 2 uur")
   *   factors:  { naam: getal } ruwe deelfactoren; de leer-job gebruikt deze om te
   *                             meten wat echt voorspellend is (bv. { rsi_1d: 0.4 })
   * }
   */
  async run(context) {
    const radar = context.results.radar;
    const coins = {};

    for (const symbol of context.coins) {
      const market = radar?.coins?.[symbol];
      if (!market) continue; // geen data → munt weglaten, niet gokken

      const up = market.score > 0;
      coins[symbol] = {
        score: up ? 10 : -10,
        confidence: 0.3,
        pros: up ? ['Radar ziet een positieve markt'] : [],
        cons: up ? [] : ['Radar ziet een negatieve markt'],
        warnings: [],
        factors: { radar_sign: up ? 1 : -1 },
      };
    }

    return {
      coins,
      meta: { note: `${Object.keys(coins).length} munten beoordeeld` },
    };
  },
};
