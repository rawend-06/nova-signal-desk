import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreSentiment } from '../src/sentiment/lexicon.js';
import { createTickerMatcher } from '../src/sentiment/tickers.js';
import { detectNoise } from '../src/sentiment/noise.js';
import { mentionSpike, pumpDumpCheck } from '../src/sentiment/spikes.js';
import { detectEvents, extractEventDate } from '../src/sentiment/events.js';
import { parseFeed, stripHtml } from '../src/sources/rss.js';

const coins = [
  { symbol: 'BTC', name: 'Bitcoin' },
  { symbol: 'ETH', name: 'Ethereum' },
  { symbol: 'LINK', name: 'Chainlink' },
  { symbol: 'SUI', name: 'Sui' },
  { symbol: 'BCH', name: 'Bitcoin Cash' },
  { symbol: 'DOGE', name: 'Dogecoin' },
];

test('lexicon: positief, negatief, neutraal', () => {
  assert.ok(scoreSentiment('Bitcoin rally continues, very bullish breakout').score > 0.7);
  assert.ok(scoreSentiment('Exchange hacked, millions stolen in massive exploit').score < -0.7);
  assert.deepEqual(scoreSentiment('The committee meets on Tuesday'), { score: 0, strength: 0, hits: 0 });
});

test('lexicon: ontkenning draait de richting om, versterker vergroot', () => {
  const plain = scoreSentiment('this is bullish').score;
  const negated = scoreSentiment('this is not bullish').score;
  const boosted = scoreSentiment('this is extremely bullish').score;
  assert.ok(plain > 0 && negated < 0 && boosted > plain);
});

test('lexicon: vervoegde vormen worden herkend', () => {
  assert.ok(scoreSentiment('Bitcoin slumps below 70k').score < 0);
  assert.ok(scoreSentiment('Solana rallied after approval').score > 0);
  assert.ok(scoreSentiment('prices are surging').score > 0);
});

test('lexicon: score blijft binnen -1…1', () => {
  const s = scoreSentiment('crash crash crash dump plunge scam rugpull bankrupt hack'.repeat(5));
  assert.ok(s.score >= -1 && s.score <= 1 && s.strength <= 1);
});

test('tickers: cashtag, hoofdletter-ticker en naam', () => {
  const m = createTickerMatcher(coins);
  assert.deepEqual(m('$btc is up'), ['BTC']);
  assert.deepEqual(m('BTC and ETH both green'), ['BTC', 'ETH']);
  assert.deepEqual(m('Ethereum upgrade today'), ['ETH']);
  assert.deepEqual(m('Dogecoin pumps').sort(), ['DOGE']);
});

test('tickers: dubbelzinnige woorden tellen alleen met $ of volledige naam', () => {
  const m = createTickerMatcher(coins);
  assert.deepEqual(m('click the link to read more, LINK below'), []);
  assert.deepEqual(m('$LINK looks strong'), ['LINK']);
  assert.deepEqual(m('Chainlink partnership announced'), ['LINK']);
  assert.deepEqual(m('the sui river is wide'), []);
  assert.deepEqual(m('$SUI breakout'), ['SUI']);
});

test('tickers: "Bitcoin Cash" geeft alleen BCH, niet ook BTC', () => {
  const m = createTickerMatcher(coins);
  assert.deepEqual(m('Bitcoin Cash hard fork'), ['BCH']);
});

const post = (over = {}) => ({ text: 'Bitcoin looks strong this week, watching the 100k level closely.', author: 'a', coins: ['BTC'], ts: Date.now(), trusted: false, ...over });

test('ruis: link-only, spam, shill-lijst, nieuw account, duplicaten', () => {
  const state = { seen: new Map() };
  assert.equal(detectNoise(post(), state), null);
  assert.match(detectNoise(post({ text: 'https://example.com/abc' }), state), /link/);
  assert.match(detectNoise(post({ text: 'Join our telegram for guaranteed 100x gems!!' }), state), /spam/);
  assert.match(detectNoise(post({ text: 'many coins here', coins: ['A', 'B', 'C', 'D', 'E'] }), state), /shill/);
  const now = Date.now();
  assert.match(detectNoise(post({ text: 'Fresh account saying things about coins today', accountCreatedAt: now - 864e5, ts: now }), state), /nieuw account/);
  // Dezelfde tekst, andere auteur = duplicaat; dezelfde auteur = dubbele post.
  assert.match(detectNoise(post({ author: 'b' }), state), /duplicaat/);
  assert.match(detectNoise(post({ author: 'a' }), state), /dubbele post/);
});

