// Hype-modus (fase 13): aankondigingen van nieuwe tokens door bekende namen herkennen. Pure functies.

const TOKEN_WORD = /\b(token|memecoin|meme coin|coin|airdrop)\b/i;
const LAUNCH_WORD = /\b(launch\w*|announc\w*|unveil\w*|introduc\w*|releas\w*|debut\w*|lanceer\w*|lancering|official)\b/i;
const ADDRESSES = /\b(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})\b/g;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordOf = (names) => new RegExp(`(?<![\\p{L}\\p{N}])(${names.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'iu');
const textOf = (p) => `${p.title ?? ''} ${p.text ?? ''}`;

/** Contractadressen in een tekst. Lange gewone woorden tellen niet (een adres heeft cijfers én hoofdletters). */
export function addressesIn(text) {
  return [...new Set(String(text ?? '').match(ADDRESSES) ?? [])].filter((a) => a.startsWith('0x') || (/\d/.test(a) && /[A-Z]/.test(a) && /[a-z]/.test(a)));
}

const isOfficial = (post, entry) => post.kind === 'bluesky' && (entry.bluesky ?? []).some((h) => h.toLowerCase() === String(post.author ?? '').toLowerCase());

/**
 * @param {object[]} posts  recente posts uit Pulse (nieuws, Reddit, Bluesky)
 * @param {{name:string, aliases?:string[], domains?:string[], bluesky?:string[]}[]} names
 * @returns {{ entry: object, posts: object[], sources: number, fromOfficial: boolean }[]}
 */
export function findAnnouncements(posts, names, { minSources = 2 } = {}) {
  return names.flatMap((entry) => {
    const who = wordOf([entry.name, ...(entry.aliases ?? [])]);
    const hits = posts.filter((p) => {
      const text = textOf(p);
      return (isOfficial(p, entry) || who.test(text)) && TOKEN_WORD.test(text) && LAUNCH_WORD.test(text);
    });
    const sources = new Set(hits.map((p) => `${p.kind}:${p.source}`)).size;
    const fromOfficial = hits.some((p) => isOfficial(p, entry));
    // Eén los bericht is te weinig: minstens twee bronnen, of het officiële account zelf.
    return fromOfficial || sources >= minSources ? [{ entry, posts: hits, sources, fromOfficial }] : [];
  });
}

/**
 * Het officiële contract, uitsluitend uit officiële bronnen. Bij nul of meerdere adressen: onbekend.
 * @param {string[]} officialTexts  berichten van het officiële account en tekst van de officiële website
 */
export function officialAddress(officialTexts) {
  const found = [...new Set(officialTexts.flatMap(addressesIn))];
  return found.length === 1 ? found[0] : null;
}

export function officialPosts(posts, entry) {
  return posts.filter((p) => isOfficial(p, entry));
}
