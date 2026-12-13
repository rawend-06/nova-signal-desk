// Belastingoverzicht (fase 11, punt 6): alle aankopen en verkopen met datum, aantal, prijs in euro en het
// gerealiseerde resultaat per jaar. Een hulpmiddel, geen fiscaal advies.
import { buildPositions, sortTransactions } from '../portfolio/ledger.js';

export const DISCLAIMER = 'Hulpmiddel op basis van wat jij hebt ingevoerd; geen fiscaal advies. Controleer de cijfers en vraag bij twijfel een boekhouder.';
export const METHOD = 'Methode: gemiddelde aankoopprijs inclusief kosten; dollarprijzen omgerekend met de ECB-koers van de transactiedag.';

/** @returns {{ years: number[], year: number|null, rows: object[], totals: object }} */
export function taxReport(transactions, year = null) {
  const sales = new Map(buildPositions(transactions).sales.map((s) => [s.id, s]));
  const eur = (t, amount) => (t.currency === 'EUR' ? amount : t.eurPerUsd > 0 ? amount * t.eurPerUsd : null);
  const all = sortTransactions(transactions).map((t) => {
    const sale = sales.get(t.id);
    const buy = t.type === 'buy';
    return {
      id: t.id,
      date: t.date,
      year: Number(t.date.slice(0, 4)),
      type: t.type,
      coin: t.coin,
      quantity: t.quantity,
      priceEur: eur(t, t.price),
      feeEur: eur(t, t.fee ?? 0),
      // Aankoop: wat je betaalde (met kosten). Verkoop: wat je ontving (na kosten).
      totalEur: eur(t, t.quantity * t.price + (buy ? 1 : -1) * (t.fee ?? 0)),
      costEur: sale?.costEur ?? null,
      realizedEur: sale?.realizedEur ?? null,
      fxEstimated: t.currency === 'USD' && !!t.fxEstimated,
    };
  });
  const years = [...new Set(all.map((r) => r.year))].sort((a, b) => b - a);
  const rows = year == null ? all : all.filter((r) => r.year === year);
  const sum = (list, key) => (list.some((r) => r[key] == null) ? null : list.reduce((s, r) => s + r[key], 0));
  const sells = rows.filter((r) => r.type === 'sell');
  return {
    years,
    year,
    rows,
    totals: {
      boughtEur: sum(rows.filter((r) => r.type === 'buy'), 'totalEur'),
      soldEur: sum(sells, 'totalEur'),
      feesEur: sum(rows, 'feeEur'),
      realizedEur: sum(sells, 'realizedEur'),
      estimated: rows.some((r) => r.fxEstimated),
    },
  };
}

const HEAD = ['Datum', 'Soort', 'Munt', 'Aantal', 'Prijs per stuk (EUR)', 'Kosten (EUR)', 'Totaal (EUR)', 'Aankoopwaarde verkocht (EUR)', 'Gerealiseerd (EUR)', 'Wisselkoers geschat'];
const dmy = (d) => d.split('-').reverse().join('/');
const comma = (v, d = 2) => (v == null ? '' : v.toFixed(d).replace('.', ','));
const quantity = (v) => String(Number(v.toFixed(8))).replace('.', ',');

/** CSV voor Excel in België/Nederland: puntkomma, decimale komma, BOM. */
export function toCsv(report) {
  const lines = [HEAD, ...report.rows.map((r) => [
    dmy(r.date), r.type === 'buy' ? 'Aankoop' : 'Verkoop', r.coin, quantity(r.quantity), comma(r.priceEur, 8), comma(r.feeEur), comma(r.totalEur), comma(r.costEur), comma(r.realizedEur), r.fxEstimated ? 'ja' : '',
  ])];
  const t = report.totals;
  lines.push([], [`Gerealiseerd resultaat ${report.year ?? 'alle jaren'}`, '', '', '', '', '', '', '', comma(t.realizedEur)], [METHOD], [DISCLAIMER]);
  // Cellen die met = + @ beginnen zouden in Excel als formule uitgevoerd worden.
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+@\t\r]/.test(s) || /^-[^\d]/.test(s)) s = `'${s}`;
    return /[;"\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return `﻿${lines.map((l) => l.map(cell).join(';')).join('\r\n')}\r\n`;
}

/** Regels voor de PDF (vaste breedte). */
export function toLines(report, today) {
  const t = report.totals;
  const money = (v) => (v == null ? '?' : v.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const cols = (c) => `${c[0].padEnd(11)}${c[1].padEnd(9)}${c[2].padEnd(9)}${c[3].padStart(15)}${c[4].padStart(15)}${c[5].padStart(10)}${c[6].padStart(14)}${c[7].padStart(14)}`;
  return [
    { text: `Nova Signal Desk - transacties ${report.year ?? '(alle jaren)'}`, bold: true, size: 13 },
    { text: `Opgemaakt op ${dmy(today)}. Alle bedragen in EUR.` },
    { text: '' },
    { text: cols(['Datum', 'Soort', 'Munt', 'Aantal', 'Prijs/stuk', 'Kosten', 'Totaal', 'Gerealiseerd']), bold: true },
    ...report.rows.map((r) => ({
      text: cols([dmy(r.date), r.type === 'buy' ? 'Aankoop' : 'Verkoop', r.coin, quantity(r.quantity), r.priceEur == null ? '?' : r.priceEur.toLocaleString('nl-BE', { maximumFractionDigits: r.priceEur >= 1 ? 2 : 8 }), money(r.feeEur), money(r.totalEur), r.type === 'sell' ? money(r.realizedEur) : '']) + (r.fxEstimated ? ' *' : ''),
    })),
    { text: '' },
    { text: `Aankopen: € ${money(t.boughtEur)}   Verkopen: € ${money(t.soldEur)}   Kosten: € ${money(t.feesEur)}` },
    { text: `Gerealiseerd resultaat: € ${money(t.realizedEur)}`, bold: true },
    ...(t.estimated ? [{ text: '* wisselkoers van die dag was niet beschikbaar en is geschat' }] : []),
    { text: '' },
    { text: METHOD },
    { text: DISCLAIMER },
  ];
}
