// De keuzes bij een positie die aandacht vraagt, met voor- en nadelen (pure functie).
// Altijd dezelfde vier, in dezelfde volgorde en zonder aanbeveling: de keuze is aan de gebruiker.
import { money } from '../explain/why.js';

/**
 * @param {object} p
 * @param {number|null} p.pnlPct  winst/verlies van de positie
 * @param {number|null} p.suggestedStop  niveau net onder de eerstvolgende steun (USD)
 * @param {boolean} p.hasStop  heeft de gebruiker al een stop ingesteld?
 */
export function positionOptions({ pnlPct = null, suggestedStop = null, hasStop = false, fmt = (v) => `${money(v)} USD` }) {
  const profit = pnlPct != null && pnlPct > 0;
  const loss = pnlPct != null && pnlPct < 0;
  const level = suggestedStop != null ? ` Een mogelijk niveau: rond ${fmt(suggestedStop)}, net onder de eerstvolgende steun.` : '';
  return [
    {
      key: 'houden',
      title: 'Houden',
      pro: 'Je blijft meedoen als de koers herstelt of verder stijgt, zonder kosten.',
      con: profit ? 'Verslechtert het verder, dan wordt je winst kleiner of slaat ze om in verlies.' : 'Verslechtert het verder, dan wordt je verlies groter.',
    },
    {
      key: 'deels',
      title: profit ? 'Deels winst nemen' : 'Deels verkopen',
      pro: profit ? 'Je zet een deel van je winst vast en doet met de rest nog mee.' : 'Je beperkt wat er nog verloren kan gaan en doet met de rest nog mee.',
      con: `${loss ? 'Dat deel van je verlies wordt definitief.' : 'Stijgt de koers daarna, dan profiteer je minder.'} Verkopen kost geld en kan fiscale gevolgen hebben.`,
    },
    {
      key: 'stop',
      title: hasStop ? 'Stop-loss verstrakken' : 'Stop-loss instellen',
      pro: `Je legt vooraf vast waar je stopt en hoeft niet in paniek te beslissen.${level}`,
      con: 'Een korte dip kan de stop raken vlak vóór een herstel. Deze app verkoopt niets: je krijgt alleen een melding.',
    },
    {
      key: 'verkopen',
      title: 'Verkopen overwegen',
      pro: 'Daarna loop je op deze munt geen risico meer.',
      con: `${loss ? 'Je verlies is dan definitief en een herstel mis je volledig.' : 'Een verdere stijging mis je volledig.'} Verkopen kost geld en kan fiscale gevolgen hebben.`,
    },
  ];
}
