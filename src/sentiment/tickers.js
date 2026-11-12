// Herkent welke munten een tekst bespreekt.
//  • `$BTC`            → altijd een munt (cashtag)
//  • `BTC` / `Bitcoin` → ticker in hoofdletters of volledige naam
// Woorden die ook gewoon Engels zijn (LINK, NEAR, HYPE, TRUMP, …) tellen enkel mét `$` of via hun volledige naam,
// anders zou "click the link" of "Trump said" bij de verkeerde munt belanden.

export const AMBIGUOUS_TICKERS = new Set(['LINK', 'HYPE', 'NEAR', 'TRUMP', 'SUI', 'ONE', 'GAS', 'BEAM', 'SUN', 'ALL', 'CAT', 'OP', 'TON', 'WIF', 'SPX']);
// Namen die ook een gewoon woord of persoon zijn: enkel als cashtag of ticker, niet via de naam.
const AMBIGUOUS_NAMES = new Set(['floki', 'pepe', 'sui', 'stellar', 'bonk', 'hedera']);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createTickerMatcher(coins) {
  const bySymbol = new Map(coins.map((c) => [c.symbol, c]));
  const nameToSymbol = new Map();
  for (const c of coins) {
    const full = c.name.toLowerCase();
    if (full.length >= 4 && !AMBIGUOUS_NAMES.has(full)) nameToSymbol.set(full, c.symbol);
  }
  // Veelgebruikte benamingen die niet in de configuratie staan.
  const extras = {
    'bitcoin cash': 'BCH', ripple: 'XRP', 'binance coin': 'BNB', hyperliquid: 'HYPE', toncoin: 'TON',
    'shiba inu': 'SHIB', dogwifhat: 'WIF', 'pudgy penguins': 'PENGU', spx6900: 'SPX', 'official trump': 'TRUMP',
  };
  for (const [name, sym] of Object.entries(extras)) if (bySymbol.has(sym)) nameToSymbol.set(name, sym);

  const names = [...nameToSymbol.keys()].sort((a, b) => b.length - a.length);
  const nameRe = names.length ? new RegExp(`\\b(${names.map(escapeRe).join('|')})\\b`, 'gi') : null;
  const cashRe = /\$([A-Za-z][A-Za-z0-9]{0,14})\b/g;
  const plainRe = /\b([A-Z][A-Z0-9]{2,14})\b/g;

  /** @returns {string[]} unieke symbolen in volgorde van voorkomen */
  return function match(text) {
    const found = new Set();
    const s = String(text ?? '');
    for (const m of s.matchAll(cashRe)) {
      const sym = m[1].toUpperCase();
      if (bySymbol.has(sym)) found.add(sym);
    }
    for (const m of s.matchAll(plainRe)) {
      const sym = m[1];
      if (bySymbol.has(sym) && !AMBIGUOUS_TICKERS.has(sym)) found.add(sym);
    }
    if (nameRe) for (const m of s.matchAll(nameRe)) found.add(nameToSymbol.get(m[1].toLowerCase()));
    return [...found];
  };
}
