// Gratis bronnen voor nieuwe tokens (fase 12 en 13): DexScreener (nieuwe profielen en koersen),
// GeckoTerminal (nieuwe pools) en CoinGecko (noteert een exchange dit contract?). Alles zonder key.
import { CHAINS, cleanName, isAddress } from './scam.js';

const BATCH = 30; // maximum per DexScreener-oproep
const num = (v) => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : null;
};
const add = (a, b) => (b == null ? a : (a ?? 0) + b);
const httpsUrl = (u) => (typeof u === 'string' && u.startsWith('https://') ? u.slice(0, 200) : null);
const gecko = Object.entries(CHAINS).map(([chain, c]) => [`${c.gecko}_`, chain]);

/** Alle paren van één token samenvoegen: liquiditeit en volume optellen, koers van het grootste paar. */
export function mergePairs(chain, address, pairs) {
  const mine = pairs.filter((p) => String(p.baseToken?.address ?? '').toLowerCase() === address.toLowerCase());
  if (!mine.length) return null;
  const main = [...mine].sort((a, b) => (num(b.liquidity?.usd) ?? 0) - (num(a.liquidity?.usd) ?? 0))[0];
  const t = { chain, address, symbol: cleanName(main.baseToken?.symbol), name: cleanName(main.baseToken?.name), priceUsd: num(main.priceUsd), liquidityUsd: null, volume24hUsd: null, volumeH1Usd: null, buysH1: null, sellsH1: null, createdAt: null, websites: [], socials: [] };
  for (const p of mine) {
    t.liquidityUsd = add(t.liquidityUsd, num(p.liquidity?.usd));
    t.volume24hUsd = add(t.volume24hUsd, num(p.volume?.h24));
    t.volumeH1Usd = add(t.volumeH1Usd, num(p.volume?.h1));
    t.buysH1 = add(t.buysH1, num(p.txns?.h1?.buys));
    t.sellsH1 = add(t.sellsH1, num(p.txns?.h1?.sells));
    const born = num(p.pairCreatedAt);
    if (born && (!t.createdAt || born < t.createdAt)) t.createdAt = born;
  }
  t.websites = [...new Set((main.info?.websites ?? []).map((w) => httpsUrl(w.url)).filter(Boolean))].slice(0, 3);
  t.socials = [...new Set((main.info?.socials ?? []).map((s) => httpsUrl(s.url)).filter(Boolean))].slice(0, 5);
  return t;
}

export function createDiscoverySources({ http, env }) {
  const get = async (url, source, opts = {}) => (await http.getJson(url, { source, retries: 2, minIntervalMs: 1100, ...opts })).data;

  return {
    /** Tokens die net een profiel op DexScreener kregen. */
    async profiles() {
      const data = await get('https://api.dexscreener.com/token-profiles/latest/v1', 'dexscreener', { ttlMs: 60_000 });
      return (Array.isArray(data) ? data : []).filter((p) => CHAINS[p.chainId] && isAddress(p.tokenAddress)).map((p) => ({ chain: p.chainId, address: p.tokenAddress, source: 'DexScreener', createdAt: null }));
    },

    /** Pas aangemaakte pools op GeckoTerminal. */
    async newPools() {
      const data = await get('https://api.geckoterminal.com/api/v2/networks/new_pools?page=1', 'geckoterminal', { ttlMs: 60_000, minIntervalMs: 2100 });
      return (data?.data ?? []).flatMap((d) => {
        const id = String(d.relationships?.base_token?.data?.id ?? '');
        const match = gecko.find(([prefix]) => id.startsWith(prefix));
        const address = match && id.slice(match[0].length);
        return address && isAddress(address) ? [{ chain: match[1], address, source: 'GeckoTerminal', createdAt: Date.parse(d.attributes?.pool_created_at) || null }] : [];
      });
    },

    /**
     * Huidige stand van meerdere tokens op één chain (één oproep per 30).
     * @returns {Promise<Map<string, object>>} adres (zoals gevraagd) → samengevoegde gegevens; ontbreekt = geen handelspaar
     */
    async tokens(chain, addresses, { ttlMs = 60_000 } = {}) {
      const out = new Map();
      for (let i = 0; i < addresses.length; i += BATCH) {
        const part = addresses.slice(i, i + BATCH);
        const data = await get(`https://api.dexscreener.com/tokens/v1/${chain}/${part.map(encodeURIComponent).join(',')}`, 'dexscreener', { ttlMs, minIntervalMs: 500 });
        for (const address of part) {
          const t = mergePairs(chain, address, Array.isArray(data) ? data : []);
          if (t) out.set(address, t);
        }
      }
      return out;
    },

    /** Grote exchanges die dit contract noteren volgens CoinGecko ([] = onbekend bij CoinGecko). */
    async exchanges(chain, address) {
      const headers = env?.COINGECKO_API_KEY ? { 'x-cg-demo-api-key': env.COINGECKO_API_KEY } : {};
      try {
        const data = await get(
          `https://api.coingecko.com/api/v3/coins/${CHAINS[chain].coingecko}/contract/${address}?localization=false&tickers=true&market_data=false&community_data=false&developer_data=false`,
          'coingecko',
          { ttlMs: 3_600_000, minIntervalMs: 2100, headers, retries: 1 },
        );
        return [...new Set((data?.tickers ?? []).map((t) => cleanName(t.market?.name)).filter(Boolean))];
      } catch (err) {
        if (err.status === 404) return [];
        throw err;
      }
    },

    /** De startpagina van een officieel domein uit de config (voor het contractadres). */
    async page(domain) {
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return '';
      return get(`https://${domain}/`, 'officiele-site', { as: 'text', ttlMs: 5 * 60_000, retries: 1 });
    },
  };
}
