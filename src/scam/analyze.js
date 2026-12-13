// Scam-check (fase 11, punt 1): van de ruwe gegevens naar een risicoscore met uitleg per punt (pure functie).
// Nooit "veilig": ontbreekt een controle, dan staat die op "onbekend" en is de uitslag onvolledig.

const DAY = 86_400_000;
const WEIGHT = { bad: 30, warn: 12 };
const BURN = new Set(['0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000dead', '1nc1nerator11111111111111111111111111111111']);

const yes = (v) => v === '1' || v === 1 || v === true;
const known = (v) => v !== undefined && v !== null && v !== '';
const num = (v) => (known(v) && Number.isFinite(Number(v)) ? Number(v) : null);
const nl = (v, d = 1) => v.toLocaleString('nl-BE', { maximumFractionDigits: d });
const usd = (v) => `$ ${Math.round(v).toLocaleString('nl-BE')}`;
const burned = (h) => BURN.has(String(h.address ?? h.account ?? '').toLowerCase()) || /burn|dead|null/i.test(h.tag ?? '');
const locked = (h) => yes(h.is_locked) || burned(h);
/** Solana-vlaggen zijn objecten met een `status`; EVM-vlaggen zijn "0"/"1". */
const flag = (v) => (v && typeof v === 'object' ? v.status : v);

const check = (key, label, level, text) => ({ key, label, level, text });
const unknown = (key, label) => check(key, label, 'unknown', 'Kon niet gecontroleerd worden.');

function honeypot(s, sol) {
  const label = 'Kan je weer verkopen? (honeypot)';
  if (sol) {
    if (yes(flag(s.non_transferable))) return check('honeypot', label, 'bad', 'Dit token kan niet verplaatst worden.');
    if (String(s.default_account_state) === '2') return check('honeypot', label, 'bad', 'Nieuwe rekeningen staan standaard bevroren: verkopen kan geblokkeerd zijn.');
    return known(flag(s.non_transferable)) ? check('honeypot', label, 'ok', 'Geen blokkade op overdragen gevonden.') : unknown('honeypot', label);
  }
  if (yes(s.is_honeypot) || yes(s.cannot_sell_all) || yes(s.cannot_buy))
    return check('honeypot', label, 'bad', 'Honeypot-kenmerken: kopen lukt, maar (volledig) verkopen niet.');
  return known(s.is_honeypot) ? check('honeypot', label, 'ok', 'Geen honeypot gevonden in de test van GoPlus.') : unknown('honeypot', label);
}

function taxes(s, sol) {
  const label = 'Koop- en verkooptaks';
  if (sol) {
    const rate = num(s.transfer_fee?.current_fee_rate?.fee_rate);
    if (rate == null) return s.transfer_fee ? check('tax', label, 'ok', 'Geen overdrachtskosten ingesteld.') : unknown('tax', label);
    const pct = rate / 100;
    return check('tax', label, pct > 10 ? 'bad' : pct > 0 ? 'warn' : 'ok', `Overdrachtskosten: ${nl(pct, 2)}%.`);
  }
  const buy = num(s.buy_tax);
  const sell = num(s.sell_tax);
  if (buy == null && sell == null) return unknown('tax', label);
  const max = Math.max(buy ?? 0, sell ?? 0) * 100;
  const text = `Koop ${buy == null ? '?' : `${nl(buy * 100)}%`}, verkoop ${sell == null ? '?' : `${nl(sell * 100)}%`}.`;
  if (max > 10) return check('tax', label, 'bad', `${text} Zo'n hoge taks eet je winst (en inleg) op.`);
  if (max > 3 || yes(s.slippage_modifiable)) return check('tax', label, 'warn', `${text}${yes(s.slippage_modifiable) ? ' De maker kan de taks nog wijzigen.' : ''}`);
  return check('tax', label, 'ok', text);
}

