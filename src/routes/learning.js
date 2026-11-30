// Fase 8: "Wat heb ik geleerd" — actief model, versies (terugzetten), leerlogboek, factoren en feedback.
import { Router } from 'express';
import { z } from 'zod';
import { SEGMENTS, knobLabel, segmentLabel } from '../learning/segments.js';
import { INFO_KNOBS } from '../learning/learner.js';
import { VERDICT_TEXT } from '../learning/explain.js';

const ActivateSchema = z.object({ confirm: z.literal(true) }).strict();
const PauseSchema = z.object({ paused: z.boolean() }).strict();

/** Alle huidige aanpassingen als lijst (enkel wat afwijkt van 1). */
function adjustments(params) {
  const out = [];
  for (const seg of SEGMENTS) {
    for (const [knob, value] of Object.entries(params?.multipliers?.[seg] ?? {})) {
      if (value === 1) continue;
      out.push({ segment: seg, segmentLabel: segmentLabel(seg), knob, label: knobLabel(knob), value });
    }
  }
  return out;
}

const versionSummary = (v) => ({
  id: v.id,
  createdAt: v.createdAt,
  source: v.source,
  parentId: v.parentId,
  active: v.active,
  summary: v.summary,
  metrics: v.metrics,
  changes: v.changes.length,
  adjustments: adjustments(v.params).length,
});

export function createLearningRouter({ learningRepo, learning, scheduler, config }) {
  const router = Router();
  const L = config.scoring.learning;

  router.get('/', (req, res) => {
    const active = learningRepo.active();
    const last = learningRepo.lastDetails();
    const d = last?.details ?? null;
    const job = scheduler.list().find((j) => j.name === 'leren.nachtelijk');
    const knobs = d ? [...(d.insights ? Object.keys(d.insights.alle?.knobs ?? {}) : [])] : [];
    res.json({
      active: active && { ...versionSummary(active), changesList: active.changes, adjustments: adjustments(active.params), dataUntil: active.params.dataUntil ?? null },
      paused: learning.isPaused(),
      running: learning.isRunning(),
      nextRun: job?.nextRun ?? null,
      lastRun: learningRepo.lastLog(),
      log: learningRepo.listLog(30),
      versions: learningRepo.listVersions(50).map(versionSummary),
      measured: d && {
        ts: last.ts,
        horizonHours: d.horizonHours,
        samples: d.samples,
        withoutFeatures: d.withoutFeatures,
        feedback: d.feedback,
        metrics: d.metrics,
        segments: SEGMENTS.map((s) => ({ key: s, label: segmentLabel(s), n: d.insights?.[s]?.n ?? 0 })),
        knobs: knobs.map((k) => ({ key: k, label: knobLabel(k), group: k.slice(0, k.indexOf('.')), measuredOnly: INFO_KNOBS.includes(k) })),
        insights: d.insights,
      },
      verdictText: VERDICT_TEXT,
      feedback: { ...learningRepo.feedbackStats(), recent: learningRepo.recentFeedback(10) },
      rules: L,
    });
  });

  // "Nu leren": dezelfde job als 's nachts (handig om te controleren; verandert enkel iets als de regels het toelaten).
  router.post('/run', async (req, res, next) => {
    try {
      const r = await learning.run({ trigger: 'handmatig' });
      if (r.skipped) return res.status(409).json({ error: r.reason });
      res.json(r);
    } catch (err) {
      next(err);
    }
  });

  // Terugzetten: een oudere versie wordt (als nieuwe versie) weer actief.
  router.post('/versions/:id/activate', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Ongeldige versie.' });
    if (!ActivateSchema.safeParse(req.body ?? {}).success) return res.status(400).json({ error: 'Bevestiging ontbreekt.' });
    const r = learning.rollback(id);
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json(r);
  });

  router.put('/pause', (req, res) => {
    const parsed = PauseSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Ongeldige invoer.' });
    res.json(learning.setPaused(parsed.data.paused));
  });

  return router;
}

const FeedbackSchema = z
  .object({
    vote: z.union([z.literal(1), z.literal(-1)]),
    comment: z.string().trim().max(280, 'Opmerking: maximaal 280 tekens.').optional(),
  })
  .strict();

/** Duimpje omhoog/omlaag bij een signaal (fase 8). */
export function createFeedbackRouter({ learningRepo }) {
  const router = Router();
  const signalId = (req) => {
    const id = Number(req.params.signalId);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  router.put('/:signalId', (req, res) => {
    const id = signalId(req);
    if (!id) return res.status(400).json({ error: 'Ongeldig signaal.' });
    if (!learningRepo.signal(id)) return res.status(404).json({ error: 'Onbekend signaal.' });
    const parsed = FeedbackSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Ongeldige invoer.' });
    learningRepo.saveFeedback({ signalId: id, vote: parsed.data.vote, comment: parsed.data.comment || null });
    res.json({ feedback: learningRepo.feedbackFor(id) });
  });

  router.delete('/:signalId', (req, res) => {
    const id = signalId(req);
    if (!id) return res.status(400).json({ error: 'Ongeldig signaal.' });
    learningRepo.deleteFeedback(id);
    res.json({ feedback: null });
  });

  return router;
}
