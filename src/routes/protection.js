// Fase 14: nepgeld-modus (/paper), verlieslimiet (/limits) en de status voor de balk bovenaan (/guard).
import { Router } from 'express';
import { z } from 'zod';
import { ACCOUNTS, PaperError } from '../paper/service.js';

const account = z.enum(ACCOUNTS);
const TradeSchema = z
  .object({
    coin: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,15}$/, 'Ongeldige munt.'),
    type: z.enum(['buy', 'sell']),
    amountEur: z.number().finite().positive('Vul een bedrag groter dan 0 in.').max(1e12).optional(),
    sharePct: z.number().min(1).max(100).default(100),
  })
  .strict();
const ResetSchema = z
  .object({ account, startEur: z.number().finite().min(50, 'Startbedrag: minstens € 50.').max(1e9).optional(), confirm: z.literal(true) })
  .strict();
const CurrencySchema = z.object({ code: z.enum(['EUR', 'USD']) }).strict();
const ModeSchema = z.object({ mode: z.enum(['nepgeld', 'echt']) }).strict();

const limit = z
  .object({ value: z.number().finite().positive('De grens moet groter dan 0 zijn.').max(1e12), unit: z.enum(['eur', 'pct']) })
  .strict()
  .refine((v) => v.unit !== 'pct' || v.value <= 100, 'Een percentage kan niet boven 100 liggen.')
  .nullable()
  .default(null);
const LimitsSchema = z.object({ week: limit, month: limit }).strict();

function parse(schema, req, res) {
  const r = schema.safeParse(req.body ?? {});
  if (!r.success) res.status(400).json({ error: r.error.issues[0]?.message ?? 'Ongeldige invoer.' });
  return r.success ? r.data : null;
}

export function createPaperRouter({ paper }) {
  const router = Router();
  const act = (res, fn) => {
    try {
      fn();
      res.json(paper.overview());
    } catch (err) {
      if (!(err instanceof PaperError)) throw err;
      res.status(err.status).json({ error: err.message });
    }
  };

  router.get('/', (req, res) => res.json(paper.overview()));
  router.post('/trades', (req, res) => {
    const data = parse(TradeSchema, req, res);
    if (data) act(res, () => paper.manualTrade(data));
  });
  router.post('/reset', (req, res) => {
    const data = parse(ResetSchema, req, res);
    if (data) act(res, () => paper.reset(data.account, data.startEur ?? null));
  });
  // "Nu controleren": hetzelfde als de geplande taak.
  router.post('/run', (req, res) => act(res, () => paper.run()));
  return router;
}

export function createLimitsRouter({ limits }) {
  const router = Router();
  router.get('/', (req, res) => res.json(limits.status()));
  router.put('/', async (req, res) => {
    const data = parse(LimitsSchema, req, res);
    if (!data) return;
    await limits.set(data);
    res.json(limits.status());
  });
  return router;
}

export function createGuardRouter({ paper, limits, currency }) {
  const router = Router();
  const state = () => {
    const pause = limits.active();
    const view = currency.view();
    return { mode: paper.mode(), pause: pause && { text: pause.text, until: pause.until }, currency: { chosen: currency.chosen(), code: view.code, eurPerUsd: view.rate } };
  };
  router.get('/', (req, res) => res.json(state()));
  router.put('/currency', (req, res) => {
    const data = parse(CurrencySchema, req, res);
    if (!data) return;
    currency.set(data.code);
    res.json(state());
  });
  router.put('/mode', (req, res) => {
    const data = parse(ModeSchema, req, res);
    if (!data) return;
    paper.setMode(data.mode);
    res.json(state());
  });
  return router;
}
