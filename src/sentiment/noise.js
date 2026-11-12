// Ruisfilter: herkent bot-/spamachtige posts zodat die niet meetellen in sentiment en mention-spikes.
// Elke regel geeft een korte reden terug (getoond in de UI); geen reden = post is in orde.

const SHILL = /\b(100x|1000x|guaranteed|risk[- ]free|airdrop|giveaway|join (?:my |our |the )?(?:telegram|discord|group)|dm me|next gem|financial freedom|presale|pre-sale|signals? group|free signals)\b/i;
const NEW_ACCOUNT_DAYS = 7;
const MAX_COINS_PER_POST = 4;

export const normalizeForDedupe = (t) =>
  String(t ?? '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^a-z0-9$ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const withoutLinks = (t) => String(t ?? '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();

/**
 * @param {{ text: string, author?: string|null, coins: string[], accountCreatedAt?: number|null, trusted?: boolean, ts: number }} post
 * @param {{ seen: Map<string, string> }} state  genormaliseerde tekst → eerste auteur (voor duplicaten)
 * @returns {string|null} reden of null
 */
export function detectNoise(post, state) {
  // Betrouwbare bronnen (nieuws, geconfigureerde accounts) slaan we niet af op stijl.
  if (post.trusted) return null;
  const clean = withoutLinks(post.text);
  if (clean.length < 12) return 'alleen een link of te kort';
  if (SHILL.test(post.text)) return 'spam/promotie';
  if (post.coins.length > MAX_COINS_PER_POST) return `noemt ${post.coins.length} munten (shill-lijst)`;
  if (post.accountCreatedAt && post.ts - post.accountCreatedAt < NEW_ACCOUNT_DAYS * 864e5) return 'nieuw account (< 7 dagen)';

  const key = normalizeForDedupe(post.text);
  if (key.length >= 20) {
    const first = state.seen.get(key);
    if (first !== undefined) return first !== (post.author ?? '') ? 'duplicaat van een andere account' : 'dubbele post';
    state.seen.set(key, post.author ?? '');
  }
  return null;
}
