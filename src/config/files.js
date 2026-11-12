// Leest de bewerkbare configuratiebestanden in config/*.yaml en valideert ze.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';

export const CONFIG_DIR = path.resolve(import.meta.dirname, '../../config');

const coinSchema = z.object({
  symbol: z
    .string()
    .regex(/^[A-Z0-9]{1,15}$/, 'symbool: hoofdletters/cijfers, max 15 tekens'),
  name: z.string().min(1),
  coingeckoId: z.string().min(1),
  binance: z.string().regex(/^[A-Z0-9]+$/).nullable().default(null),
  meme: z.boolean().default(false),
});

const coinsFileSchema = z
  .object({ quote: z.string().default('USDT'), coins: z.array(coinSchema).min(1) })
  .superRefine((v, ctx) => {
    const seen = new Set();
    for (const c of v.coins) {
      if (seen.has(c.symbol)) ctx.addIssue({ code: 'custom', message: `dubbel symbool ${c.symbol}` });
      seen.add(c.symbol);
    }
  });

const accountsFileSchema = z.object({
  bluesky: z
    .array(z.object({ handle: z.string(), weight: z.number().min(0).max(5).default(2), note: z.string().optional() }))
    .default([]),
  reddit: z
    .array(z.object({ subreddit: z.string(), weight: z.number().min(0).max(5).default(1), meme: z.boolean().default(false) }))
    .default([]),
  rss: z
    .array(z.object({ name: z.string(), url: z.url(), weight: z.number().min(0).max(5).default(2) }))
    .default([]),
  telegram: z.array(z.object({ channel: z.string(), weight: z.number().min(0).max(5).default(1) })).default([]),
});

const scoringFileSchema = z.object({
  thresholds: z.object({
    buy: z.number().min(-100).max(100),
    avoid: z.number().min(-100).max(100),
    minConfidence: z.number().min(0).max(1),
  }),
  newAgentWeight: z.number().min(0).max(5).default(0.2),
  maxAgentWeight: z.number().min(0).max(10).default(3),
});

function readYaml(file, schema) {
  const text = fs.readFileSync(file, 'utf8');
  const data = YAML.parse(text) ?? {};
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Ongeldig configuratiebestand ${path.basename(file)}:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export function loadConfigFiles(dir = CONFIG_DIR) {
  return Object.freeze({
    coins: readYaml(path.join(dir, 'coins.yaml'), coinsFileSchema),
    accounts: readYaml(path.join(dir, 'accounts.yaml'), accountsFileSchema),
    scoring: readYaml(path.join(dir, 'scoring.yaml'), scoringFileSchema),
  });
}