test('ruis: betrouwbare bronnen worden niet afgekeurd', () => {
  assert.equal(detectNoise(post({ text: 'Airdrop announced', trusted: true }), { seen: new Map() }), null);
});

test('mention-spike: pas na genoeg historie, en niet bij toeval', () => {
  assert.equal(mentionSpike(50, [5, 6]).enoughHistory, false);
  assert.equal(mentionSpike(50, [5, 6]).spike, false);
  const s = mentionSpike(40, [10, 12, 8, 10]);
  assert.equal(s.spike, true);
  assert.equal(s.ratio, 4);
  assert.equal(mentionSpike(5, [1, 1, 1]).spike, false); // 5× maar te weinig in absolute zin
});

test('pump & dump: hype zonder nieuws en volume geeft waarschuwing', () => {
  const spike = { spike: true, enoughHistory: true };
  assert.equal(pumpDumpCheck(spike, { mentions24h: 40, news24h: 0, sentiment: 0.7 }, 1.0).warn, true);
  assert.equal(pumpDumpCheck(spike, { mentions24h: 40, news24h: 2, sentiment: 0.7 }, 1.0).warn, false); // er is nieuws
  assert.equal(pumpDumpCheck(spike, { mentions24h: 40, news24h: 0, sentiment: 0.7 }, 3.0).warn, false); // volume stijgt mee
  const unknown = pumpDumpCheck(spike, { mentions24h: 40, news24h: 0, sentiment: 0.7 }, null);
  assert.equal(unknown.warn, true);
  assert.match(unknown.reason, /volume kon niet/);
  assert.equal(pumpDumpCheck({ spike: false, enoughHistory: true }, { mentions24h: 5, news24h: 0, sentiment: 0.9 }, 1).warn, false);
});

test('events: datum uit tekst, alleen uit nieuwsbronnen', () => {
  const ref = Date.UTC(2026, 10, 12);
  assert.equal(extractEventDate('Token unlock on December 18', ref), Date.UTC(2026, 11, 18));
  assert.equal(extractEventDate('Meeting on 3 March', ref), Date.UTC(2027, 2, 3)); // voorbij → volgend jaar
  assert.equal(extractEventDate('vesting ends 2026-12-01', ref), Date.UTC(2026, 11, 1));
  assert.equal(extractEventDate('nothing here', ref), null);

  const news = { id: 'rss:1', kind: 'rss', source: 'CoinDesk', title: 'SUI faces $200M token unlock on December 18', text: '', ts: ref };
  const ev = detectEvents(news, ['SUI']);
  assert.equal(ev.length, 1);
  assert.deepEqual([ev[0].kind, ev[0].coin, ev[0].eventAt], ['unlock', 'SUI', Date.UTC(2026, 11, 18)]);
  assert.equal(detectEvents({ ...news, kind: 'reddit' }, ['SUI']).length, 0);
  const macro = detectEvents({ ...news, title: 'US CPI data due Thursday', text: '' }, ['BTC']);
  assert.equal(macro[0].coin, null);
});

test('rss: RSS 2.0 en Atom, CDATA en entiteiten', () => {
  const rss = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[Bitcoin &amp; ETH rally]]></title><link>https://x.test/a</link>
      <description>&lt;p&gt;Prices &lt;b&gt;surge&lt;/b&gt; today&lt;/p&gt;</description>
      <pubDate>Wed, 11 Nov 2026 10:00:00 GMT</pubDate><guid>g1</guid></item>
    </channel></rss>`;
  const [a] = parseFeed(rss);
  assert.equal(a.title, 'Bitcoin & ETH rally');
  assert.equal(a.summary, 'Prices surge today');
  assert.equal(a.url, 'https://x.test/a');
  assert.equal(a.ts, Date.UTC(2026, 10, 11, 10));

  const atom = `<feed><entry><title>Hello</title><link href="https://y.test/b"/><updated>2026-11-11T10:00:00Z</updated><id>tag:1</id><summary>Sum</summary></entry></feed>`;
  const [b] = parseFeed(atom);
  assert.deepEqual([b.title, b.url, b.summary, b.guid], ['Hello', 'https://y.test/b', 'Sum', 'tag:1']);
  assert.equal(stripHtml('<a>x</a> &#65;'), 'x A');
  assert.deepEqual(parseFeed('geen xml'), []);
});