function liquidityLock(s, token) {
  const label = 'Liquiditeit vergrendeld of verbrand?';
  const holders = s.lp_holders ?? [];
  if (holders.length) {
    const share = holders.filter(locked).reduce((sum, h) => sum + (num(h.percent) ?? 0), 0) * 100;
    const text = `${nl(Math.min(100, share), 0)}% van de grootste liquiditeitsaandelen is vergrendeld of verbrand.`;
    if (share >= 80) return check('lock', label, 'ok', text);
    // Liquiditeitsaandelen in het tokencontract zelf: vaak onbeweegbaar, maar dat kunnen we niet nagaan.
    const self = holders.filter((h) => !locked(h) && String(h.address ?? '').toLowerCase() === token).reduce((sum, h) => sum + (num(h.percent) ?? 0), 0) * 100;
    if (share + self >= 80) return check('lock', label, 'warn', `${nl(Math.min(100, self), 0)}% van de liquiditeitsaandelen zit in het tokencontract zelf. Of ze daar ooit uit kunnen, is niet na te gaan.`);
    return check('lock', label, share >= 50 ? 'warn' : 'bad', `${text} Wie de rest heeft, kan de liquiditeit weghalen ("rug pull").`);
  }
  const burn = (s.dex ?? []).map((d) => num(d.burn_percent)).filter((v) => v != null);
  if (burn.length) {
    const best = Math.max(...burn);
    return check('lock', label, best >= 80 ? 'ok' : best >= 50 ? 'warn' : 'bad', `Tot ${nl(best, 0)}% van de liquiditeitstokens is verbrand.`);
  }
  return unknown('lock', label);
}

function concentration(s, pools) {
  const label = 'Verdeling: aandeel van de 10 grootste wallets';
  const holders = s.holders ?? [];
  if (!holders.length) return unknown('holders', label);
  // Vergrendelde, verbrande en liquiditeitspool-adressen kunnen niet zomaar dumpen.
  const share =
    holders
      .slice(0, 10)
      .filter((h) => !locked(h) && !pools.has(String(h.address ?? h.account ?? h.token_account ?? '').toLowerCase()))
      .reduce((sum, h) => sum + (num(h.percent) ?? 0), 0) * 100;
  const text = `De grootste wallets (zonder vergrendelde, verbrande en pool-adressen) hebben ${nl(share)}%.`;
  if (share > 50) return check('holders', label, 'bad', `${text} Als zij verkopen, stort de koers in.`);
  return check('holders', label, share > 30 ? 'warn' : 'ok', text);
}

function owner(s, sol) {
  const label = 'Kan de maker bijmaken (mint) of handel blokkeren?';
  const bad = [];
  const warn = [];
  if (sol) {
    if (yes(flag(s.mintable))) bad.push('er kunnen nog tokens bijgemaakt worden');
    if (yes(flag(s.freezable))) bad.push('rekeningen kunnen bevroren worden');
    if (yes(flag(s.balance_mutable_authority))) bad.push('saldo’s kunnen door de maker aangepast worden');
    if (yes(flag(s.closable))) warn.push('het programma kan gesloten worden');
    if (!known(flag(s.mintable)) && !known(flag(s.freezable))) return unknown('owner', label);
  } else {
    if (yes(s.is_mintable)) bad.push('er kunnen nog tokens bijgemaakt worden');
    if (yes(s.owner_change_balance)) bad.push('de maker kan saldo’s aanpassen');
    if (yes(s.hidden_owner)) bad.push('er is een verborgen eigenaar');
    if (yes(s.can_take_back_ownership)) bad.push('eigendom kan teruggenomen worden');
    if (yes(s.selfdestruct)) bad.push('het contract kan zichzelf vernietigen');
    if (s.is_open_source === '0') bad.push('de broncode is niet openbaar');
    if (yes(s.transfer_pausable)) warn.push('de handel kan gepauzeerd worden');
    if (yes(s.is_blacklisted)) warn.push('wallets kunnen op een zwarte lijst gezet worden');
    if (yes(s.is_proxy)) warn.push('het contract kan later vervangen worden (proxy)');
    if (!known(s.is_mintable) && !known(s.is_open_source)) return unknown('owner', label);
  }
  // Zonder eigenaar kan niemand de eigenaarsfuncties nog gebruiken (tenzij er een achterpoort is).
  if (!sol && /^0x0{36}(0000|dead)$/i.test(s.owner_address ?? '') && !yes(s.hidden_owner) && !yes(s.can_take_back_ownership) && warn.length)
    warn.push('volgens GoPlus is het eigendom wel opgegeven');
  if (bad.length) return check('owner', label, 'bad', `Let op: ${[...bad, ...warn].join('; ')}.`);
  if (warn.length) return check('owner', label, 'warn', `Let op: ${warn.join('; ')}.`);
  return check('owner', label, 'ok', 'Geen mint-, blokkeer- of pauzefuncties gevonden.');
}

