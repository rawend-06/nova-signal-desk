// RSS/Atom-nieuws. Eigen kleine parser (geen extra dependency): leest RSS 2.0 (<item>) en Atom (<entry>).
import crypto from 'node:crypto';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Haalt HTML-tags weg en decodeert entiteiten. */
export function stripHtml(s) {
  // Feeds bevatten HTML soms als escaped tekst (&lt;p&gt;): eerst decoderen, dan tags weghalen, dan nogmaals decoderen.
  const noCdata = String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decodeEntities(decodeEntities(noCdata).replace(/<\/?[a-z][^>]*>/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const m = block.match(re);
  return m ? m[1] : null;
}

function atomLink(block) {
  const m = block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i);
  return m ? decodeEntities(m[1]) : null;
}

/** @returns {{ title: string, summary: string, url: string|null, ts: number|null, guid: string|null }[]} */
export function parseFeed(xml) {
  const text = String(xml ?? '');
  const blocks = [...text.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]);
  return blocks.map((b) => {
    const title = stripHtml(tag(b, 'title') ?? '');
    const summary = stripHtml(tag(b, 'description') ?? tag(b, 'summary') ?? tag(b, 'content:encoded') ?? tag(b, 'content') ?? '');
    const link = stripHtml(tag(b, 'link') ?? '') || atomLink(b);
    const dateRaw = stripHtml(tag(b, 'pubDate') ?? tag(b, 'published') ?? tag(b, 'updated') ?? tag(b, 'dc:date') ?? '');
    const ts = dateRaw ? Date.parse(dateRaw) : NaN;
    const guid = stripHtml(tag(b, 'guid') ?? tag(b, 'id') ?? '') || null;
    return { title, summary, url: link || null, ts: Number.isFinite(ts) ? ts : null, guid };
  });
}

const MAX_TEXT = 600;

export function createRss({ http }) {
  return {
    /**
     * Haalt één feed op → posts in het gedeelde formaat van Pulse.
     * @param {{ name: string, url: string, weight: number }} feed
     */
    async fetch(feed, { signal, now = Date.now() } = {}) {
      const { data: xml } = await http.getText(feed.url, {
        source: `rss.${feed.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}`,
        ttlMs: 5 * 60_000,
        staleOnErrorMs: 3 * 3_600_000,
        minIntervalMs: 500,
        retries: 2,
        signal,
      });
      return parseFeed(xml)
        .filter((i) => i.title)
        .slice(0, 40)
        .map((i) => {
          const key = i.guid ?? i.url ?? i.title;
          return {
            id: `rss:${crypto.createHash('sha1').update(`${feed.name}|${key}`).digest('hex').slice(0, 20)}`,
            kind: 'rss',
            source: feed.name,
            author: feed.name,
            title: i.title.slice(0, 200),
            text: (i.summary || i.title).slice(0, MAX_TEXT),
            url: i.url,
            ts: Math.min(i.ts ?? now, now), // datum in de toekomst = onbetrouwbaar
            weight: feed.weight,
            trusted: true,
          };
        });
    },
  };
}
