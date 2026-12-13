// Gratis bronnen voor de scam-check (fase 11): DexScreener (paren en liquiditeit), GoPlus Security
// (contractcontrole), GeckoTerminal (pools) en CoinGecko (officiële contractadressen van gevolgde munten).
// Alles zonder key, via de gedeelde HTTP-client (cache, rate limit, backoff, hartslag).

/** Ondersteunde chains en hoe elke bron ze noemt. */
export const CHAINS = {
  ethereum: { label: 'Ethereum', goplus: '1', gecko: 'eth', coingecko: 'ethereum' },
  bsc: { label: 'BNB Chain', goplus: '56', gecko: 'bsc', coingecko: 'binance-smart-chain' },
  solana: { label: 'Solana', goplus: 'solana', gecko: 'solana', coingecko: 'solana' },
  base: { label: 'Base', goplus: '8453', gecko: 'base', coingecko: 'base' },
  arbitrum: { label: 'Arbitrum', goplus: '42161', gecko: 'arbitrum', coingecko: 'arbitrum-one' },
  polygon: { label: 'Polygon', goplus: '137', gecko: 'polygon_pos', coingecko: 'polygon-pos' },
  avalanche: { label: 'Avalanche', goplus: '43114', gecko: 'avax', coingecko: 'avalanche' },
  optimism: { label: 'Optimism', goplus: '10', gecko: 'optimism', coingecko: 'optimistic-ethereum' },
};

export const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isAddress = (a) => EVM_ADDRESS.test(a) || SOLANA_ADDRESS.test(a);

const num = (v) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) ? n : null;
};
/** Namen van onbekende tokens zijn niet-vertrouwde tekst: kort en zonder besturingstekens. */
export const cleanName = (s) => String(s ?? '').replace(/[\p{C}<>]/gu, '').trim().slice(0, 40);

export function createScamSources({ http, env }) {
  const get = async (url, source, opts = {}) =>
    (await http.getJson(url, { source, ttlMs: 10 * 60_000, staleOnErrorMs: 6 * 3_600_000, retries: 2, ...opts })).data;

  const pair = (p) => ({
    chain: p.chainId,
    address: String(p.baseToken?.address ?? ''),
    symbol: cleanName(p.baseToken?.symbol),
    name: cleanName(p.baseToken?.name),
    pairAddress: String(p.pairAddress ?? ''),
    liquidityUsd: num(p.liquidity?.usd),
    volume24hUsd: num(p.volume?.h24),
    createdAt: num(p.pairCreatedAt),
  });

  return {
    /** Tokens die op een naam of ticker lijken (er bestaan vaak veel namaakversies). */
    async search(query) {
      const data = await get(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(query)}`, 'dexscreener', { minIntervalMs: 500 });
      return (data?.pairs ?? []).map(pair).filter((p) => CHAINS[p.chain] && isAddress(p.address));
    },

    /** Alle handelsparen van een contract. */
    async pairs(address) {
      const data = await get(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(address)}`, 'dexscreener', { minIntervalMs: 500 });
      return (data?.pairs ?? []).map(pair);
    },

    /** Ruwe contractcontrole van GoPlus, of null als ze dit contract niet kennen. */
    async security(chain, address) {
      const id = CHAINS[chain].goplus;
      const url =
        chain === 'solana'
          ? `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${address}`
          : `https://api.gopluslabs.io/api/v1/token_security/${id}?contract_addresses=${address}`;
      const data = await get(url, 'goplus', { minIntervalMs: 2100 });
      const result = data?.result ?? {};
      // GoPlus meldt een snelheidslimiet of fout met HTTP 200 en een eigen code: dat is niet "onbekend token".
      if (data?.code !== undefined && ![1, 2].includes(data.code) && !Object.keys(result).length) throw new Error(`GoPlus gaf code ${data.code}: ${data.message ?? 'onbekende fout'}`);
      return result[address] ?? result[address.toLowerCase()] ?? null;
    },

    async pools(chain, address) {
      const data = await get(`https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].gecko}/tokens/${address}/pools`, 'geckoterminal', { minIntervalMs: 2100 });
      return (data?.data ?? []).map((d) => ({
        address: String(d.attributes?.address ?? ''),
        liquidityUsd: num(d.attributes?.reserve_in_usd),
        createdAt: Date.parse(d.attributes?.pool_created_at) || null,
      }));
    },

    /** Officiële contracten van een CoinGecko-munt: [{ chain, address }], hoofdblockchain eerst. Leeg = eigen blockchain (geen token). */
    async contracts(coingeckoId) {
      const headers = env?.COINGECKO_API_KEY ? { 'x-cg-demo-api-key': env.COINGECKO_API_KEY } : {};
      const data = await get(
        `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(coingeckoId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
        'coingecko',
        { ttlMs: 24 * 3_600_000, staleOnErrorMs: 30 * 24 * 3_600_000, minIntervalMs: 2100, headers },
      );
      const platforms = data?.platforms ?? {};
      return Object.entries(CHAINS)
        .map(([chain, c]) => ({ chain, address: String(platforms[c.coingecko] ?? '') }))
        .filter((c) => isAddress(c.address))
        // Eerst de blockchain waar de munt thuishoort, niet een overgezette kopie elders.
        .sort((a, b) => Number(CHAINS[b.chain].coingecko === data?.asset_platform_id) - Number(CHAINS[a.chain].coingecko === data?.asset_platform_id));
    },
  };
}
