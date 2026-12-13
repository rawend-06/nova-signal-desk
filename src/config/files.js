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

const n01 = (def) => z.number().min(0).max(1).default(def);
const pos = (def) => z.number().positive().default(def);

const scoringFileSchema = z
  .object({
    thresholds: z.object({
      buy: z.number().min(-100).max(100),
      avoid: z.number().min(-100).max(100),
      minConfidence: z.number().min(0).max(1),
    }),
    confidenceLevels: z.object({ medium: n01(0.4), high: n01(0.65) }).prefault({}),
    newAgentWeight: z.number().min(0).max(5).default(0.2),
    maxAgentWeight: z.number().min(0).max(10).default(3),
    riskAgent: z.string().default('sentinel'),
    levelsAgent: z.string().default('trendline'),
    risk: z
      .object({
        penalty: z.number().min(0).max(100).default(30),
        confidenceCut: n01(0.3),
        blockBuy: n01(0.7),
        forceAvoid: n01(0.9),
        factors: z
          .object({
            volatility: n01(0.6), liquidity: n01(0.6), meme: n01(0.45), btcTrend: n01(0.5), fearGreed: n01(0.35),
            unlock: n01(0.6), macro: n01(0.3), pumpDump: n01(0.9), extremeMove: n01(0.5),
          })
          .prefault({}),
        limits: z
          .object({
            atrPctLow: pos(3), atrPctHigh: pos(10), capSmall: pos(3e8), capMedium: pos(2e9), minVolumeToCap: pos(0.02),
            greedExtreme: z.number().min(50).max(100).default(80), fearExtreme: z.number().min(0).max(50).default(20),
            unlockDays: pos(14), macroDays: pos(3), extremeMovePct: pos(15),
          })
          .prefault({}),
      })
      .prefault({}),
    levels: z
      .object({
        entryAtr: pos(1), stopAtr: pos(2), stopBufferAtr: z.number().min(0).default(0.5),
        targetAtr: z.array(z.number().positive()).min(1).max(4).default([2, 3.5]), minRewardRisk: z.number().min(0).default(1.5),
      })
      .prefault({}),
    accuracy: z
      .object({
        // Meetmomenten en wat "raak" betekent (zie README, sectie Accuraatheid).
        horizons: z
          .array(z.object({ hours: z.number().int().positive(), waitBandPct: pos(3) }))
          .min(1)
          .max(6)
          .default([
            { hours: 24, waitBandPct: 2 },
            { hours: 72, waitBandPct: 4 },
            { hours: 168, waitBandPct: 7 },
          ]),
        buyMinReturnPct: z.number().default(0.5), // KOPEN OVERWEGEN raak: koers ≥ +0,5 % na het horizon
        avoidMaxReturnPct: z.number().default(0), // VERMIJDEN raak: koers ≤ 0 % (niet gestegen)
        minSamples: z.number().int().min(1).default(30), // onder dit aantal geen oordeel
        significanceZ: pos(1.64), // ~95 % (eenzijdig) om "beter/slechter dan toeval" te zeggen
        graceHours: pos(6), // zo lang wachten op candles voordat een uitkomst "geen data" wordt
      })
      .prefault({}),
    learning: z
      .object({
        horizonHours: z.number().int().positive().default(72),
        minSamples: z.number().int().min(5).default(30),
        minNewSamples: z.number().int().min(1).default(30),
        maxStep: z.number().min(0.01).max(0.5).default(0.1),
        minMultiplier: z.number().min(0).max(1).default(0.25),
        maxMultiplier: z.number().min(1).max(10).default(2.5),
        tMin: z.number().min(0).default(2),
        tFull: pos(3),
        weakIc: z.number().min(0).max(0.5).default(0.1),
        testFraction: z.number().min(0.1).max(0.5).default(0.3),
        minTestSamples: z.number().int().min(5).default(20),
        minImprovement: z.number().min(0).max(1).default(0),
        feedbackWeight: z.number().min(0).max(1).default(0.3),
      })
      .prefault({}),
    portfolio: z
      .object({
        // Bewaking van je eigen posities (fase 10).
        priceMaxAgeHours: pos(3),
        supportLookbackDays: z.number().int().min(1).max(30).default(5),
        supportBreakPct: z.number().min(0).max(20).default(1),
        trendBreakDays: z.number().int().min(1).max(60).default(10),
        stopNearPct: z.number().min(0).max(50).default(3),
        rsiWeak: z.number().min(0).max(100).default(45),
        sentimentTurn: z.number().min(-100).max(0).default(-15),
        highRisk: n01(0.7),
        newsHours: pos(48),
        pumpDropPct: pos(15),
        unlockDays: pos(14),
        improveAfterHours: z.number().min(0).max(72).default(2),
      })
      .prefault({}),
    paper: z
      .object({
        // Nepgeld-modus (fase 14).
        startEur: pos(1000),
        feePct: z.number().min(0).max(5).default(0.1),
        slippagePct: z.number().min(0).max(5).default(0.2),
        positionPct: z.number().min(1).max(100).default(15),
        maxPositions: z.number().int().min(1).max(30).default(6),
        minTradeEur: pos(10),
        goodAfterDays: z.number().int().min(1).default(90),
        minTrades: z.number().int().min(1).default(20),
      })
      .prefault({}),
    sizing: z
      .object({
        // Positiegrootte-calculator en concentratiewaarschuwingen (fase 11).
        defaultRiskPct: pos(1),
        costPct: z.number().min(0).max(10).default(0.5),
        maxCoinPct: z.number().min(1).max(100).default(25),
        maxMemePct: z.number().min(0).max(100).default(5),
        mediumRiskFactor: z.number().min(0.05).max(1).default(0.75),
        highRiskFactor: z.number().min(0.05).max(1).default(0.5),
        warnCoinPct: z.number().min(1).max(100).default(40),
        warnMemePct: z.number().min(0).max(100).default(20),
      })
      .prefault({}),
    discovery: z
      .object({
        // Radar voor nieuwe munten (fase 12).
        enabled: z.boolean().default(true),
        minAgeHours: z.number().min(1).max(168).default(24),
        maxAgeHours: z.number().min(2).max(720).default(168),
        filter: z.object({ liquidityUsd: z.number().min(0).default(25_000), volume24hUsd: z.number().min(0).default(25_000), holders: z.number().int().min(0).default(300) }).prefault({}),
        interesting: z.object({ liquidityUsd: z.number().min(0).default(100_000), volume24hUsd: z.number().min(0).default(100_000), holders: z.number().int().min(0).default(1000) }).prefault({}),
        maxPerRun: z.number().int().min(1).max(600).default(150),
        maxChecksPerRun: z.number().int().min(1).max(20).default(5),
        maxAlertsPerDay: z.number().int().min(0).max(20).default(3),
        keepDays: z.number().int().min(2).max(365).default(30),
      })
      .prefault({}),
    hype: z
      .object({
        // Hype-modus (fase 13).
        enabled: z.boolean().default(true),
        maxTokens: z.number().int().min(1).max(10).default(3),
        maxFollowed: z.number().int().min(1).max(100).default(30),
        days: z.number().int().min(1).max(90).default(14),
        trailPct: z.number().min(5).max(60).default(20),
        liquidityDropPct: z.number().min(5).max(90).default(30),
        volumeDropPct: z.number().min(10).max(95).default(70),
        minVolumeH1Usd: z.number().min(0).default(10_000),
        sellRatio: z.number().min(1.1).max(20).default(2),
        minSells: z.number().int().min(1).default(50),
        holderDropPts: z.number().min(0.5).max(50).default(3),
        mentionDropPct: z.number().min(10).max(95).default(70),
        minMentions: z.number().int().min(2).default(8),
        unlockWarnDays: z.number().min(0).max(30).default(3),
        minSources: z.number().int().min(1).max(10).default(2),
        names: z
          .array(
            z.object({
              name: z.string().min(3),
              aliases: z.array(z.string().min(3)).default([]),
              domains: z.array(z.string()).default([]),
              bluesky: z.array(z.string()).default([]),
            }),
          )
          .default([]),
      })
      .prefault({}),
    limits: z
      .object({
        rapidTrades: z.number().int().min(2).default(4),
        rapidMinutes: z.number().int().min(1).default(60),
      })
      .prefault({}),
    report: z
      .object({
        temperature: z.number().min(0).max(2).default(0.2),
        maxCoinReports: z.number().int().min(0).max(50).default(6),
        cacheScoreDelta: z.number().min(0).max(100).default(5),
        cacheMaxAgeHours: pos(24),
      })
      .prefault({}),
  })
  .superRefine((v, ctx) => {
    if (v.thresholds.avoid >= v.thresholds.buy) ctx.addIssue({ code: 'custom', message: 'thresholds.avoid moet lager zijn dan thresholds.buy' });
    if (v.confidenceLevels.medium >= v.confidenceLevels.high) ctx.addIssue({ code: 'custom', message: 'confidenceLevels.medium moet lager zijn dan high' });
    if (v.risk.limits.atrPctLow >= v.risk.limits.atrPctHigh) ctx.addIssue({ code: 'custom', message: 'risk.limits.atrPctLow moet lager zijn dan atrPctHigh' });
    if (!v.accuracy.horizons.some((h) => h.hours === v.learning.horizonHours))
      ctx.addIssue({ code: 'custom', message: `learning.horizonHours (${v.learning.horizonHours}) moet een van de accuracy.horizons zijn` });
    if (v.learning.tFull < v.learning.tMin) ctx.addIssue({ code: 'custom', message: 'learning.tFull moet minstens learning.tMin zijn' });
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
