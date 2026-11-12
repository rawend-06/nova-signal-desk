import bcrypt from 'bcryptjs';

export const BCRYPT_ROUNDS = 12;
export const MIN_PASSWORD_LENGTH = 12;

export const hashPassword = (password, rounds = BCRYPT_ROUNDS) => bcrypt.hash(password, rounds);
export const verifyPassword = (password, hash) => bcrypt.compare(password, hash);

let dummyHash = null;
/**
 * Een geldige bcrypt-hash om tegen te vergelijken als de gebruiker niet bestaat,
 * zodat een login met een onbekende naam even lang duurt als met een bekende (geen user-enumeratie).
 */
export function getDummyHash() {
  dummyHash ??= bcrypt.hashSync('nova-dummy-password', BCRYPT_ROUNDS);
  return dummyHash;
}

/** Geeft een foutmelding terug als het wachtwoord te zwak is, anders null. */
export function checkPasswordStrength(password, username = '') {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH)
    return `Wachtwoord moet minstens ${MIN_PASSWORD_LENGTH} tekens lang zijn.`;
  if (password.length > 200) return 'Wachtwoord is te lang (max 200 tekens).';
  if (username && password.toLowerCase().includes(username.toLowerCase()))
    return 'Wachtwoord mag je gebruikersnaam niet bevatten.';
  if (new Set(password).size < 6) return 'Wachtwoord bevat te weinig verschillende tekens.';
  return null;
}
