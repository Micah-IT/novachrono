import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migrate } from "../src/main/migrations.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function withDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), "novachrono-test-"));
  const path = join(dir, "novachrono.db");
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys = ON");
    return fn(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function columns(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
}

function count(db, table) {
  return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
}

test("ancienne base : données conservées, kind migré vers stockable", () => {
  withDb((db) => {
    db.exec(`
      CREATE TABLE article_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, parent_id INTEGER, description TEXT);
      CREATE TABLE units (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
      CREATE TABLE packaging (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
      CREATE TABLE articles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product','service')),
        name TEXT NOT NULL, description TEXT, category_id INTEGER, unit_id INTEGER
      );
      CREATE TABLE article_packaging (
        id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL,
        packaging_id INTEGER, name TEXT NOT NULL, parent_id INTEGER,
        quantity_per_parent REAL NOT NULL DEFAULT 1, base_unit_factor REAL NOT NULL DEFAULT 1,
        UNIQUE(article_id, name)
      );
    `);
    db.prepare("INSERT INTO articles (kind, name) VALUES ('product', 'Papier')").run();
    db.prepare("INSERT INTO articles (kind, name) VALUES ('service', 'Impression')").run();

    let backupLabel = null;
    const result = migrate(db, {
      schema: SCHEMA,
      backup: (label) => {
        backupLabel = label;
        return "backup.db";
      },
    });

    assert.deepEqual(result.applied, ["schema-initial", "articles-stock-fields"]);
    assert.equal(backupLabel, "pre-migration");

    const cols = columns(db, "articles");
    assert.equal(cols.has("kind"), false);
    assert.equal(cols.has("stockable"), true);
    assert.equal(cols.has("unit_price"), true);
    assert.equal(cols.has("min_stock"), true);

    const paper = db.prepare("SELECT * FROM articles WHERE name = 'Papier'").get();
    const service = db.prepare("SELECT * FROM articles WHERE name = 'Impression'").get();
    assert.equal(paper.stockable, 1);
    assert.equal(service.stockable, 0);
    assert.equal(count(db, "article_consumptions"), 0);
  });
});

test("base déjà migrée : aucune perte, versions enregistrées une fois", () => {
  withDb((db) => {
    db.exec(SCHEMA);
    db.prepare("INSERT INTO articles (name, stockable, unit_price, min_stock) VALUES (?, 1, 100, 2)").run(
      "Couverture",
    );

    const first = migrate(db, { schema: SCHEMA, backup: () => "backup.db" });
    assert.equal(first.applied.length, 2);
    const row = db.prepare("SELECT * FROM articles WHERE name = 'Couverture'").get();
    assert.equal(row.stockable, 1);
    assert.equal(row.unit_price, 100);

    const second = migrate(db, { schema: SCHEMA });
    assert.deepEqual(second.applied, []);
    assert.equal(second.backupPath, null);
  });
});

test("base neuve : contraintes de consommation actives", () => {
  withDb((db) => {
    const first = migrate(db, { schema: SCHEMA });
    assert.equal(first.applied.length, 2);
    assert.equal(first.backupPath, null);
    assert.equal(count(db, "schema_migrations"), 2);
    assert.equal(columns(db, "articles").has("kind"), false);

    db.prepare("INSERT INTO articles (name) VALUES ('A')").run();
    db.prepare("INSERT INTO articles (name) VALUES ('B')").run();
    const a = db.prepare("SELECT id FROM articles WHERE name = 'A'").get().id;
    const b = db.prepare("SELECT id FROM articles WHERE name = 'B'").get().id;

    assert.throws(() =>
      db
        .prepare("INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (?,?,0)")
        .run(a, b),
    );

    db.prepare("INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (?,?,1)").run(
      a,
      b,
    );
    assert.throws(() =>
      db
        .prepare("INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (?,?,2)")
        .run(a, b),
    );

    db.prepare("DELETE FROM articles WHERE id = ?").run(b);
    assert.equal(count(db, "article_consumptions"), 0);
  });
});

test("échec en cours de migration : rollback complet", () => {
  withDb((db) => {
    db.exec(`
      CREATE TABLE articles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product','service')),
        name TEXT NOT NULL
      );
    `);
    // Un index sur kind empêche DROP COLUMN : la migration 2 échoue après
    // avoir ajouté des colonnes, et doit tout annuler.
    db.exec("CREATE INDEX idx_kind ON articles(kind)");
    db.prepare("INSERT INTO articles (kind, name) VALUES ('product', 'X')").run();

    assert.throws(() => migrate(db, { schema: SCHEMA }));

    const cols = columns(db, "articles");
    assert.equal(cols.has("kind"), true);
    assert.equal(cols.has("stockable"), false);
    assert.equal(cols.has("unit_price"), false);
    assert.equal(count(db, "schema_migrations"), 0);
  });
});
