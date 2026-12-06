import { copyFileSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BackupEntry, RestoreBackupResult } from "../shared/types";
import { writeAudit } from "./audit.ts";
import { backupDatabase, closeDb, getDatabasePaths, getDb } from "./db.ts";
import { domainError } from "./errors.ts";

const AUTO_BACKUP_PREFIX = "novachrono-auto-";
const AUTO_BACKUP_MAX = 14;
const AUTO_BACKUP_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;

function entryFor(file: string): BackupEntry {
  const stats = statSync(file);
  return {
    name: basename(file),
    size: stats.size,
    created_at: stats.mtime.toISOString(),
  };
}

/** Liste les sauvegardes, de la plus récente à la plus ancienne. */
export function listBackups(): BackupEntry[] {
  const { backupDir } = getDatabasePaths();
  if (!existsSync(backupDir)) return [];
  return readdirSync(backupDir)
    .filter((name) => name.endsWith(".db"))
    .map((name) => entryFor(join(backupDir, name)))
    .toSorted((a, b) => b.created_at.localeCompare(a.created_at));
}

function pruneAutoBackups(): number {
  const auto = listBackups().filter((entry) => entry.name.startsWith(AUTO_BACKUP_PREFIX));
  const stale = auto.slice(AUTO_BACKUP_MAX);
  const { backupDir } = getDatabasePaths();
  for (const entry of stale) {
    rmSync(join(backupDir, entry.name), { force: true });
  }
  return stale.length;
}

/** Sauvegarde automatique quotidienne locale, avec rétention des sauvegardes auto. */
export function runAutoBackup(): BackupEntry | null {
  const lastAuto = listBackups().find((entry) => entry.name.startsWith(AUTO_BACKUP_PREFIX));
  if (lastAuto) {
    const age = Date.now() - new Date(lastAuto.created_at).getTime();
    if (Number.isFinite(age) && age < AUTO_BACKUP_MIN_INTERVAL_MS) {
      pruneAutoBackups();
      return null;
    }
  }
  const file = backupDatabase("auto");
  pruneAutoBackups();
  try {
    writeAudit(getDb(), {
      action: "backup",
      entity: "backup",
      summary: `Sauvegarde automatique ${basename(file)}`,
    });
  } catch {
    // La sauvegarde fichier existe déjà ; l'audit ne doit pas la faire échouer.
  }
  return entryFor(file);
}

export function createManualBackup(): BackupEntry {
  const file = backupDatabase("ui");
  writeAudit(getDb(), {
    action: "backup",
    entity: "backup",
    summary: `Sauvegarde manuelle ${basename(file)}`,
  });
  return entryFor(file);
}

function verifySqlite(file: string): void {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const integrity = db.prepare("PRAGMA integrity_check").get() as
      { integrity_check?: string } | undefined;
    if (!integrity || integrity.integrity_check !== "ok") {
      throw new Error("Intégrité SQLite invalide.");
    }
    const schema = db
      .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'articles'")
      .get() as { n?: number } | undefined;
    if (!schema || Number(schema.n) < 1) {
      throw new Error("Schéma NovaChrono absent.");
    }
  } catch (error) {
    throw domainError(
      "VALIDATION",
      "Ce fichier n'est pas une sauvegarde NovaChrono valide.",
      error,
    );
  } finally {
    db?.close();
  }
}

function removeDatabaseSidecars(file: string): void {
  for (const suffix of ["-wal", "-shm"]) {
    rmSync(`${file}${suffix}`, { force: true });
  }
}

/**
 * Remplace la base courante par une sauvegarde, après avoir créé une
 * sauvegarde de sécurité. La connexion est fermée puis rouverte pour que
 * SQLite reparte d'un fichier cohérent ; les migrations sont réappliquées.
 */
export function restoreBackup(name: string): RestoreBackupResult {
  const paths = getDatabasePaths();
  const safeName = basename(String(name ?? "").trim());
  if (!safeName || safeName !== String(name ?? "").trim() || !safeName.endsWith(".db")) {
    throw domainError("VALIDATION", "Sauvegarde invalide.");
  }

  const source = join(paths.backupDir, safeName);
  if (!existsSync(source)) {
    throw domainError("NOT_FOUND", "Sauvegarde introuvable.");
  }
  verifySqlite(source);

  const safety = backupDatabase("pre-restore");
  closeDb();
  try {
    removeDatabaseSidecars(paths.file);
    copyFileSync(source, paths.file);
    getDb();
  } catch (error) {
    try {
      closeDb();
      removeDatabaseSidecars(paths.file);
      copyFileSync(safety, paths.file);
      getDb();
    } catch {
      // La sauvegarde de sécurité reste disponible dans le dossier backups.
    }
    throw domainError(
      "INTERNAL",
      "Restauration impossible. La base précédente a été conservée.",
      error,
    );
  }

  writeAudit(getDb(), {
    action: "restore",
    entity: "backup",
    summary: `Restauration de ${safeName}`,
    details: { safety_backup: basename(safety) },
  });
  return { restored: safeName, safety_backup: basename(safety) };
}
