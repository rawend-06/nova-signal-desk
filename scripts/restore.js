// Een back-up terugzetten vanaf de opdrachtregel.
//
//   npm run restore                      overzicht van de back-ups
//   npm run restore -- --latest          de nieuwste geldige snapshot klaarzetten
//   npm run restore -- <bestandsnaam>    een bepaalde back-up klaarzetten
//   docker compose run --rm app node scripts/restore.js --latest
//
// Het script zet de back-up alleen klaar. Bij de volgende start van de app wordt hij teruggezet
// (de huidige database wordt eerst bewaard als voor-herstel-….db). Zo is dit ook veilig terwijl de app draait.
import path from 'node:path';
import { loadEnv } from '../src/config/env.js';
import { SNAPSHOT, listBackups, verifyBackup } from '../src/backup/files.js';
import { stageRestore } from '../src/backup/restore.js';

function main() {
  const env = loadEnv();
  const dbFile = path.join(env.DATA_DIR, 'nova.db');
  const files = listBackups(env.BACKUP_DIR);
  const arg = process.argv[2];

  if (!arg || arg === '--list') {
    console.log(`Back-ups in ${env.BACKUP_DIR}:`);
    if (!files.length) console.log('  (nog geen)');
    for (const f of files) {
      const check = verifyBackup(path.join(env.BACKUP_DIR, f.name));
      console.log(`  ${f.name}  ${(f.size / 1048576).toFixed(1)} MB  ${check.ok ? 'in orde' : `ONBRUIKBAAR: ${check.error}`}`);
    }
    console.log('\nTerugzetten: npm run restore -- <bestandsnaam>   of   npm run restore -- --latest');
    return;
  }

  let name = arg;
  if (arg === '--latest') {
    name = files.find((f) => f.kind === SNAPSHOT && verifyBackup(path.join(env.BACKUP_DIR, f.name)).ok)?.name;
    if (!name) throw new Error(`Geen geldige back-up gevonden in ${env.BACKUP_DIR}.`);
  }
  stageRestore({ dbFile, backupDir: env.BACKUP_DIR, name });
  console.log(`Klaargezet: ${name}`);
  console.log('Herstart nu de app om hem terug te zetten:  docker compose restart app litestream   (zonder Docker: app stoppen en starten)');
}

try {
  main();
} catch (err) {
  console.error(err.message ?? err);
  process.exit(1);
}
