// Meldingen (fase 7): wat is er verstuurd, is Telegram ingesteld, en een testbericht.
import { Router } from 'express';

export function createNotificationsRouter({ notificationsRepo, telegram, notifier, env }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json({
      telegram: { configured: telegram.configured },
      dailyCron: env.DAILY_SUMMARY_CRON,
      notifications: notificationsRepo.recent(30),
    });
  });

  // Testbericht: laat meteen zien of token en chat-id kloppen (de foutmelding bevat nooit het token).
  router.post('/test', async (req, res) => {
    if (!telegram.configured) {
      return res.status(400).json({ error: 'Telegram is niet ingesteld. Zet TELEGRAM_BOT_TOKEN en TELEGRAM_CHAT_ID in .env en herstart de app.' });
    }
    const result = await notifier.notify({
      kind: 'test',
      key: `test:${Date.now()}`,
      text: '✅ Nova Signal Desk: testbericht. Als je dit leest, werken de meldingen.',
    });
    if (result === 'failed') {
      const last = notificationsRepo.recent(1)[0];
      return res.status(502).json({ error: last?.error ?? 'Versturen mislukt.' });
    }
    res.json({ ok: true });
  });

  return router;
}