function age(createdAt, now) {
  const label = 'Leeftijd van token en liquiditeitspaar';
  if (!createdAt) return unknown('age', label);
  const days = Math.max(0, (now - createdAt) / DAY);
  const whole = Math.floor(days);
  const text = `Het oudste handelspaar is ${days < 1 ? 'minder dan 1 dag' : `${nl(whole, 0)} ${whole === 1 ? 'dag' : 'dagen'}`} oud.`;
  if (days < 3) return check('age', label, 'bad', `${text} De meeste oplichting gebeurt in de eerste dagen.`);
  return check('age', label, days < 30 ? 'warn' : 'ok', text);
}

function liquiditySize(total) {
  const label = 'Grootte van de liquiditeit';
  if (total == null) return unknown('liquidity', label);
  const text = `Ongeveer ${usd(total)} liquiditeit.`;
  if (total < 10_000) return check('liquidity', label, 'bad', `${text} Verkopen lukt dan nauwelijks zonder de koers te kelderen.`);
  return check('liquidity', label, total < 100_000 ? 'warn' : 'ok', text);
}

/** Strafpunten van een reeks controles (0–100). */
export const scoreOf = (checks) => Math.min(100, checks.reduce((total, c) => total + (WEIGHT[c.level] ?? 0), 0));

/**
 * @param {object} p
 * @param {string} p.chain
 * @param {object|null} p.security  antwoord van GoPlus (null = onbekend bij GoPlus of niet bereikbaar)
 * @param {object[]|null} p.pairs  DexScreener-paren (null = niet bereikbaar)
 * @param {object[]|null} p.pools  GeckoTerminal-pools (null = niet bereikbaar)
 * @returns {{ score: number|null, level: 'hoog'|'verhoogd'|'geen_vlaggen'|'onbekend', verdict: string, complete: boolean, checks: object[] }}
 */
export function analyzeToken({ chain, security, address = null, pairs = null, pools = null, now = Date.now() }) {
  const sol = chain === 'solana';
  const onChain = (pairs ?? []).filter((p) => p.chain === chain);
  const poolAddresses = new Set([...onChain.map((p) => p.pairAddress), ...(pools ?? []).map((p) => p.address)].map((a) => String(a).toLowerCase()).filter(Boolean));
  const created = [...onChain, ...(pools ?? [])].map((p) => p.createdAt).filter((v) => v > 0);
  const sum = (list) => {
    const values = (list ?? []).map((p) => p.liquidityUsd).filter((v) => v != null);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  const s = security ?? {};
  const contract = security
    ? [honeypot(s, sol), taxes(s, sol), liquidityLock(s, address?.toLowerCase()), concentration(s, poolAddresses), owner(s, sol)]
    : [
        unknown('honeypot', 'Kan je weer verkopen? (honeypot)'),
        unknown('tax', 'Koop- en verkooptaks'),
        unknown('lock', 'Liquiditeit vergrendeld of verbrand?'),
        unknown('holders', 'Verdeling: aandeel van de 10 grootste wallets'),
        unknown('owner', 'Kan de maker bijmaken (mint) of handel blokkeren?'),
      ];
  const checks = [...contract, age(created.length ? Math.min(...created) : null, now), liquiditySize(sum(onChain) ?? sum(pools))];

  const complete = checks.every((c) => c.level !== 'unknown');
  const honey = checks[0].level === 'bad';
  const score = honey ? 100 : scoreOf(checks);
  // Zonder contractcontrole zegt een lage score niets.
  const judged = security || score >= 30;
  const level = !judged ? 'onbekend' : score >= 60 ? 'hoog' : score >= 30 ? 'verhoogd' : 'geen_vlaggen';
  const verdict = {
    hoog: 'Hoog risico: waarschijnlijk oplichting of erg gevaarlijk.',
    verhoogd: 'Verhoogd risico: lees de punten hieronder goed.',
    geen_vlaggen: 'Geen grote rode vlaggen gevonden. Dat maakt het niet veilig: meme coins en nieuwe tokens kunnen alles verliezen.',
    onbekend: 'Niet te beoordelen: de contractcontrole is niet gelukt. Ga er niet van uit dat het in orde is.',
  }[level];
  return { score: judged ? score : null, level, verdict, complete, checks };
}
