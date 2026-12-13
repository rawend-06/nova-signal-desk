// Van losse aankopen en verkopen naar posities (pure functie). Methode: gemiddelde aankoopprijs.
//  - aankoop: aantal erbij, kostprijs = aantal × prijs + kosten
//  - verkoop: aantal eraf tegen de gemiddelde kostprijs; gerealiseerd = opbrengst − kosten − die kostprijs
// Alles in euro (koers van de transactiedag) en ook in dollar, als die wisselkoers bekend is.

const EPS = 1e-9;
const nl = (v) => Number(v).toLocaleString('nl-BE', { maximumFractionDigits: 8 }); // geen 0,009000000000000001

/** Bedrag van een transactie in EUR en USD. */
function inBoth(amount, t) {
  const fx = t.eurPerUsd > 0 ? t.eurPerUsd : null;
  if (t.currency === 'EUR') return { eur: amount, usd: fx ? amount / fx : null };
  return { eur: fx ? amount * fx : null, usd: amount };
}
const add = (a, b) => (a == null || b == null ? null : a + b);

/** Op datum; op dezelfde dag eerst de aankopen, daarna op volgorde van invoeren. */
export function sortTransactions(list) {
  return [...list].sort((a, b) => a.date.localeCompare(b.date) || (a.type === b.type ? 0 : a.type === 'buy' ? -1 : 1) || a.id - b.id);
}

/**
 * @param {{id:number, coin:string, type:'buy'|'sell', quantity:number, price:number, currency:'EUR'|'USD', fee:number, eurPerUsd:number|null, date:string}[]} transactions
 * @returns {{ positions: Map<string, object>, errors: {coin:string, id:number, message:string}[] }}
 *          `positions` bevat elke verhandelde munt; quantity 0 = positie gesloten (realized blijft).
 */
export function buildPositions(transactions) {
  const positions = new Map();
  const errors = [];
  const sales = []; // per verkoop het gerealiseerde resultaat (voor het belastingoverzicht)
  for (const t of sortTransactions(transactions)) {
    const p = positions.get(t.coin) ?? { coin: t.coin, quantity: 0, costEur: 0, costUsd: 0, realizedEur: 0, buys: 0, since: null, fxEstimated: false };
    positions.set(t.coin, p);
    if (t.type === 'buy') {
      const cost = inBoth(t.quantity * t.price + (t.fee ?? 0), t);
      if (p.quantity <= EPS) Object.assign(p, { since: t.date, costEur: 0, costUsd: 0, buys: 0, fxEstimated: false });
      p.quantity += t.quantity;
      p.costEur = add(p.costEur, cost.eur);
      p.costUsd = add(p.costUsd, cost.usd);
      p.buys += 1;
      p.fxEstimated ||= !!t.fxEstimated;
    } else {
      if (t.quantity > p.quantity * (1 + EPS) + EPS) {
        errors.push({ coin: t.coin, id: t.id, message: `Verkoop van ${nl(t.quantity)} ${t.coin} op ${t.date.split('-').reverse().join('/')} is meer dan je dan bezat (${nl(Math.max(0, p.quantity))}).` });
        continue;
      }
      const share = Math.min(1, t.quantity / p.quantity);
      const proceeds = inBoth(t.quantity * t.price - (t.fee ?? 0), t);
      const realized = proceeds.eur == null || p.costEur == null ? null : proceeds.eur - p.costEur * share;
      sales.push({ id: t.id, coin: t.coin, date: t.date, proceedsEur: proceeds.eur, costEur: p.costEur == null ? null : p.costEur * share, realizedEur: realized });
      p.realizedEur = add(p.realizedEur, realized);
      p.quantity -= t.quantity;
      p.costEur = p.costEur == null ? null : p.costEur * (1 - share);
      p.costUsd = p.costUsd == null ? null : p.costUsd * (1 - share);
      if (p.quantity <= Math.max(EPS, t.quantity * EPS)) Object.assign(p, { quantity: 0, costEur: 0, costUsd: 0, since: null, buys: 0 });
    }
  }
  for (const p of positions.values()) {
    p.avgPriceEur = p.quantity > 0 && p.costEur != null ? p.costEur / p.quantity : null;
    p.avgPriceUsd = p.quantity > 0 && p.costUsd != null ? p.costUsd / p.quantity : null;
  }
  return { positions, errors, sales };
}
