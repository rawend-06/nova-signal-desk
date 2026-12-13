// Bouwt alle databronnen rond één gedeelde HTTP-client.
import { createHttpClient } from './http.js';
import { createBinance } from './binance.js';
import { createCoinGecko } from './coingecko.js';
import { createFearGreed, createFx } from './macro.js';
import { createRss } from './rss.js';
import { createScamSources } from './scam.js';
import { createDiscoverySources } from './discovery.js';
import { createReddit, createBluesky, createCryptoPanic } from './social.js';

export function createSources({ env, log, heartbeats, http } = {}) {
  const client = http ?? createHttpClient({ log: log?.child('http'), heartbeats });
  return {
    binance: createBinance({ http: client }),
    coingecko: createCoinGecko({ http: client, apiKey: env?.COINGECKO_API_KEY ?? '' }),
    feargreed: createFearGreed({ http: client }),
    fx: createFx({ http: client }),
    rss: createRss({ http: client }),
    reddit: createReddit({ http: client, env }),
    bluesky: createBluesky({ http: client, env }),
    cryptopanic: createCryptoPanic({ http: client, env }),
    scam: createScamSources({ http: client, env }),
    discovery: createDiscoverySources({ http: client, env }),
  };
}
