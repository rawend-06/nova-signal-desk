// Fase 11: scam-check (/scam), positiegrootte (/sizing), watchlist (/watch), dagboek (/journal),
// belastingoverzicht (/tax) en weekrapport (/weekly).
import { Router } from 'express';
import { z } from 'zod';
import { ScamError } from '../scam/service.js';
import { WatchError } from '../watch/service.js';
import { JournalError } from '../journal/service.js';
import { concentrationWarnings, positionSize } from '../sizing/calculator.js';
import { taxReport, toCsv, toLines, METHOD, DISCLAIMER } from '../tax/report.js';
import { createPdf } from '../tax/pdf.js';
import { CHAINS } from '../sources/scam.js';

const coin = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,15}$/, 'Ongeldige munt.');

const ScamSchema = z
  .object({ address: z.string().trim().max(60).optional(), chain: z.enum(Object.keys(CHAINS)).optional(), coin: coin.optional() })
  .strict()
  .refine((v) => !!v.address !== !!v.coin, 'Geef een contractadres of een munt.');
const SearchSchema = z.object({ query: z.string().trim().min(2, 'Typ minstens 2 tekens.').max(40) }).strict();
const SizingSchema = z
  .object({
    coin,
    budgetEur: z.number().finite().positive('Vul een budget groter dan 0 in.').max(1e12),
    riskPct: z.number().min(0.1, 'Minstens 0,1%.').max(100),
    stopPct: z.number().min(0.5, 'De stop moet minstens 0,5% onder de koers liggen.').max(95).optional(),
  })
  .strict();
const AlertSchema = z
  .object({
    coin,
    type: z.enum(['above', 'below', 'change', 'signal']),
    value: z.number().finite().positive('Vul een getal groter dan 0 in.').max(1e12).nullable().default(null),
    currency: z.enum(['EUR', 'USD']).nullable().default(null),
  })
  .strict()
  .refine((v) => v.type === 'signal' || v.value != null, 'Vul een getal in.')
  .refine((v) => !['above', 'below'].includes(v.type) || v.currency != null, 'Kies euro of dollar.');
const NoteSchema = z.object({ note: z.string().trim().max(280, 'Notitie: maximaal 280 tekens.') }).strict();

function parse(schema, value, res) {
  const r = schema.safeParse(value ?? {});
  if (!r.success) res.status(400).json({ error: r.error.issues[0]?.message ?? 'Ongeldige invoer.' });
  return r.success ? r.data : null;
}

