import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { app } from "electron";
import { SCHEMA } from "./schema";

let database: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (database) return database;

  const dir = join(app.getPath("userData"), "data");
  mkdirSync(dir, { recursive: true });

  database = new DatabaseSync(join(dir, "novachrono.db"), { timeout: 5000 });
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec(SCHEMA);

  // Les bases créées avant l'ajout du type n'ont pas encore la colonne.
  const columns = database.prepare("PRAGMA table_info(articles)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "kind")) {
    database.exec("ALTER TABLE articles ADD COLUMN kind TEXT NOT NULL DEFAULT 'product'");
  }
  if (!columns.some((column) => column.name === "stockable")) {
    database.exec("ALTER TABLE articles ADD COLUMN stockable INTEGER NOT NULL DEFAULT 0");
    database.exec("UPDATE articles SET stockable = 1 WHERE kind = 'product'");
  }
  if (!columns.some((column) => column.name === "unit_price")) {
    database.exec("ALTER TABLE articles ADD COLUMN unit_price REAL NOT NULL DEFAULT 0");
  }
  if (!columns.some((column) => column.name === "min_stock")) {
    database.exec("ALTER TABLE articles ADD COLUMN min_stock REAL NOT NULL DEFAULT 0");
  }

  return database;
}
