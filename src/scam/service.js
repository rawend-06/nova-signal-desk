// Scam-check uitvoeren: bronnen bevragen, beoordelen en de uitslag bewaren.
import { analyzeToken } from './analyze.js';
import { CHAINS, EVM_ADDRESS, SOLANA_ADDRESS, isAddress } from '../sources/scam.js';

const HOUR = 3_600_000;

const pct = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v) * 100);

/** Losse cijfers uit GoPlus (null = onbekend). */
function factsOf(security) {
  if (!security) return null;
  const count = Number(security.holder_count);
  const top = (security.holders ?? []).slice(0, 10).map((h) => pct(h.percent)).filter((v) => v != null);
  return {
    holderCount: Number.isFinite(count) && count > 0 ? count : null,
    creatorPct: pct(security.creator_percent),
    ownerPct: pct(security.owner_percent),
    top10Pct: top.length ? top.reduce((a, b) => a + b, 0) : null,
  };
}
const CACHE_MS = HOUR;
const CHAT_CACHE_MS = 12 * HOUR;
const ASKS_SCAM = /\b(scam\w*|oplicht\w*|honeypot|rug ?pull\w*|contract|veilig\w*|nep\w*|betrouwbaar)\b/i;
const ADDRESS_IN_TEXT = /\b(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})\b/;

export class ScamError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function createScamCheck({ repo, sources, coins, log }) {
  const bySymbol = new Map(coins.map((c) => [c.symbol, c]));
  const source = () => sources.scam;

  /** Tokens die bij een naam of ticker horen, het meest verhandelde eerst. Eén regel per contract. */
  async function search(query) {
    const pairs = await source()
      .search(query)
      .catch((err) => {
        log?.warn('Scam-check: zoeken mislukt', { err: err.message });
        throw new ScamError('Zoeken lukt nu niet (DexScreener reageert niet). Probeer later opnieuw.', 503);
      });
    const found = new Map();
    for (const p of pairs) {
      const key = `${p.chain}:${p.address}`;
      const c = found.get(key) ?? { chain: p.chain, chainLabel: CHAINS[p.chain].label, address: p.address, symbol: p.symbol, name: p.name, liquidityUsd: 0, createdAt: p.createdAt };
      c.liquidityUsd += p.liquidityUsd ?? 0;
      if (p.createdAt && (!c.createdAt || p.createdAt < c.createdAt)) c.createdAt = p.createdAt;
      found.set(key, c);
    }
    return [...found.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd).slice(0, 10);
  }

  async function chainOf(address) {
    if (!EVM_ADDRESS.test(address)) return 'solana';
    // Eenzelfde 0x-adres kan op meerdere chains bestaan: neem die met de meeste liquiditeit.
    const pairs = await source().pairs(address).catch(() => []);
    const best = pairs.filter((p) => CHAINS[p.chain]).sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0];
    return best?.chain ?? null;
  }

  /** Controleert één contract (uit de cache als die vers genoeg is). */
  async function check({ address, chain = null, maxAgeMs = CACHE_MS, now = Date.now() }) {
    if (!isAddress(address)) throw new ScamError('Dat is geen geldig contractadres.');
    if (chain && !CHAINS[chain]) throw new ScamError('Deze blockchain wordt niet ondersteund.');
    if (chain && (chain === 'solana') !== SOLANA_ADDRESS.test(address)) throw new ScamError('Dat adres past niet bij die blockchain.');
    const where = chain ?? (await chainOf(address));
    if (!where) throw new ScamError('Dit contract is op geen ondersteunde blockchain met een handelspaar gevonden. Kies zelf de blockchain.', 404);
    const key = where === 'solana' ? address : address.toLowerCase();
    const cached = repo.get(where, key);
    if (cached && now - cached.ts < maxAgeMs) return cached;

    const attempt = (p) =>
      p.catch((err) => {
        log?.warn('Scam-check: bron mislukt', { err: err.message });
        return undefined;
      });
    const [security, pairs, pools] = await Promise.all([
      attempt(source().security(where, key)),
      attempt(source().pairs(address)),
      attempt(source().pools(where, address)),
    ]);
    if (security === undefined && pairs === undefined && pools === undefined) {
      if (cached) return { ...cached, stale: true };
      throw new ScamError('Geen enkele bron reageert. Probeer later opnieuw.', 503);
    }
    const token = (pairs ?? []).find((p) => p.chain === where && p.address.toLowerCase() === address.toLowerCase());
    const result = {
      chain: where,
      chainLabel: CHAINS[where].label,
      address: key,
      symbol: token?.symbol ?? null,
      name: token?.name ?? null,
      facts: factsOf(security),
      sources: { goplus: security === undefined ? 'mislukt' : security === null ? 'onbekend' : 'ok', dexscreener: pairs === undefined ? 'mislukt' : 'ok', geckoterminal: pools === undefined ? 'mislukt' : 'ok' },
      ...analyzeToken({ chain: where, address: key, security: security ?? null, pairs: pairs ?? null, pools: pools ?? null, now }),
    };
    repo.save(where, key, now, result);
    return { ...result, ts: now };
  }

  /** Voor een gevolgde munt: haal het officiële contract op bij CoinGecko en controleer dat. */
  async function checkCoin(symbol, opts = {}) {
    const coin = bySymbol.get(symbol);
    if (!coin) throw new ScamError(`Onbekende munt ${symbol}.`, 404);
    const contracts = await source()
      .contracts(coin.coingeckoId)
      .catch(() => {
        throw new ScamError('Het officiële contractadres kon niet opgehaald worden (CoinGecko). Probeer later opnieuw.', 503);
      });
    if (!contracts.length) return { coin: symbol, native: true, verdict: `${symbol} heeft een eigen blockchain (geen token-contract), dus een contractcontrole is niet van toepassing.` };
    return { coin: symbol, ...(await check({ ...contracts[0], ...opts })) };
  }

  /** Compacte uitslag voor de chat: alleen onze eigen teksten, geen namen uit externe bronnen. */
  const compact = (label, r) => ({
    over: label,
    ...(r.native ? { uitslag: r.verdict } : { blockchain: r.chainLabel, uitslag: r.verdict, risicoscore: r.score, punten: r.checks.map((c) => `${c.label}: ${c.text}`) }),
  });

  /** Gegevens voor een chatvraag: bij een contractadres, een meme coin of een vraag naar oplichting. */
  async function forChat(message, symbols = []) {
    const address = ADDRESS_IN_TEXT.exec(message)?.[1];
    const targets = address ? [{ label: address }] : symbols.filter((s) => bySymbol.get(s)?.meme || ASKS_SCAM.test(message)).slice(0, 1).map((s) => ({ label: s, symbol: s }));
    const out = [];
    for (const t of targets) {
      try {
        const r = t.symbol ? await checkCoin(t.symbol, { maxAgeMs: CHAT_CACHE_MS }) : await check({ address, maxAgeMs: CHAT_CACHE_MS });
        out.push(compact(t.label, r));
      } catch (err) {
        out.push({ over: t.label, uitslag: `Scam-check niet gelukt: ${err.message}` });
      }
    }
    return out;
  }

  return { search, check, checkCoin, forChat, recent: (n) => repo.recent(n) };
}
