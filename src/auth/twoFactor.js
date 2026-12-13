// Tweestapsverificatie: instellen, controleren, herstelcodes en uitschakelen.
// Ingeschakeld = users.totp_secret is gevuld.
import crypto from 'node:crypto';
import { generateSecret, matchTotp, otpauthUri } from './totp.js';
import { sha256 } from './sessions.js';

const PENDING_MS = 10 * 60_000; // zo lang heb je om de eerste code in te vullen
const RECOVERY_COUNT = 10;
// Zonder verwarrende tekens (0/o, 1/l/i).
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

const normalizeRecovery = (code) => String(code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function newRecoveryCode() {
  const chars = Array.from({ length: 10 }, () => RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)]).join('');
  return `${chars.slice(0, 5)}-${chars.slice(5)}`;
}

export function createTwoFactor({ usersRepo, now = Date.now }) {
  const enabled = (user) => !!user?.totp_secret;

  function issueRecoveryCodes(userId) {
    const codes = Array.from({ length: RECOVERY_COUNT }, newRecoveryCode);
    usersRepo.replaceRecoveryCodes(userId, codes.map((c) => sha256(normalizeRecovery(c))));
    return codes; // alleen nu zichtbaar: in de database staat enkel de hash
  }

  return {
    enabled,

    status(userId) {
      const u = usersRepo.findById(userId);
      return {
        enabled: enabled(u),
        since: enabled(u) ? u.totp_enabled_at : null,
        recoveryCodesLeft: enabled(u) ? usersRepo.recoveryCodesLeft(userId) : 0,
      };
    },

    /** Stap 1: nieuwe sleutel. Nog niet actief tot `confirm` slaagt. */
    start(userId) {
      const user = usersRepo.findById(userId);
      const secret = generateSecret();
      usersRepo.setPendingTotp(userId, secret, now());
      return { secret, uri: otpauthUri(secret, user.username) };
    },

    /**
     * Stap 2: de eerste code uit de app bewijst dat die goed ingesteld is.
     * @returns {{ recoveryCodes: string[] } | { error: string }}
     */
    confirm(userId, code) {
      const user = usersRepo.findById(userId);
      if (!user.totp_pending_secret || now() - user.totp_pending_at > PENDING_MS)
        return { error: 'De instelling is verlopen. Begin opnieuw.' };
      const step = matchTotp(user.totp_pending_secret, code, { now: now() });
      if (step == null) return { error: 'Die code klopt niet. Controleer de tijd van je telefoon en probeer de volgende code.' };
      usersRepo.enableTotp(userId, user.totp_pending_secret, step, now());
      return { recoveryCodes: issueRecoveryCodes(userId) };
    },

    /**
     * Controleert een code uit de app of een herstelcode, en verbruikt ze.
     * @returns {'totp'|'recovery'|null}
     */
    verify(userId, code) {
      const user = usersRepo.findById(userId);
      if (!enabled(user)) return null;
      const step = matchTotp(user.totp_secret, code, { now: now() });
      // Dezelfde (of een oudere) code niet nog eens aanvaarden.
      if (step != null) return usersRepo.useTotpStep(userId, step) ? 'totp' : null;
      const recovery = normalizeRecovery(code);
      if (recovery.length === 10 && usersRepo.useRecoveryCode(userId, sha256(recovery), now())) return 'recovery';
      return null;
    },

    issueRecoveryCodes,
    disable: (userId) => usersRepo.disableTotp(userId),
  };
}
