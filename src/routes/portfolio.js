// Mijn crypto (fase 10): overzicht, aankopen/verkopen invoeren en verwijderen, stop-loss en doelprijs.
import { Router } from 'express';
import { z } from 'zod';
import { PortfolioError } from '../portfolio/service.js';

const coin = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,15}$/, 'Ongeldige munt.');
const amount = (label) => z.number({ error: `${label}: vul een getal in.` }).finite().max(1e15);

const TxSchema = z
  .object({
    coin,
    type: z.enum(['buy', 'sell']),
    quantity: amount('Aantal').positive('Aantal moet groter dan 0 zijn.'),
    price: amount('Prijs').min(0, 'Prijs kan niet negatief zijn.'),
    currency: z.enum(['EUR', 'USD']),
    fee: amount('Kosten').min(0, 'Kosten kunnen niet negatief zijn.').default(0),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ongeldige datum.'),
    note: z.string().trim().max(280, 'Notitie: maximaal 280 tekens.').optional(),
  })
  .strict();

const limit = amount('Prijs').positive('Prijs moet groter dan 0 zijn.').nullable().default(null);
const LimitsSchema = z.object({ stop: limit, target: limit, currency: z.enum(['EUR', 'USD']) }).strict();

export function createPortfolioRouter({ portfolio }) {
  const router = Router();
  // Verwachte fouten (ongeldige invoer, te veel verkocht) netjes teruggeven; de rest naar de algemene foutafhandeling.
  const handle = (fn) => async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof PortfolioError) return res.status(err.status).json({ error: err.message });
      next(err);
    }
  };
  const parse = (schema, body) => {
    const r = schema.safeParse(body ?? {});
    if (!r.success) throw new PortfolioError(r.error.issues[0]?.message ?? 'Ongeldige invoer.');
    return r.data;
  };

  router.get('/', handle((req, res) => res.json(portfolio.overview())));

  router.post(
    '/transactions',
    handle(async (req, res) => {
      const data = parse(TxSchema, req.body);
      res.status(201).json({ transaction: await portfolio.addTransaction({ ...data, note: data.note || null }) });
    }),
  );

  router.delete(
    '/transactions/:id',
    handle(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) throw new PortfolioError('Ongeldige transactie.');
      await portfolio.removeTransaction(id);
      res.json({ ok: true });
    }),
  );

  router.put(
    '/settings/:coin',
    handle(async (req, res) => {
      const symbol = parse(coin, req.params.coin);
      res.json({ settings: await portfolio.setLimits(symbol, parse(LimitsSchema, req.body)) });
    }),
  );

  // "Nu controleren": dezelfde bewaking als de planner.
  router.post('/check', handle(async (req, res) => res.json(await portfolio.check())));

  return router;
}
