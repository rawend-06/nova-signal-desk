// Maakt de (enige) gebruiker aan of zet een nieuw wachtwoord.
//
//   npm run user:create -- <gebruikersnaam>
//   docker compose run --rm app node scripts/create-user.js <gebruikersnaam>
//
// Telefoon én herstelcodes kwijt? Zet de tweestapsverificatie uit (kan alleen op de server):
//   docker compose run --rm app node scripts/create-user.js <gebruikersnaam> --zonder-2fa
//
// Het wachtwoord wordt onzichtbaar gevraagd. Niet-interactief kan via de omgevingsvariabele
// NOVA_PASSWORD (bv. in een script), maar dan komt het in je shell-geschiedenis: liever niet.
import path from 'node:path';
import readline from 'node:readline';
import { loadEnv } from '../src/config/env.js';
import { openDatabase, migrate } from '../src/db/index.js';
import { createUsersRepo } from '../src/db/repos/users.js';
import { createSessionsRepo } from '../src/db/repos/sessions.js';
import { checkPasswordStrength, hashPassword } from '../src/auth/password.js';

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(question)) rl.output.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const username = (process.argv[2] ?? '').trim();
  if (!/^[\w.-]{3,64}$/.test(username)) {
    console.error('Gebruik: npm run user:create -- <gebruikersnaam>  (3–64 tekens: letters, cijfers, . _ -)');
    process.exit(1);
  }
  const env = loadEnv();
  const db = openDatabase(path.join(env.DATA_DIR, 'nova.db'));
  migrate(db);
  const users = createUsersRepo(db);

  if (process.argv.includes('--zonder-2fa')) {
    const user = users.findByUsername(username);
    if (!user) {
      console.error(`Gebruiker "${username}" bestaat niet.`);
      process.exit(1);
    }
    users.disableTotp(user.id);
    createSessionsRepo(db).deleteForUser(user.id);
    db.prepare('DELETE FROM push_subscriptions').run();
    console.log(`Tweestapsverificatie van "${user.username}" uitgeschakeld en alle sessies uitgelogd. Het wachtwoord is niet gewijzigd.`);
    db.close();
    return;
  }

  let password = process.env.NOVA_PASSWORD;
  if (!password) {
    if (!process.stdin.isTTY) {
      console.error('Geen terminal beschikbaar. Gebruik "docker compose run --rm app ..." (met -it) of NOVA_PASSWORD.');
      process.exit(1);
    }
    password = await askHidden('Nieuw wachtwoord: ');
    const again = await askHidden('Herhaal wachtwoord: ');
    if (password !== again) {
      console.error('Wachtwoorden komen niet overeen.');
      process.exit(1);
    }
  }
  const weak = checkPasswordStrength(password, username);
  if (weak) {
    console.error(weak);
    process.exit(1);
  }

  const hash = await hashPassword(password);
  const existing = users.findByUsername(username);
  if (existing) {
    users.setPassword(existing.id, hash);
    createSessionsRepo(db).deleteForUser(existing.id); // overal uitloggen
    db.prepare('DELETE FROM push_subscriptions').run(); // en nergens meer meldingen
    console.log(`Wachtwoord van "${existing.username}" gewijzigd. Alle sessies zijn uitgelogd.`);
  } else {
    if (users.count() > 0) console.warn('Let op: er bestaat al een andere gebruiker. Er wordt een extra gebruiker aangemaakt.');
    users.create(username, hash);
    console.log(`Gebruiker "${username}" aangemaakt. Je kan nu inloggen.`);
  }
  db.close();
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
