import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { backupDir, dbFile } from "./db-path.mjs";

/**
 * Sauvegarde manuelle de la base NovaChrono.
 *
 * `VACUUM INTO` crée une copie cohérente, journal WAL inclus, sans arrêter
 * l'application. Le fichier est déposé dans data/backups.
 */

if (!existsSync(dbFile)) {
  console.log(`Aucune base à sauvegarder : ${dbFile}`);
  process.exit(0);
}

mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
const target = join(backupDir, `novachrono-manuel-${stamp}.db`);

const db = new DatabaseSync(dbFile, { timeout: 5000 });
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
db.close();

console.log(`Sauvegarde : ${target}`);
