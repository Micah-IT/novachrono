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

  return database;
}
