// Sociale bronnen: Reddit (officiële OAuth-API), Bluesky (AT Protocol XRPC) en CryptoPanic (optioneel).
// Alles is optioneel: zonder sleutels in .env slaat Pulse die bron over en meldt dat eerlijk.
// Telegram (GramJS) is bewust niet ingebouwd — zie PROGRESS.md.
//
// Bluesky gebruiken we rechtstreeks via de officiële XRPC-endpoints (twee eenvoudige HTTP-calls) in plaats van
// het zware `@atproto/api`-pakket; dat bespaart een dependency en blijft hetzelfde protocol.

const MAX_TEXT = 600;
const REFRESH_MARGIN_MS = 5 * 60_000;

async function postJson(fetchImpl, url, { headers, body, form, timeoutMs = 15_000, signal }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('Time-out')), timeoutMs);
  const onAbort = () => ctrl.abort(signal.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', Accept: 'application/json', ...headers },
      body: form ? new URLSearchParams(form).toString() : JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

const UA = 'NovaSignalDesk/0.1 (self-hosted; read-only)';

export function createReddit({ http, env, fetchImpl = globalThis.fetch, now = Date.now }) {
  const configured = !!(env?.REDDIT_CLIENT_ID && env?.REDDIT_CLIENT_SECRET && env?.REDDIT_USERNAME && env?.REDDIT_PASSWORD);
  let token = null; // { value, expiresAt }

  async function getToken(signal) {
    if (token && token.expiresAt - REFRESH_MARGIN_MS > now()) return token.value;
    const basic = Buffer.from(`${env.REDDIT_CLIENT_ID}:${env.REDDIT_CLIENT_SECRET}`).toString('base64');
    const data = await postJson(fetchImpl, 'https://www.reddit.com/api/v1/access_token', {
      headers: { Authorization: `Basic ${basic}`, 'User-Agent': `${UA} u/${env.REDDIT_USERNAME}` },
      form: { grant_type: 'password', username: env.REDDIT_USERNAME, password: env.REDDIT_PASSWORD },
      signal,
    });
    if (!data?.access_token) throw new Error(`Reddit-login mislukt${data?.error ? `: ${data.error}` : ''}`);
    token = { value: data.access_token, expiresAt: now() + (Number(data.expires_in) || 3600) * 1000 };
    return token.value;
  }

  return {
    configured,
    /** @param {{ subreddit: string, weight: number, meme?: boolean }} sub */
    async fetch(sub, { signal } = {}) {
      if (!configured) throw new Error('Reddit niet ingesteld (REDDIT_* in .env)');
      const bearer = await getToken(signal);
      const { data } = await http.getJson(`https://oauth.reddit.com/r/${encodeURIComponent(sub.subreddit)}/new?limit=60&raw_json=1`, {
        source: 'reddit',
        ttlMs: 5 * 60_000,
        staleOnErrorMs: 3 * 3_600_000,
        minIntervalMs: 1100, // officiële limiet ≈ 60 verzoeken/min
        headers: { Authorization: `Bearer ${bearer}`, 'User-Agent': `${UA} u/${env.REDDIT_USERNAME}` },
        signal,
      });
      return (data?.data?.children ?? [])
        .map((c) => c.data)
        .filter((p) => p && !p.stickied && !p.over_18)
        .map((p) => ({
          id: `reddit:${p.name ?? p.id}`,
          kind: 'reddit',
          source: `r/${sub.subreddit}`,
          author: p.author ?? null,
          title: String(p.title ?? '').slice(0, 200),
          text: `${p.title ?? ''}. ${p.selftext ?? ''}`.slice(0, MAX_TEXT),
          url: p.permalink ? `https://www.reddit.com${p.permalink}` : null,
          ts: Math.round((p.created_utc ?? now() / 1000) * 1000),
          weight: sub.weight,
          trusted: false,
          score: p.score ?? null,
        }));
    },
  };
}

export function createBluesky({ http, env, fetchImpl = globalThis.fetch, now = Date.now }) {
  const configured = !!(env?.BLUESKY_HANDLE && env?.BLUESKY_APP_PASSWORD);
  const HOST = 'https://bsky.social/xrpc';
  let session = null; // { jwt, expiresAt }

  async function getJwt(signal) {
    if (session && session.expiresAt > now()) return session.jwt;
    const data = await postJson(fetchImpl, `${HOST}/com.atproto.server.createSession`, {
      body: { identifier: env.BLUESKY_HANDLE, password: env.BLUESKY_APP_PASSWORD },
      headers: { 'User-Agent': UA },
      signal,
    });
    if (!data?.accessJwt) throw new Error('Bluesky-login mislukt');
    session = { jwt: data.accessJwt, expiresAt: now() + 50 * 60_000 }; // token leeft ±2 u; ruim vóór het verloopt vernieuwen
    return session.jwt;
  }

  const toPost = (item, { source, weight, trusted }) => {
    const rec = item.record ?? {};
    const handle = item.author?.handle ?? null;
    const created = Date.parse(item.author?.createdAt ?? '');
    const rkey = String(item.uri ?? '').split('/').pop();
    return {
      id: `bluesky:${item.cid ?? item.uri}`,
      kind: 'bluesky',
      source,
      author: handle,
      title: '',
      text: String(rec.text ?? '').slice(0, MAX_TEXT),
      url: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : null,
      ts: Math.min(Date.parse(rec.createdAt ?? item.indexedAt ?? '') || now(), now()),
      weight,
      trusted,
      accountCreatedAt: Number.isFinite(created) ? created : null,
    };
  };

  async function call(path, params, signal) {
    const jwt = await getJwt(signal);
    const qs = new URLSearchParams(params).toString();
    const { data } = await http.getJson(`${HOST}/${path}?${qs}`, {
      source: 'bluesky',
      ttlMs: 5 * 60_000,
      staleOnErrorMs: 3 * 3_600_000,
      minIntervalMs: 400,
      retries: 2,
      headers: { Authorization: `Bearer ${jwt}`, 'User-Agent': UA },
      signal,
    });
    return data;
  }

  return {
    configured,
    /** Zoekt recente posts over een munt (query = naam of $TICKER). */
    async search(query, { signal } = {}) {
      if (!configured) throw new Error('Bluesky niet ingesteld (BLUESKY_* in .env)');
      const data = await call('app.bsky.feed.searchPosts', { q: query, limit: '25', sort: 'latest' }, signal);
      return (data?.posts ?? []).map((p) => toPost(p, { source: 'Bluesky', weight: 1, trusted: false }));
    },
    /** Recente posts van een vertrouwd account. */
    async feed(account, { signal } = {}) {
      if (!configured) throw new Error('Bluesky niet ingesteld (BLUESKY_* in .env)');
      const data = await call('app.bsky.feed.getAuthorFeed', { actor: account.handle, limit: '25', filter: 'posts_no_replies' }, signal);
      return (data?.feed ?? [])
        .filter((f) => !f.reason) // geen reposts
        .map((f) => toPost(f.post, { source: account.handle, weight: account.weight, trusted: true }));
    },
  };
}

export function createCryptoPanic({ http, env, now = Date.now }) {
  const configured = !!env?.CRYPTOPANIC_API_KEY;
  return {
    configured,
    async fetch({ signal } = {}) {
      if (!configured) throw new Error('CryptoPanic niet ingesteld (CRYPTOPANIC_API_KEY in .env)');
      const url = `https://cryptopanic.com/api/free/v1/posts/?auth_token=${encodeURIComponent(env.CRYPTOPANIC_API_KEY)}&public=true&kind=news`;
      const { data } = await http.getJson(url, { source: 'cryptopanic', ttlMs: 10 * 60_000, staleOnErrorMs: 3 * 3_600_000, minIntervalMs: 1000, retries: 2, signal });
      return (data?.results ?? []).map((r) => ({
        id: `cryptopanic:${r.id}`,
        kind: 'cryptopanic',
        source: r.source?.title ?? 'CryptoPanic',
        author: r.source?.title ?? null,
        title: String(r.title ?? '').slice(0, 200),
        text: String(r.title ?? '').slice(0, MAX_TEXT),
        url: r.url ?? null,
        ts: Math.min(Date.parse(r.published_at ?? '') || now(), now()),
        weight: 2,
        trusted: true,
        coinsHint: (r.currencies ?? []).map((c) => String(c.code ?? '').toUpperCase()).filter(Boolean),
      }));
    },
  };
}
