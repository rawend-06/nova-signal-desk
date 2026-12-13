-- Tweestapsverificatie (TOTP). users.totp_secret bestond al (fase 0): gevuld = ingeschakeld.
ALTER TABLE users ADD COLUMN totp_enabled_at INTEGER;
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;       -- laatst gebruikte tijdstap: een code werkt maar één keer
ALTER TABLE users ADD COLUMN totp_pending_secret TEXT;     -- tijdens het instellen, tot de eerste code klopt
ALTER TABLE users ADD COLUMN totp_pending_at INTEGER;

-- Herstelcodes voor als je telefoon weg is. Enkel de SHA-256-hash wordt bewaard; elke code werkt één keer.
CREATE TABLE recovery_codes (
  id        INTEGER PRIMARY KEY,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT    NOT NULL,
  used_at   INTEGER
);
CREATE INDEX idx_recovery_codes_user ON recovery_codes(user_id, code_hash);
