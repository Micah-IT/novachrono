import { existsSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { app } from "electron";
import { SCHEMA } from "./schema";
import { migrate } from "./migrations";

let database: DatabaseSync | null = null;

export interface DatabasePaths {
  dir: string;
  file: string;
  backupDir: string;
}

/**
 * Chemin unique de la base, dérivé du dossier `userData` d'Electron.
 * Les scripts Node le reproduisent dans `scripts/db-path.mjs`.
 */
export function getDatabasePaths(): DatabasePaths {
  const dir = join(app.getPath("userData"), "data");
  return {
    dir,
    file: join(dir, "novachrono.db"),
    backupDir: join(dir, "backups"),
  };
}

function createBackup(db: DatabaseSync, backupDir: string, label: string): string {
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = join(backupDir, `novachrono-${label}-${stamp}.db`);
  // VACUUM INTO produit une copie cohérente, WAL inclus.
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

/** Crée une sauvegarde cohérente de la base ouverte. */
export function backupDatabase(label = "manuel"): string {
  return createBackup(getDb(), getDatabasePaths().backupDir, label);
}

/** Ferme la connexion courante ; la prochaine opération la rouvrira. */
export function closeDb(): void {
  if (!database) return;
  database.close();
  database = null;
}

export function getDb(): DatabaseSync {
  if (database) return database;

  const paths = getDatabasePaths();
  mkdirSync(paths.dir, { recursive: true });

  // Une base neuve n'a pas besoin d'être sauvegardée avant migration.
  const existed = existsSync(paths.file);

  const db = new DatabaseSync(paths.file, { timeout: 5000 });
  database = db;
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");

  const result = migrate(db, {
    schema: SCHEMA,
    backup: existed ? (label) => createBackup(db, paths.backupDir, label) : undefined,
  });

  if (result.applied.length > 0) {
    console.log(`Migrations appliquées : ${result.applied.join(", ")}`);
    if (result.backupPath) console.log(`Sauvegarde : ${result.backupPath}`);
  }

  return db;
}
