// Chat met Nova (fase 6): berichten lezen, een vraag stellen (eventueel met een afbeelding), gesprek wissen.
import { Router } from 'express';
import { z } from 'zod';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

const AskSchema = z
  .object({
    message: z.string().trim().min(1, 'Typ eerst een vraag.').max(1000, 'Maximaal 1000 tekens.'),
    image: z.string().max(Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 100).optional(),
  })
  .strict();

/** Controleert een afbeelding (data-URL): enkel PNG/JPEG/WebP en echt zo'n bestand, niet groter dan 4 MB. */
export function parseImage(dataUrl) {
  const m = IMAGE_RE.exec(dataUrl);
  if (!m) return { error: 'Alleen PNG-, JPEG- of WebP-afbeeldingen.' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_IMAGE_BYTES) return { error: 'De afbeelding is groter dan 4 MB.' };
  const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const isWebp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  const ok = (m[1] === 'image/png' && isPng) || (m[1] === 'image/jpeg' && isJpeg) || (m[1] === 'image/webp' && isWebp);
  if (!ok) return { error: 'Dit bestand is geen geldige afbeelding.' };
  return { image: { base64: m[2], mime: m[1] } };
}

export function createChatRouter({ chat, chatRepo, ollama }) {
  const router = Router();

  router.get('/', async (req, res) => {
    const after = Number.parseInt(req.query.after, 10);
    const messages = Number.isInteger(after) && after >= 0 ? chatRepo.after(after) : chatRepo.latest(50);
    const o = await ollama.status({ maxAgeMs: 15_000 });
    res.json({
      messages,
      busy: chatRepo.hasPending(),
      ai: { up: !!o.up, model: o.model, visionModel: o.visionModel, modelInstalled: o.modelInstalled ?? null, error: o.up ? null : o.error },
    });
  });

  router.post('/', (req, res) => {
    const parsed = AskSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Ongeldige invoer.' });
    let image = null;
    if (parsed.data.image) {
      const r = parseImage(parsed.data.image);
      if (r.error) return res.status(400).json({ error: r.error });
      image = r.image;
    }
    try {
      res.status(202).json(chat.submit({ message: parsed.data.message, image }));
    } catch (err) {
      if (err.status === 409) return res.status(409).json({ error: err.message });
      throw err;
    }
  });

  // Bevestigen van een aankoop of verkoop die in de chat herkend werd.
  router.post('/:id/confirm', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Ongeldig bericht.' });
    try {
      res.json({ transaction: await chat.confirm(id) });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  });

  router.delete('/', (req, res) => {
    chatRepo.clear();
    res.json({ ok: true });
  });

  return router;
}
