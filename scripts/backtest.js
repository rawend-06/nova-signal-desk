// Backtest: laat het scoringsmodel los op historische dagcandles en vergelijk met kopen en houden.
//
//   npm run backtest
//   npm run backtest -- --coins BTC,ETH,SOL --days 730 --save
//   docker compose run --rm app node scripts/backtest.js --save
//
// Opties:
//   --coins A,B,C    enkel deze munten (standaard: alle munten uit config/coins.yaml met een Binance-paar)
//   --days N         aantal dagcandles (200–1000, standaard 1000 ≈ 2,7 jaar)
//   --hold N         maximale houdduur in dagen (standaard 7)
//   --fee P          fee per kant in % (standaard 0,1)    --slippage P   slippage per kant in % (standaard 0,05)
//   --save           bewaar het resultaat in de database (zichtbaar op de Track record-pagina)
//   --json           druk het volledige resultaat als JSON af
//
// Haalt enkel publieke koersdata bij Binance op (geen sleutel). Draait lokaal, geen AI nodig.
import path from 'node:path';
import { loadConfigFiles } from '../src/config/files.js';
import { loadEnv } from '../src/config/env.js';
import { createHttpClient } from '../src/sources/http.js';
import { createBinance } from '../src/sources/binance.js';
import { runBacktest } from '../src/backtest/engine.js';
import { openDatabase, migrate } from '../src/db/index.js';
import { createOutcomesRepo } from '../src/db/repos/outcomes.js';

function parseArgs(argv) {
  const out = { days: 1000, flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--save' || a === '--json') out.flags.add(a.slice(2));
    else if (['--coins', '--days', '--hold', '--fee', '--slippage'].includes(a)) out[a.slice(2)] = argv[++i];
    else throw new Error(`Onbekende optie: ${a}`);
  }
  return out;
}

const nl = (v, d = 1) => (v == null ? '—' : Number(v).toLocaleString('nl-BE', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pad = (s, n) => String(s).padEnd(n);
const date = (ms) => new Date(ms).toISOString().slice(0, 10);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfigFiles();
  const days = Math.min(1000, Math.max(200, Number(args.days) || 1000));
  const options = {};
  if (args.hold) options.maxHoldDays = Math.max(1, Number(args.hold));
  if (args.fee) options.feePct = Math.max(0, Number(args.fee.replace(',', '.')));
  if (args.slippage) options.slippagePct = Math.max(0, Number(args.slippage.replace(',', '.')));

  const wanted = args.coins ? new Set(args.coins.toUpperCase().split(',').map((s) => s.trim())) : null;
  const coins = config.coins.coins.filter((c) => c.binance && (!wanted || wanted.has(c.symbol)));
  if (!coins.length) throw new Error('Geen munten gevonden (staat er een Binance-paar in coins.yaml?).');

  const binance = createBinance({ http: createHttpClient() });
  const loaded = [];
  for (const c of coins) {
    process.stderr.write(`Candles ophalen: ${c.symbol}… `);
    try {
      const candles = await binance.klines(c.binance, '1d', { limit: days });
      candles.pop(); // de laatste candle loopt nog: niet meenemen
      loaded.push({ symbol: c.symbol, meme: c.meme, candles });
      process.stderr.write(`${candles.length} dagen\n`);
    } catch (err) {
      process.stderr.write(`mislukt (${err.message})\n`);
    }
  }

  process.stderr.write('Model doorrekenen (kan even duren)…\n');
  const result = runBacktest(loaded, config.scoring, options);

  if (args.flags.has('json')) console.log(JSON.stringify(result, null, 2));
  else print(result);

  if (args.flags.has('save')) {
    const env = loadEnv();
    const db = openDatabase(path.join(env.DATA_DIR, 'nova.db'));
    migrate(db);
    const id = createOutcomesRepo(db).saveBacktest(result.params, result);
    db.close();
    console.log(`\nOpgeslagen als backtest #${id} (zichtbaar op de Track record-pagina).`);
  }
}

function print(r) {
  const s = r.summary;
  console.log('\n══ Backtest Nova Signal Desk ══');
  if (r.period) console.log(`Periode: ${date(r.period.from)} t/m ${date(r.period.to)}  ·  ${s.coins} munten`);
  console.log(`Kosten per kant: ${nl(r.params.feePct, 2)} % fee + ${nl(r.params.slippagePct, 2)} % slippage  ·  max. houdduur ${r.params.maxHoldDays} d\n`);

  console.log('Per munt (strategie = koop bij KOPEN OVERWEGEN, uit bij stop/doel/VERMIJDEN/houdduur)');
  console.log(`${pad('Munt', 7)}${pad('Trades', 8)}${pad('Winst%', 8)}${pad('Strategie', 11)}${pad('Houden', 10)}${pad('DD strat.', 11)}${pad('DD houden', 11)}In markt`);
  for (const c of r.coins) {
    if (c.skipped) {
      console.log(`${pad(c.symbol, 7)}overgeslagen: ${c.skipped}`);
      continue;
    }
    console.log(
      `${pad(c.symbol, 7)}${pad(c.trades, 8)}${pad(c.winRatePct == null ? '—' : nl(c.winRatePct, 0), 8)}` +
        `${pad(`${nl(c.strategyReturnPct)} %`, 11)}${pad(`${nl(c.buyHoldReturnPct)} %`, 10)}` +
        `${pad(`${nl(c.strategyMaxDrawdownPct)} %`, 11)}${pad(`${nl(c.buyHoldMaxDrawdownPct)} %`, 11)}${nl(c.timeInMarketPct, 0)} %`,
    );
  }

  console.log('\nGemiddeld over alle munten');
  console.log(`  Strategie: ${nl(s.avgStrategyReturnPct)} %  (max. daling ${nl(s.avgStrategyMaxDrawdownPct)} %, ${nl(s.avgTimeInMarketPct, 0)} % van de tijd in de markt)`);
  console.log(`  Kopen en houden: ${nl(s.avgBuyHoldReturnPct)} %  (max. daling ${nl(s.avgBuyHoldMaxDrawdownPct)} %)`);
  console.log(`  ${s.trades} trades, ${nl(s.winRatePct, 0)} % winstgevend, gemiddeld ${nl(s.avgTradeReturnPct)} % per trade; beter dan houden bij ${s.beatsBuyHoldCoins}/${s.coins} munten`);
  console.log(`  → ${s.verdict.text}`);

  console.log('\nTrefkans per adviestype (deelsteekproef, zelfde definities als live)');
  for (const h of r.record) {
    console.log(`  Na ${h.hours / 24} d (n=${h.n}):`);
    for (const [advice, a] of Object.entries(h.byAdvice)) {
      const exp = a.expectedRate == null ? '' : `  toeval ${nl(a.expectedRate * 100, 0)} %`;
      const verdict = { te_weinig_data: 'te weinig data', beter: 'BETER dan toeval', gelijk: 'gelijk aan toeval', slechter: 'SLECHTER dan toeval' }[a.verdict];
      console.log(`    ${pad(advice, 17)} n=${pad(a.n, 5)} raak ${a.hitRate == null ? '—' : `${nl(a.hitRate * 100, 0)} %`}${exp}  gem. rendement ${nl(a.avgReturnPct, 2)} %  → ${verdict}`);
    }
  }
  console.log(`\n${r.signalVerdict.text}`);
  console.log('\nLet op:');
  for (const n of r.notes) console.log(`  - ${n}`);
  console.log('  - Geen financieel advies. Resultaten uit het verleden zijn geen garantie voor de toekomst.');
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