/** Verwachte fouten netjes teruggeven; de rest naar de algemene foutafhandeling. */
const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof ScamError || err instanceof WatchError || err instanceof JournalError) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};
const id = (req) => {
  const n = Number(req.params.id);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

export function createScamRouter({ scam, config }) {
  const router = Router();
  router.get('/', (req, res) =>
    res.json({
      chains: Object.entries(CHAINS).map(([key, c]) => ({ key, label: c.label })),
      coins: config.coins.coins.filter((c) => c.meme).map((c) => ({ symbol: c.symbol, name: c.name })),
      recent: scam.recent(8),
    }),
  );
  router.post('/search', handle(async (req, res) => {
    const data = parse(SearchSchema, req.body, res);
    if (data) res.json({ results: await scam.search(data.query) });
  }));
  router.post('/check', handle(async (req, res) => {
    const data = parse(ScamSchema, req.body, res);
    if (!data) return;
    res.json({ result: data.coin ? await scam.checkCoin(data.coin) : await scam.check({ address: data.address, chain: data.chain ?? null }) });
  }));
  return router;
}

export function createSizingRouter({ config, portfolio, shownSignals, limits, marketRepo }) {
  const router = Router();
  const cfg = config.scoring.sizing;
  const coins = config.coins.coins;
  const warnings = () => concentrationWarnings(portfolio.overview().positions, coins, cfg);

  router.get('/', (req, res) => res.json({ coins: coins.map((c) => ({ symbol: c.symbol, name: c.name })), warnings: warnings(), defaults: { riskPct: cfg.defaultRiskPct } }));

  router.post('/', (req, res) => {
    const data = parse(SizingSchema, req.body, res);
    if (!data) return;
    const meta = coins.find((c) => c.symbol === data.coin);
    if (!meta) return res.status(400).json({ error: 'Onbekende munt.' });
    const signal = shownSignals.history(data.coin, 1)[0] ?? null;
    const price = marketRepo.latestSnapshots().find((m) => m.coin === data.coin)?.price ?? signal?.price ?? null;
    const stop = signal?.levels?.stop;
    const fromSignal = price > 0 && stop > 0 && stop < price ? ((price - stop) / price) * 100 : null;
    const stopPct = data.stopPct ?? fromSignal;
    if (!(stopPct >= 0.5)) return res.status(400).json({ error: 'Voor deze munt is er nu geen bruikbare stop-loss uit een signaal. Vul zelf in hoeveel % onder de koers je wil stoppen.' });
    const notes = [];
    const pause = limits.active();
    if (pause) notes.push(pause.text);
    if (signal?.advice === 'VERMIJDEN') notes.push('Het signaal staat op VERMIJDEN. Deze berekening is geen aanbeveling om te kopen.');
    const result = positionSize({ budgetEur: data.budgetEur, riskPct: data.riskPct, stopPct, risk: signal?.risk ?? null, meme: !!meta.meme, cfg });
    res.json({ result: { ...result, stopPct, stopSource: data.stopPct ? 'eigen' : 'signaal', notes: [...result.notes, ...notes] }, warnings: warnings() });
  });
  return router;
}

export function createWatchRouter({ watch }) {
  const router = Router();
  const send = (res) => res.json(watch.overview());
  router.get('/', (req, res) => send(res));
  router.put('/coins/:coin', handle((req, res) => {
    const symbol = parse(coin, req.params.coin, res);
    if (!symbol) return;
    watch.add(symbol);
    send(res);
  }));
  router.delete('/coins/:coin', handle((req, res) => {
    const symbol = parse(coin, req.params.coin, res);
    if (!symbol) return;
    watch.remove(symbol);
    send(res);
  }));
  router.post('/alerts', handle((req, res) => {
    const data = parse(AlertSchema, req.body, res);
    if (!data) return;
    watch.addAlert(data);
    send(res);
  }));
  router.delete('/alerts/:id', handle((req, res) => {
    watch.removeAlert(id(req));
    send(res);
  }));
  router.post('/alerts/:id/rearm', handle((req, res) => {
    watch.rearm(id(req));
    send(res);
  }));
  return router;
}

export function createJournalRouter({ journal }) {
  const router = Router();
  router.get('/', (req, res) => res.json(journal.overview()));
  router.put('/:id/note', handle((req, res) => {
    const data = parse(NoteSchema, req.body, res);
    if (!data) return;
    journal.setNote(id(req), data.note);
    res.json(journal.overview());
  }));
  return router;
}

export function createTaxRouter({ portfolioRepo, env }) {
  const router = Router();
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: env.TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now());
  const report = (req) => {
    const year = Number(req.query.year);
    return taxReport(portfolioRepo.transactions(), Number.isInteger(year) && year > 2000 && year < 3000 ? year : null);
  };
  const download = (res, type, ext, r, body) => {
    res.set('Content-Disposition', `attachment; filename="nova-transacties-${r.year ?? 'alle-jaren'}.${ext}"`);
    res.type(type).send(body);
  };
  router.get('/', (req, res) => res.json({ ...report(req), method: METHOD, disclaimer: DISCLAIMER }));
  router.get('/csv', (req, res) => {
    const r = report(req);
    download(res, 'text/csv; charset=utf-8', 'csv', r, toCsv(r));
  });
  router.get('/pdf', (req, res) => {
    const r = report(req);
    download(res, 'application/pdf', 'pdf', r, createPdf(toLines(r, today())));
  });
  return router;
}

export function createWeeklyRouter({ weekly }) {
  const router = Router();
  router.get('/', (req, res) => res.json(weekly.overview()));
  return router;
}
